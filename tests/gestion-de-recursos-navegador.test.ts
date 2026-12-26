import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { createApp } from '../src/server/app.ts';
import type { ResourcePage, VisualResource } from '../src/server/domain.ts';
import { headlessShell, login, setup } from './support.ts';

const shell = headlessShell();
/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/></svg>`;
const upload = (name: string, color: string) => ({ name, mimeType: 'image/svg+xml', buffer: Buffer.from(svg(color)) });

test('Los recursos de un perfil se buscan, cargan, sustituyen, retiran y recuperan sin tocar a otro perfil', {
  skip: shell ? false : 'no hay headless shell de playwright', timeout: 600_000,
}, async (t) => {
  const webDir = mkdtempSync(join(tmpdir(), 'ce-web-'));
  await build({ configFile: resolve('vite.config.ts'), logLevel: 'error', build: { outDir: webDir, emptyOutDir: true } });
  const { ctx } = setup(async () => { throw new Error('No corresponde llamar a Claude'); }, { PUBLIC_URL: 'http://127.0.0.1', CHROMIUM_PATH: shell ?? '' });
  const app = createApp({ ...ctx, config: { ...ctx.config, webDir } });
  const cookie = await login(app);
  await app.request('/api/profiles', { method: 'POST', headers: { cookie }, body: JSON.stringify({ name: 'Lago', type: 'persona' }) });
  const save = async (path: string, files: File[], fields: Record<string, string>) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ kind: 'imagen', ...fields })) form.set(key, value);
    for (const file of files) form.append('files', file);
    const response = await app.request(path, { method: 'POST', headers: { cookie }, body: form });
    assert.equal(response.status, 201, await response.clone().text());
    return (await response.json()) as VisualResource[];
  };
  const file = (name: string, color: string) => new File([svg(color)], name, { type: 'image/svg+xml' });
  await save('/api/resources', Array.from({ length: 24 }, (_, index) => file(`general-${index}.svg`, 'gray')), { pack: 'Lote', source: 'Propio', terms: 'Uso interno' });
  await save('/api/profiles/lago/resources', [file('foto.svg', 'blue')], { description: 'Un lago al amanecer' });
  ctx.workspace.profile('squai').resources.save([{ kind: 'logo', name: 'marca.svg', mime: 'image/svg+xml', bytes: Buffer.from(svg('black')) }]);
  const search = async (profile: string) =>
    (await (await app.request(`/api/profiles/${profile}/resources/search?kind=logo,imagen`, { headers: { cookie } })).json()) as ResourcePage;
  const lago = await search('lago');

  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const browser = await chromium.launch({ executablePath: shell });
  t.after(async () => {
    await browser.close();
    server.close();
    for (const folder of [webDir, ctx.config.dataDir]) rmSync(folder, { recursive: true, force: true });
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  // Validar un archivo abre un navegador: con la suite completa en marcha puede tardar.
  page.setDefaultTimeout(60_000);
  await page.route('**/*', (route) => (/^(blob|data):/.test(route.request().url()) || new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const resources = page.locator('.sq-recursos');
  const button = (name: string | RegExp) => resources.getByRole('button', { name, exact: true });
  const row = (name: string) => resources.locator('button.sq-recursos-fila', { hasText: name });
  const field = page.getByRole('searchbox', { name: 'Buscar recursos' });
  const shot = async (name: string) => {
    if (!captures) return;
    mkdirSync(captures, { recursive: true });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(captures, `recursos-${name}.png`), fullPage: true });
  };
  /** Entra en los recursos del perfil como lo haría la persona, también tras recargar. */
  const enter = async (profile: string) => {
    await page.goto(`${origin}/?vista=biblioteca&perfil=${profile}`);
    const password = page.getByPlaceholder('Contraseña');
    const maintenance = page.getByRole('button', { name: 'Mantenimiento', exact: true });
    await password.or(maintenance).first().waitFor();
    if (await password.isVisible()) {
      await password.fill('clave');
      await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    }
    await maintenance.click();
    await page.getByRole('tab', { name: 'Logos e imágenes' }).click();
    await field.waitFor();
  };
  const preview = async (color: string) => {
    const image = resources.locator('.sq-recursos-vista img');
    await image.waitFor();
    const seen = await image.evaluate(async (element: HTMLImageElement) => {
      await element.decode();
      return (await fetch(element.src)).text();
    });
    assert.ok(seen.includes(`fill="${color}"`), `la vista previa no muestra ${color}: ${seen}`);
  };
  /** Cada paso dice qué se esperaba; si falla, el mensaje añade lo que se veía. */
  const step = (name: string, expected: string, check: () => Promise<unknown>) =>
    t.test(name, async () => {
      try {
        await check();
      } catch (failure) {
        const seen = (await page.locator('main').ariaSnapshot().catch(() => 'sin contenido')).slice(0, 1500);
        throw new Error(`Paso: ${name}\nEsperado: ${expected}\nObservado: ${(failure as Error).message}\n${seen}`);
      }
    });

  await step('propios y compartidos', 'lo de Squai y lo de General en grupos separados, sin nada de Lago', async () => {
    await enter('squai');
    await resources.getByRole('heading', { name: 'De Squai' }).waitFor();
    await resources.getByRole('heading', { name: 'General · compartido con todos los perfiles' }).waitFor();
    assert.equal(await row('foto.svg').count(), 0);
    await shot('lista');
  });

  await step('paginación', '20 por página; la segunda trae el resto y la búsqueda vuelve a la primera', async () => {
    assert.equal(await resources.locator('button.sq-recursos-fila').count(), 20);
    assert.ok(await button('Página anterior').isDisabled());
    await button('Página 2').click();
    await page.waitForFunction(() => document.querySelectorAll('button.sq-recursos-fila').length === 5);
    assert.ok(await button('Página siguiente').isDisabled());
    await field.fill('amanecer');
    await resources.getByText('Nada coincide con «amanecer».').waitFor();
    await field.fill('');
    await page.waitForFunction(() => document.querySelectorAll('button.sq-recursos-fila').length === 20);
  });

  await step('cancelar una carga', 'se ve el ámbito y la vista previa antes de guardar, y al cancelar no queda nada', async () => {
    await button('Añadir recursos').click();
    await resources.getByText('Se guardará en Squai, sin cambiar otros perfiles.').waitFor();
    assert.ok(await button('Guardar en Squai').isDisabled());
    assert.equal(await resources.locator('select').count(), 0, 'sin selectores del sistema');
    await resources.locator('input[type=file]').setInputFiles(upload('foto.svg', 'red'));
    await preview('red');
    await shot('carga');
    await button('Cancelar').click();
    await field.waitFor();
    assert.equal((await search('squai')).total, 25);
  });

  await step('archivo inválido', 'el error se explica y el archivo elegido sigue ahí', async () => {
    await button('Añadir recursos').click();
    await resources.locator('input[type=file]').setInputFiles({ name: 'rota.png', mimeType: 'image/png', buffer: Buffer.from('no es una imagen') });
    await button('Guardar en Squai').click();
    assert.ok((await resources.getByRole('alert').innerText()).trim());
    await resources.getByText('rota.png', { exact: true }).waitFor();
    await shot('error');
    await button('Quitar rota.png').click();
    assert.ok(await button('Guardar en Squai').isDisabled());
  });

  await step('cargar', 'la ficha dice versión, ámbito, procedencia y quién la describió', async () => {
    await resources.locator('input[type=file]').setInputFiles(upload('foto.svg', 'red'));
    await resources.getByLabel('Descripción (opcional)').fill('Un cuaderno rojo');
    await button('Guardar en Squai').click();
    await resources.getByText('Imagen · Versión 1 · Squai').waitFor();
    await resources.getByText('Descripción · Aportada por la persona').waitFor();
    await resources.getByText('Nada lo usa ahora.').waitFor();
    await preview('red');
    await shot('ficha');
  });

  await step('sustituir', 'la versión 2 queda vigente y la 1 se puede ver', async () => {
    await button('Sustituir').click();
    await resources.getByText('La versión actual se conserva y lo que ya la usa no cambia.', { exact: false }).waitFor();
    await resources.locator('input[type=file]').setInputFiles(upload('foto.svg', 'green'));
    await button('Guardar en Squai').click();
    await resources.getByText('Imagen · Versión 2 · Squai').waitFor();
    await preview('green');
    await row('Versión 1').click();
    await resources.getByText('Imagen · Versión 1 (anterior) · Squai').waitFor();
    await preview('red');
  });

  await step('restaurar tras recargar', 'la versión 1 vuelve como versión 3 y sigue vigente al recargar', async () => {
    await enter('squai');
    await row('foto.svg').click();
    await button('Restaurar la versión 1').click();
    await resources.getByText('Imagen · Versión 3 · Squai').waitFor();
    await enter('squai');
    await row('foto.svg').click();
    await resources.getByText('Imagen · Versión 3 · Squai').waitFor();
    await preview('red');
    await shot('versiones');
  });

  await step('retirar con confirmación', 'cancelar no cambia nada; confirmar avisa qué lo usa y lo quita de la lista', async () => {
    const [mine] = (await search('squai')).results.filter(({ name }) => name === 'foto.svg');
    const piece = ctx.store.createItem({ title: 'Pieza que la usa', format: 'post', profile_id: 'squai' });
    ctx.store.updateItem(piece.id, { spec: { template: '', slides: [{ kicker: '', title: 'Hola', body: '', note: mine.ref, source: '' }], script: '', rules: [] } });
    await enter('squai');
    await row('foto.svg').click();
    await resources.getByText('Pieza que la usa').first().waitFor();
    await button('Retirar').click();
    const dialog = page.getByRole('dialog', { name: '¿Retirar «foto.svg» de Squai?' });
    await dialog.getByText('Sigue en uso en:').waitFor();
    await shot('retirar');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal((await search('squai')).total, 26);
    await button('Retirar').click();
    await dialog.getByRole('button', { name: 'Retirar', exact: true }).click();
    await resources.getByText('«foto.svg» se retiró.', { exact: false }).waitFor();
    assert.equal(await row('foto.svg').count(), 0);
    assert.equal((await app.request(`/api/profiles/squai/resources/${mine.id}-v${mine.version}`, { headers: { cookie } })).status, 200, 'la pieza conserva su versión');
  });

  await step('recuperar', 'el retirado vuelve a su ficha y a la búsqueda', async () => {
    await enter('squai');
    await button('Ver retirados').click();
    await shot('retirados');
    await button('Recuperar foto.svg').click();
    await resources.getByText('Imagen · Versión 3 · Squai').waitFor();
    await button('Volver').click();
    await field.fill('cuaderno');
    await row('foto.svg').waitFor();
  });

  await step('compartido y logo', 'desde un perfil no se gestiona lo General ni el logo de la marca', async () => {
    await field.fill('marca.svg');
    await row('marca.svg').click();
    await resources.getByText('Para cambiarlo, pídelo en el chat.', { exact: false }).waitFor();
    assert.equal(await button(/^(Sustituir|Retirar)$/).count(), 0);
    await button('Volver').click();
    await field.fill('general-7');
    await row('general-7.svg').click();
    await resources.getByText('se gestiona desde General', { exact: false }).waitFor();
    assert.equal(await button(/^(Sustituir|Retirar)$/).count(), 0);
    await button('Volver').click();
  });

  await step('teclado', 'el selector y las fichas se usan sin ratón, y el foco se ve sin anillo ni borde', async () => {
    await field.fill('');
    await row('foto.svg').waitFor();
    await field.focus();
    const seen = await field.evaluate((element) => {
      const { outlineStyle, borderTopWidth, boxShadow } = getComputedStyle(element);
      return { outlineStyle, borderTopWidth, boxShadow };
    });
    assert.deepEqual(seen, { outlineStyle: 'none', borderTopWidth: '0px', boxShadow: 'none' });
    const target = resources.locator('button.sq-recursos-fila').first();
    const idle = await target.evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.keyboard.press('Tab');
    assert.ok(await target.evaluate((element) => element === document.activeElement));
    await page.waitForTimeout(400);
    const focused = await target.evaluate((element) => [getComputedStyle(element).backgroundColor, getComputedStyle(element).outlineStyle]);
    assert.notEqual(focused[0], idle);
    assert.equal(await target.evaluate((element) => getComputedStyle(element).transform), 'none', 'las filas se resaltan en acento, sin crecer');
    assert.equal(focused[1], 'none');
    await shot('foco');
    await page.keyboard.press('Enter');
    await button('Volver').waitFor();
    assert.ok(await button('Volver').evaluate((element) => element === document.activeElement));
    await page.keyboard.press('Enter');
    await enter('general');
    await button('Añadir recursos').click();
    const kind = resources.getByRole('button', { name: /^Tipo de recurso:/ });
    await kind.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'listbox');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await resources.getByRole('button', { name: 'Tipo de recurso: Imagen' }).waitFor();
    await shot('general');
  });

  await step('ventana estrecha y tema oscuro', 'lista, ficha y carga caben a 375 px y responden al toque', async () => {
    await page.setViewportSize({ width: 375, height: 760 });
    await page.emulateMedia({ colorScheme: 'dark' });
    const fits = async (name: string) => {
      await shot(`estrecho-${name}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name}: hay desplazamiento horizontal`);
    };
    await enter('squai');
    await row('foto.svg').waitFor();
    await fits('lista');
    await row('foto.svg').click();
    await resources.getByText('Imagen · Versión 3 · Squai').waitFor();
    await fits('ficha');
    await button('Volver').click();
    await button('Añadir recursos').click();
    await fits('carga');
  });

  await step('el otro perfil', 'Lago conserva su archivo homónimo, igual que al empezar', async () => {
    assert.deepEqual(await search('lago'), lago);
    await page.setViewportSize({ width: 1280, height: 860 });
    await enter('lago');
    await row('foto.svg').click();
    await resources.getByText('Imagen · Versión 1 · Lago').waitFor();
    await preview('blue');
    assert.equal(await resources.getByText('Squai').count(), 0);
  });
});
