import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { chromium, type Page } from 'playwright-core';
import { buildWeb } from './build-web.ts';
import { createApp } from '../src/server/app.ts';
import { headlessShell, login, setup } from './support.ts';

const shell = headlessShell();
/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;

test('Biblioteca se consulta por secciones, con la lista y el detalle al lado, en solo lectura y con lo del perfil elegido', {
  skip: shell ? false : 'no hay headless shell de playwright', timeout: 180_000,
}, async (t) => {
  const webDir = mkdtempSync(join(tmpdir(), 'ce-web-'));
  await buildWeb(webDir);
  const { ctx } = setup(async () => { throw new Error('No corresponde llamar a Claude'); }, { PUBLIC_URL: 'http://127.0.0.1' });
  const app = createApp({ ...ctx, config: { ...ctx.config, webDir } });
  const cookie = await login(app);
  await app.request('/api/profiles', { method: 'POST', headers: { cookie }, body: JSON.stringify({ name: 'Lago', type: 'persona' }) });
  const squai = ctx.workspace.files('squai', true);
  squai.write('bases', 'estrategia.md', '# Estrategia\n\nPrimera versión.\n', 'archivos');
  squai.write('bases', 'estrategia.md', '# Estrategia\n\nEducar antes de vender.\n', 'archivos');
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const browser = await chromium.launch({ executablePath: shell });
  t.after(async () => {
    await browser.close();
    server.close();
    for (const folder of [webDir, ctx.config.dataDir]) rmSync(folder, { recursive: true, force: true });
  });

  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(15_000);
  await page.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const writes: string[] = [];
  const view = (name: string) => page.getByRole('group', { name: 'Vistas de la Biblioteca' }).getByRole('button', { name: new RegExp(`^${name}`) });
  const row = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}\\b`) }).first();
  const consulting = page.locator('.sq-consulta');
  const ask = consulting.getByRole('button', { name: 'Pedir un cambio en el chat' });
  const close = () => consulting.getByRole('button', { name: 'Cerrar el detalle' }).click();
  const shot = async (name: string) => {
    if (!captures) return;
    mkdirSync(captures, { recursive: true });
    await page.screenshot({ path: join(captures, `${name}.png`), fullPage: true });
  };
  /** Cada paso dice qué se esperaba; si falla, el mensaje añade lo que se veía. */
  const step = async (name: string, expected: string, check: () => Promise<unknown>) => {
    await t.test(name, async () => {
      try {
        await check();
      } catch (failure) {
        const seen = (await page.locator('main').ariaSnapshot().catch(() => 'sin contenido')).slice(0, 1500);
        throw new Error(`Paso: ${name}\nEsperado: ${expected}\nObservado: ${(failure as Error).message}\n${seen}`);
      }
    });
  };
  const readOnly = async () => {
    assert.equal(await consulting.locator('input:not([type=search]), textarea, select, [contenteditable]').count(), 0);
    assert.equal(await consulting.getByRole('button', { name: /Guardar|Editar|Eliminar|Restaurar|Nuevo|Subir|Instalar/ }).count(), 0);
  };
  const narrowEnough = async (target: Page) =>
    assert.ok(await target.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'hay desplazamiento horizontal');

  await page.goto(`${origin}/?vista=biblioteca&perfil=squai`);
  await page.getByPlaceholder('Contraseña').fill('clave');
  // Entrar también es un POST: se espera su respuesta para no contarlo entre las escrituras.
  const entered = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/login');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await entered;
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() !== 'GET' && pathname !== '/api/templates/preview') writes.push(`${request.method()} ${pathname}`);
  });

  await step('las secciones', 'Piezas, Marca, Recursos, Skills, Memoria y Rutinas, con Piezas elegida', async () => {
    for (const name of ['Piezas', 'Marca', 'Recursos', 'Skills', 'Memoria', 'Rutinas']) await view(name).waitFor();
    assert.equal(await view('Piezas').getAttribute('aria-pressed'), 'true');
    await page.getByRole('heading', { name: 'Todavía no hay piezas' }).waitFor();
    await shot('sin-piezas');
  });

  await step('marca sin edición', 'la identidad y los templates se abren en solo lectura', async () => {
    await view('Marca').click();
    await shot('marca');
    await row('Guía de voz y tono').click();
    await ask.waitFor();
    assert.ok(await row('Identidad visual').isVisible(), 'la lista sigue al lado');
    await readOnly();
    await close();
    const listed = consulting.locator('[data-entry]');
    assert.equal(await listed.count(), 10);
    await consulting.getByRole('button', { name: 'Ver más', exact: true }).click();
    assert.ok((await listed.count()) > 10, '«Ver más» trae los demás');
    await row('post-foto-squai').click();
    await consulting.locator('iframe').first().waitFor();
    await readOnly();
    await shot('template');
    await page.keyboard.press('Escape');
  });

  await step('estrategia vigente', 'contenido en uso, fuentes y versiones desde Recursos', async () => {
    await view('Recursos').click();
    await row('Estrategia').click();
    await consulting.getByText('Educar antes de vender.').waitFor();
    await consulting.getByRole('button', { name: 'Research y hallazgos de Squai' }).waitFor();
    assert.equal(await consulting.getByRole('heading', { name: 'Estrategia', exact: true }).count(), 1, 'el documento no repite el nombre que ya lleva encima');
    await shot('estrategia');
    await consulting.getByRole('button', { name: /^Ver: Versión/ }).click();
    await page.getByRole('option').nth(1).click();
    await consulting.getByText('Primera versión.').waitFor();
    await consulting.getByText('no está en uso').waitFor();
    await consulting.getByRole('button', { name: 'Volver a esta versión' }).waitFor();
    await readOnly();
  });

  await step('las mismas fichas desde Skills y desde el buscador', 'sin edición, y lo encontrado se agrupa por sección', async () => {
    await view('Skills').click();
    await consulting.locator('[data-entry^="skills:"]').first().click();
    await ask.waitFor();
    await readOnly();
    const search = page.getByRole('searchbox', { name: 'Buscar en la Biblioteca' });
    await search.fill('voz');
    await consulting.getByRole('region', { name: 'Marca', exact: true }).waitFor();
    await row('Voz y tono').click();
    await ask.waitFor();
    assert.equal(await view('Marca').getAttribute('aria-pressed'), 'true');
    await readOnly();
    await search.fill('');
    assert.equal(await view('Skills').getAttribute('aria-pressed'), 'true', 'al borrar la búsqueda se vuelve a donde se estaba');
  });

  await step('pestañas sin contenido', 'Memoria y Rutinas dicen el paso siguiente y no ofrecen cargar ni instalar', async () => {
    await view('Memoria').click();
    await page.getByRole('heading', { name: 'Todavía no hay memoria' }).waitFor();
    await readOnly();
    await view('Rutinas').click();
    await readOnly();
    await shot('rutinas');
  });

  await step('otro perfil', 'sin datos de Squai; la estrategia se pide en el chat', async () => {
    await page.getByRole('button', { name: /^Perfil:/ }).click();
    await page.getByRole('option', { name: 'Lago' }).click();
    await view('Recursos').click();
    await row('Estrategia').click();
    await consulting.getByRole('heading', { name: 'Lago todavía no tiene estrategia' }).waitFor();
    assert.equal(await consulting.getByText('Educar antes de vender.').count(), 0);
    await shot('estrategia-vacia');
    assert.equal(new URL(page.url()).searchParams.get('perfil'), 'lago');
  });

  await step('teclado', 'Enter abre una ficha, Escape vuelve a la fila y el foco se ve sin anillo', async () => {
    await view('Marca').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await view('Recursos').waitFor();
    const first = consulting.locator('[data-entry]').first();
    await first.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    // El color de la fila tiene transición: se compara cuando termina.
    await page.waitForTimeout(500);
    const style = await first.evaluate((element) => {
      const { outlineStyle, backgroundColor } = getComputedStyle(element);
      return { outlineStyle, backgroundColor, idle: getComputedStyle(element.closest('ul')!.children[1].firstElementChild!).backgroundColor };
    });
    assert.equal(style.outlineStyle, 'none');
    assert.notEqual(style.backgroundColor, style.idle);
    await shot('foco');
    await page.keyboard.press('Enter');
    await consulting.getByRole('button', { name: 'Cerrar el detalle' }).waitFor();
    await page.keyboard.press('Escape');
    await consulting.getByRole('button', { name: 'Cerrar el detalle' }).waitFor({ state: 'detached' });
    assert.ok(await first.evaluate((element) => element === document.activeElement));
  });

  await step('ventana estrecha y tema oscuro', 'las secciones caben a 375 px sin desplazamiento lateral', async () => {
    await page.setViewportSize({ width: 375, height: 760 });
    await page.emulateMedia({ colorScheme: 'dark' });
    for (const name of ['Piezas', 'Marca', 'Recursos', 'Skills', 'Memoria', 'Rutinas']) assert.ok(await view(name).isVisible());
    await narrowEnough(page);
    await page.waitForTimeout(500);
    await shot('estrecho-oscuro');
  });

  await step('pedir la estrategia en el chat', 'el chat nuevo de Lago trae la petición escrita, sin enviarla, y Lago queda activo', async () => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.emulateMedia({ colorScheme: 'light' });
    await view('Recursos').click();
    await row('Estrategia').click();
    await consulting.getByRole('button', { name: 'Pedir en el chat' }).click();
    await page.waitForURL(`${origin}/?vista=chat&perfil=lago`);
    assert.equal(await page.getByRole('textbox', { name: 'Mensaje' }).inputValue(), 'Crea la estrategia de Lago');
    await page.getByRole('button', { name: 'Perfil: Lago', exact: true }).waitFor();
    await shot('estrategia-en-el-chat');
  });

  await step('sin escrituras', 'consultar no modifica nada', async () => {
    assert.deepEqual(writes, []);
  });
});
