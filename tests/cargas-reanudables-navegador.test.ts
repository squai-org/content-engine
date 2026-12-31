import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { chromium, type Page } from 'playwright-core';
import { build } from 'vite';
import { createApp } from '../src/server/app.ts';
import { activate, headlessShell, proposal, setup } from './support.ts';

const shell = headlessShell();
/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
/** Tres partes con el límite reducido de la prueba. */
const clip = Buffer.concat([Buffer.from('\0\0\0\x18ftypisom0000'), Buffer.alloc(1400, 0x41), Buffer.alloc(800, 0x62)]);

test('Video en partes: se corta, sigue desde lo confirmado y queda una sola copia', {
  skip: shell ? false : 'no hay headless shell de playwright', timeout: 240_000,
}, async (t) => {
  const webDir = mkdtempSync(join(tmpdir(), 'ce-web-'));
  const source = mkdtempSync(join(tmpdir(), 'ce-clip-'));
  const file = join(source, 'toma.mp4');
  writeFileSync(file, clip);
  await build({ configFile: resolve('vite.config.ts'), logLevel: 'error', build: { outDir: webDir, emptyOutDir: true } });
  const { ctx } = setup(async () => proposal, {
    PUBLIC_URL: 'http://127.0.0.1', CLOUDFLARE_UPLOAD_MAX_BYTES: '1024', VIDEO_UPLOAD_MAX_BYTES: String(2 * 1024 * 1024),
  });
  activate(ctx);
  const app = createApp({ ...ctx, config: { ...ctx.config, webDir } });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const browser = await chromium.launch({ executablePath: shell });
  t.after(async () => {
    await browser.close();
    server.close();
    for (const folder of [webDir, source, ctx.config.dataDir]) rmSync(folder, { recursive: true, force: true });
  });

  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** Las partes que el navegador mandó, por número; `cut` corta la conexión en la segunda. */
  let sent: number[] = [];
  let cut = false;
  const open = async (options: Parameters<typeof browser.newContext>[0], path: string) => {
    const page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(15_000);
    await page.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()));
    await page.route('**/uploads/*/parts/*', (route) => {
      const index = Number(route.request().url().split('/').pop());
      if (cut && index === 1) return route.abort('connectionreset');
      sent.push(index);
      return route.continue();
    });
    await page.goto(`${origin}${path}`);
    await page.getByPlaceholder('Contraseña').fill('clave');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    return page;
  };
  let page: Page = await open({ viewport: { width: 1280, height: 860 }, colorScheme: 'light' }, '/?vista=chat&perfil=squai');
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
        const seen = (await page.locator('body').ariaSnapshot().catch(() => 'sin contenido')).slice(0, 2500);
        throw new Error(`Paso: ${name}\nEsperado: ${expected}\nObservado: ${(failure as Error).message}\n${seen}`);
      }
    });
  const videos = (folder: string) =>
    readdirSync(join(ctx.config.dataDir, folder), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.mp4'));

  await step('chat: corte en la segunda parte', 'al reintentar solo se manda lo que faltaba y queda un adjunto íntegro', async () => {
    cut = true;
    await page.locator('form input[type=file]').setInputFiles(file);
    const row = page.locator('form').getByRole('listitem').filter({ hasText: 'toma.mp4' });
    await row.getByRole('alert').getByText('Se cortó la conexión.').waitFor();
    cut = false;
    await page.getByRole('button', { name: 'Reintentar toma.mp4' }).click();
    await page.getByRole('button', { name: 'Uso de toma.mp4: Referencia' }).waitFor();
    assert.deepEqual(sent, [0, 1, 2]);
    assert.equal(videos('adjuntos').length, 1);
    assert.deepEqual(readFileSync(join(ctx.config.dataDir, 'adjuntos', videos('adjuntos')[0])), clip);
  });

  await step('desde video: recargar tras el corte', 'elegir el mismo archivo sigue la carga y crea una sola pieza', async () => {
    sent = [];
    cut = true;
    await page.goto(`${origin}/?vista=calendario`);
    const input = () => page.locator('input[type=file][accept^=".mp4"]');
    await page.getByRole('button', { name: 'Desde video' }).waitFor();
    await input().setInputFiles(file);
    await page.getByRole('alert').getByText('Se cortó la conexión.').waitFor();
    await page.getByRole('progressbar', { name: 'Carga de toma.mp4' }).waitFor();
    await page.getByText('Video hasta 2 MB').waitFor();
    assert.equal(ctx.store.listItems().length, 0, 'nada se asocia antes de verificar el video');
    await shot('carga-cortada-claro');
    await page.reload();
    cut = false;
    await page.getByRole('button', { name: 'Desde video' }).waitFor();
    await input().setInputFiles(file);
    await page.getByRole('dialog').waitFor();
    assert.deepEqual(sent, [0, 1, 2]);
    assert.equal(ctx.store.listItems().length, 1);
    assert.deepEqual(readFileSync(join(ctx.config.dataDir, 'media', ctx.store.listItems()[0].footage)), clip);
  });

  await step('pieza: cancelar y volver a subir', 'cancelar borra lo subido y la siguiente carga empieza de cero', async () => {
    sent = [];
    cut = true;
    const dialog = page.getByRole('dialog');
    // La grabación ya está: cambiarla queda con lo demás que se consulta.
    await dialog.getByRole('button', { name: 'Detalles avanzados' }).click();
    await dialog.getByRole('button', { name: 'Material' }).click();
    const input = dialog.locator('input[type=file][accept^=".mp4,.mov,.m4v"]');
    await input.setInputFiles(file);
    await dialog.getByRole('button', { name: 'Reintentar', exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).last().click();
    await dialog.getByRole('progressbar').waitFor({ state: 'detached' });
    cut = false;
    sent = [];
    await input.setInputFiles(file);
    await dialog.getByRole('progressbar').waitFor({ state: 'detached' });
    await page.waitForFunction(() => !document.querySelector('.sq-carga'));
    assert.deepEqual(sent, [0, 1, 2]);
    assert.equal(ctx.store.listItems().length, 1);
    assert.equal(videos('media').length, 1);
  });

  page = await open({ viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true, colorScheme: 'dark' }, '/?vista=calendario');

  await step('móvil, oscuro y tacto', 'el aviso cabe en el ancho y sus botones miden 44 px', async () => {
    cut = true;
    await page.getByRole('button', { name: 'Desde video' }).waitFor();
    await page.locator('input[type=file][accept^=".mp4"]').setInputFiles(file);
    await page.getByRole('button', { name: 'Reintentar', exact: true }).waitFor();
    await shot('carga-movil-oscuro');
    for (const name of ['Reintentar', 'Cancelar']) {
      const size = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
      assert.ok(size.height >= 44, `${name} mide ${size.width}×${size.height}`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'la página se desborda a lo ancho');
  });
});
