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
import { headlessShell, setup } from './support.ts';

const shell = headlessShell();
/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;

test('El chat de cada perfil se recupera, no mezcla borradores y deja ver el final del hilo', {
  skip: shell ? false : 'no hay headless shell de playwright', timeout: 240_000,
}, async (t) => {
  const webDir = mkdtempSync(join(tmpdir(), 'ce-web-'));
  await buildWeb(webDir);
  let failing = false;
  const { ctx } = setup(async (input) => {
    assert.equal(input.agent, 'coordinador');
    if (failing) throw new Error('ECONNRESET interno');
    const long = Array.from({ length: 40 }, (_, index) => `Punto ${index + 1} de la respuesta.`).join('\n\n');
    return { respuesta: long, piezas: [piece.id] };
  }, { PUBLIC_URL: 'http://127.0.0.1' });
  ctx.store.createProfile({ id: 'lago', name: 'Lago', type: 'persona' });
  const piece = ctx.store.createItem({ title: 'Pieza de Squai', format: 'post', profile_id: 'squai' });
  ctx.store.setStatus(piece.id, 'revision', null);
  const other = ctx.store.createItem({ title: 'Pieza de Lago', format: 'post', profile_id: 'lago' });
  ctx.store.setStatus(other.id, 'revision', null);

  const app = createApp({ ...ctx, config: { ...ctx.config, webDir } });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const browser = await chromium.launch({ executablePath: shell });
  t.after(async () => {
    await browser.close();
    server.close();
    for (const folder of [webDir, ctx.config.dataDir]) rmSync(folder, { recursive: true, force: true });
  });

  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const open = async (options: Parameters<typeof browser.newContext>[0]) => {
    const page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(15_000);
    await page.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()));
    return page;
  };
  const enter = async (page: Page, path: string) => {
    await page.goto(`${origin}${path}`);
    await page.getByPlaceholder('Contraseña').fill('clave');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  };
  let page = await open({ viewport: { width: 1280, height: 860 } });
  const box = () => page.getByRole('textbox', { name: 'Mensaje' });
  const active = (name: string) => page.getByRole('button', { name: new RegExp(`^Perfil: ?${name}`) });
  const choose = async (name: string) => {
    await active('').click();
    await page.getByRole('option', { name }).click();
  };
  const shot = async (name: string) => {
    if (!captures) return;
    mkdirSync(captures, { recursive: true });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(captures, `${name}.png`) });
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
  /** Lo último del hilo queda por encima de la caja, sin que ella lo tape. */
  const endIsClear = () =>
    page.waitForFunction(() => {
      const last = document.querySelector('.sq-chat-mensajes > :last-child > :last-child')?.getBoundingClientRect();
      const floating = document.querySelector('.sq-chat-caja')?.getBoundingClientRect();
      return last && floating && last.bottom <= floating.top && floating.bottom <= window.innerHeight;
    });
  /** El área de escritura no dibuja nada propio, tampoco con foco. */
  const bareArea = async () =>
    assert.deepEqual(
      await box().evaluate((area) => {
        const { backgroundColor, borderTopWidth, boxShadow, outlineStyle } = getComputedStyle(area);
        return { backgroundColor, borderTopWidth, boxShadow, outlineStyle };
      }),
      { backgroundColor: 'rgba(0, 0, 0, 0)', borderTopWidth: '0px', boxShadow: 'none', outlineStyle: 'none' },
    );
  const narrowEnough = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'hay desplazamiento horizontal');

  /** Lo que espera a la persona, en el panel de la derecha. */
  const waiting = () => page.getByRole('complementary', { name: 'Producción', exact: true });

  await enter(page, '/?vista=principal&perfil=squai');

  await step('pendientes del perfil', 'solo la pieza de Squai, y el menú dice cuántas esperan', async () => {
    await page.getByRole('heading', { name: 'Estudio' }).waitFor();
    await page.getByRole('navigation').getByRole('button', { name: 'Estudio 1 te espera' }).waitFor();
    await waiting().getByRole('button', { name: /^Pieza de Squai/ }).waitFor();
    assert.equal(await page.getByText('Pieza de Lago').count(), 0);
  });

  await step('borradores separados', 'el texto y la pieza citada se quedan en su perfil', async () => {
    await box().pressSequentially('¿Qué falta? @Pieza');
    await page.getByRole('listbox', { name: 'Citar una pieza o un recurso' }).getByRole('option').waitFor();
    await box().press('Enter');
    await page.getByRole('button', { name: 'Quitar Pieza de Squai' }).waitFor();
    await choose('Lago');
    await waiting().getByRole('button', { name: /^Pieza de Lago/ }).waitFor();
    assert.equal(await box().inputValue(), '');
    assert.equal(await page.getByText('Pieza de Squai').count(), 0);
    // Volver atrás también devuelve el perfil activo.
    await active('Lago').waitFor();
    await page.goBack();
    await active('Squai').waitFor();
    await page.getByRole('button', { name: 'Quitar Pieza de Squai' }).waitFor();
    assert.equal(await box().inputValue(), '¿Qué falta? @Pieza de Squai ');
  });

  await step('enviar con teclado y recargar', 'el hilo espera, sobrevive a la recarga y recibe la respuesta', async () => {
    await box().press('Enter');
    await page.getByText('En cola para responder').waitFor();
    await page.reload();
    await page.getByText('En cola para responder').waitFor();
    await page.getByRole('log').getByText('¿Qué falta?').waitFor();
    assert.equal(await ctx.queue.work('chat'), true);
    await page.getByText('Punto 40 de la respuesta.').waitFor();
    await endIsClear();
    await shot('hilo-claro');
  });

  await step('caja que crece', 'una sola superficie que crece hasta su tope sin tapar el final', async () => {
    await box().focus();
    await bareArea();
    const before = (await page.locator('.sq-chat-caja').boundingBox())!.height;
    await box().pressSequentially('uno');
    for (let line = 0; line < 9; line += 1) await box().press('Shift+Enter');
    const { height } = (await box().boundingBox())!;
    assert.ok(height > 48 && height <= 144, `alto del área: ${height}`);
    assert.ok((await page.locator('.sq-chat-caja').boundingBox())!.height > before);
    await endIsClear();
    await shot('caja-crecida');
  });

  await step('subir y volver al final', 'al subir aparece «Ir al final» y al usarlo se ve lo último', async () => {
    await page.locator('.sq-chat-hilo').evaluate((feed) => feed.scrollTo(0, 0));
    const toEnd = page.getByRole('button', { name: 'Ir al final' });
    await toEnd.focus();
    await page.keyboard.press('Enter');
    await endIsClear();
    await toEnd.waitFor({ state: 'detached' });
    await box().fill('');
  });

  await step('fallo del proveedor', 'explica qué hacer, sin detalle interno, y se recupera sin repetir el mensaje', async () => {
    failing = true;
    await box().fill('¿Y mañana?');
    await page.getByRole('button', { name: 'Enviar', exact: true }).click();
    await page.getByText('En cola para responder').waitFor();
    await ctx.queue.work('chat');
    await page.getByRole('alert').getByText('No se pudo obtener la respuesta. Reinténtalo.').waitFor();
    assert.equal(await page.getByText('ECONNRESET').count(), 0);
    failing = false;
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await page.getByText('En cola para responder').waitFor();
    await ctx.queue.work('chat');
    await page.getByText('En cola para responder').waitFor({ state: 'detached' });
    assert.equal(await page.getByRole('log').getByText('¿Y mañana?').count(), 1);
  });

  await step('detener', 'Enviar pasa a Detener mientras responde; al usarlo se puede volver a preguntar', async () => {
    await box().fill('Mejor no');
    await box().press('Enter');
    await page.getByRole('button', { name: 'Detener' }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('alert').getByText('La respuesta se detuvo.').waitFor();
    await box().fill('Otra pregunta');
    assert.ok(await page.getByRole('button', { name: 'Enviar', exact: true }).isEnabled());
    await endIsClear();
    await shot('detenida');
  });

  /** El hilo largo: se lee el final, se sube, se vuelve y nada se desborda. */
  const longThread = async (scheme: 'light' | 'dark', name: string) => {
    await page.emulateMedia({ colorScheme: scheme });
    const expected = scheme === 'dark' ? 'oscuro' : 'claro';
    await page.waitForFunction((dark) => {
      const [red, green, blue] = getComputedStyle(document.querySelector('main')!).color.match(/[\d.]+/g)!.map(Number);
      return red + green + blue > 382 === dark;
    }, scheme === 'dark');
    await page.getByRole('log').getByText('Punto 40 de la respuesta.').first().waitFor();
    await page.locator('.sq-chat-hilo').evaluate((feed) => feed.scrollTo(0, 0));
    await shot(`${name}-inicio-${expected}`);
    await page.getByRole('button', { name: 'Ir al final' }).click();
    await endIsClear();
    await narrowEnough();
    await shot(`${name}-${expected}`);
  };

  await step('escritorio en oscuro', 'el hilo largo cabe en el ancho y su final queda libre', () => longThread('dark', 'hilo'));
  await step('siempre el mismo hilo', 'todo quedó en Estudio, y un tema aparte se abre desde la carpeta del perfil y no se mezcla', async () => {
    assert.equal(new URL(page.url()).searchParams.get('hilo'), null);
    assert.equal(ctx.store.conversations.list('squai').length, 0);
    const menu = page.getByRole('navigation');
    await menu.getByRole('button', { name: 'Nuevo chat en Squai' }).click();
    await box().fill('Otro tema');
    await box().press('Enter');
    await page.getByText('En cola para responder').waitFor();
    await menu.getByRole('button', { name: /^Otro tema.*En curso$/ }).waitFor();
    await ctx.queue.work('chat');
    await page.getByRole('log').getByText('Punto 40 de la respuesta.').waitFor();
    // Con la respuesta, el menú deja de decir que está en curso.
    await menu.getByRole('button', { name: 'Otro tema', exact: true }).waitFor();
    await shot('conversaciones-en-el-menu');
    await menu.getByRole('button', { name: /^Estudio/ }).click();
    await page.getByRole('log').getByText('¿Y mañana?').waitFor();
    assert.equal(await page.getByRole('log').getByText('Otro tema').count(), 0);
  });

  await step('hilo de otro perfil', 'con el perfil Lago, el hilo de Squai no existe', async () => {
    await page.goto(`${origin}/?vista=chat&perfil=lago&hilo=principal-squai`);
    await page.getByRole('alert').getByText('No existe esa conversación.').waitFor();
    assert.equal(await page.getByText('¿Qué falta?').count(), 0);
    await page.getByRole('navigation').getByRole('button', { name: /^Estudio/ }).click();
    await page.getByRole('heading', { name: 'Estudio' }).waitFor();
    await page.getByRole('heading', { name: 'Sin mensajes' }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Chats de Lago' }).getByRole('button', { name: /^Otro tema/ }).count(), 0);
  });

  page = await open({ viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
  await enter(page, '/?vista=principal&perfil=squai');

  await step('móvil, oscuro y tacto', 'el hilo se abre con un toque, cabe en el ancho y el final queda libre', async () => {
    await shot('principal-movil-oscuro');
    await page.getByRole('button', { name: 'Mostrar el menú' }).tap();
    await shot('conversaciones-movil-oscuro');
    await page.getByRole('dialog', { name: 'Perfiles y chats' }).getByRole('button', { name: /^Otro tema/ }).tap();
    await page.getByRole('log').waitFor();
    await endIsClear();
    await narrowEnough();
    await box().tap();
    await bareArea();
    // En el teclado táctil, Intro cambia de línea y no envía.
    for (const line of ['a', 'b', 'c', 'd']) {
      await box().pressSequentially(line);
      await box().press('Enter');
    }
    assert.equal(await box().inputValue(), 'a\nb\nc\nd\n');
    await endIsClear();
    await box().blur();
    await endIsClear();
    const send = (await page.getByRole('button', { name: 'Enviar', exact: true }).boundingBox())!;
    assert.ok(send.width >= 44 && send.height >= 44, 'el botón mide menos de 44 px');
    await shot('hilo-movil-oscuro');
  });

  await step('móvil en claro', 'el hilo largo cabe en el ancho y su final queda libre', () => longThread('light', 'hilo-movil'));
});
