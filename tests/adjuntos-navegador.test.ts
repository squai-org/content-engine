import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { chromium, type Page } from 'playwright-core';
import { build } from 'vite';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { headlessShell, setup } from './support.ts';

const shell = headlessShell();
/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const image = (name: string) => ({ name, mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });

test('Adjuntar en el chat: elegir, pegar, arrastrar, corregir un fallo y enviar cada cosa con su uso', {
  skip: shell ? false : 'no hay headless shell de playwright', timeout: 240_000,
}, async (t) => {
  const webDir = mkdtempSync(join(tmpdir(), 'ce-web-'));
  await build({ configFile: resolve('vite.config.ts'), logLevel: 'error', build: { outDir: webDir, emptyOutDir: true } });
  const asked: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    asked.push(input);
    return { respuesta: 'Recibido.', piezas: [] };
  }, { PUBLIC_URL: 'http://127.0.0.1' });
  ctx.store.createProfile({ id: 'lago', name: 'Lago', type: 'persona' });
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
  const open = async (options: Parameters<typeof browser.newContext>[0], path: string) => {
    const page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(15_000);
    await page.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()));
    await page.goto(`${origin}${path}`);
    await page.getByPlaceholder('Contraseña').fill('clave');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    return page;
  };
  let page: Page = await open({ viewport: { width: 1280, height: 860 }, colorScheme: 'light' }, '/?vista=chat&perfil=squai');
  const box = () => page.getByRole('textbox', { name: 'Mensaje' });
  const row = (name: string) => page.locator('form').getByRole('listitem').filter({ hasText: name });
  const sendButton = () => page.getByRole('button', { name: 'Enviar', exact: true });
  const pick = (files: ReturnType<typeof image>[]) => page.locator('form input[type=file]').setInputFiles(files);
  const ready = (name: string) => page.getByRole('button', { name: `Uso de ${name}: Referencia` }).waitFor();
  const shot = async (name: string) => {
    if (!captures) return;
    mkdirSync(captures, { recursive: true });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(captures, `${name}.png`) });
  };
  /** Suelta o pega datos como lo hace el navegador, que no deja simularlo con el ratón. */
  const transfer = (type: 'drop' | 'paste' | 'dragover', { files = [], data = {} }: { files?: string[]; data?: Record<string, string> }) =>
    box().evaluate((node, { type, files, data, png }) => {
      const moved = new DataTransfer();
      for (const name of files) moved.items.add(new File([Uint8Array.from(atob(png), (char) => char.charCodeAt(0))], name, { type: 'image/png' }));
      for (const [kind, value] of Object.entries(data)) moved.setData(kind, value);
      const options = { bubbles: true, cancelable: true };
      node.dispatchEvent(type === 'paste' ? new ClipboardEvent(type, { ...options, clipboardData: moved }) : new DragEvent(type, { ...options, dataTransfer: moved }));
    }, { type, files, data, png: PNG });
  /** Cada paso dice qué se esperaba; si falla, el mensaje añade lo que se veía. */
  const step = (name: string, expected: string, check: () => Promise<unknown>) =>
    t.test(name, async () => {
      try {
        await check();
      } catch (failure) {
        const seen = (await page.locator('main').ariaSnapshot().catch(() => 'sin contenido')).slice(0, 2500);
        throw new Error(`Paso: ${name}\nEsperado: ${expected}\nObservado: ${(failure as Error).message}\n${seen}`);
      }
    });

  await step('elegir varios, uno inválido', 'el inválido explica su error y no afecta al texto ni a los demás', async () => {
    await box().fill('Haz un post con esto');
    await pick([image('foto.png'), image('disfraz.pdf'), { name: 'guia.md', mimeType: 'text/markdown', buffer: Buffer.from('Tono: cercano') }]);
    await ready('foto.png');
    await ready('guia.md');
    await row('disfraz.pdf').getByRole('alert').getByText('no es un archivo .pdf').waitFor();
    assert.ok(await sendButton().isDisabled(), 'no se envía mientras un adjunto falla');
    await shot('adjuntos-error-claro');
    await page.getByRole('button', { name: 'Quitar disfraz.pdf' }).click();
    await row('disfraz.pdf').waitFor({ state: 'detached' });
    assert.equal(await box().inputValue(), 'Haz un post con esto');
    assert.ok(await sendButton().isEnabled());
  });

  await step('demasiado pesado', 'el límite se dice aunque el archivo no termine de subir', async () => {
    await pick([{ name: 'enorme.txt', mimeType: 'text/plain', buffer: Buffer.alloc(12 * 1024 * 1024, 'a') }]);
    await row('enorme.txt').getByRole('alert').getByText('más de 2 MB').waitFor();
    await page.getByRole('button', { name: 'Quitar enorme.txt' }).click();
  });

  await step('pegar y arrastrar', 'una imagen pegada, un enlace pegado y dos archivos soltados quedan como adjuntos', async () => {
    await transfer('paste', { files: ['captura.png'] });
    await transfer('paste', { data: { 'text/plain': 'https://example.com/articulo' } });
    await transfer('dragover', { files: ['uno.png'] });
    await page.locator('.sq-chat-soltar').waitFor();
    await transfer('drop', { files: ['uno.png', 'dos.png'] });
    await transfer('drop', { data: { 'text/uri-list': '# origen\r\nhttps://example.com/otro' } });
    for (const name of ['captura.png', 'uno.png', 'dos.png', 'https://example.com/articulo', 'https://example.com/otro']) await ready(name);
    await row('https://example.com/articulo').getByText('no abre la página').waitFor();
    assert.equal(await page.locator('.sq-chat-soltar').count(), 0);
    assert.equal(await box().inputValue(), 'Haz un post con esto');
    for (const name of ['uno.png', 'dos.png', 'https://example.com/otro']) await page.getByRole('button', { name: `Quitar ${name}` }).click();
  });

  await step('corte y reintento', 'la subida que se cortó se repite sin elegir otra vez el archivo', async () => {
    const cut = '**/attachments/*?name=toma.mp4';
    await page.route(cut, (route) => route.abort('connectionreset'));
    await pick([{ name: 'toma.mp4', mimeType: 'video/mp4', buffer: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom0000')]) }]);
    await row('toma.mp4').getByRole('alert').getByText('Se cortó la conexión.').waitFor();
    await page.unroute(cut);
    await page.getByRole('button', { name: 'Reintentar toma.mp4' }).click();
    await ready('toma.mp4');
    await row('toma.mp4').getByText('no puede leer este formato').waitFor();
  });

  await step('elegir el uso con teclado', 'solo cambia el del adjunto elegido, y un texto no se ofrece para publicar', async () => {
    await page.getByRole('button', { name: 'Uso de guia.md: Referencia' }).click();
    assert.deepEqual(await page.getByRole('listbox', { name: 'Uso de guia.md' }).getByRole('option').allTextContents(), ['Referencia', 'Para la Biblioteca']);
    await page.keyboard.press('Escape');
    const use = page.getByRole('button', { name: 'Uso de foto.png: Referencia' });
    await use.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Uso de foto.png: Para publicar' }).waitFor();
    await ready('captura.png');
    await shot('adjuntos-claro');
  });

  await step('recargar y cambiar de perfil', 'los adjuntos listos siguen en su perfil y no pasan al otro', async () => {
    await page.reload();
    await page.getByRole('button', { name: 'Uso de foto.png: Para publicar' }).waitFor();
    await page.goto(`${origin}/?vista=chat&perfil=lago`);
    await box().waitFor();
    assert.equal(await page.getByRole('list', { name: 'Adjuntos' }).count(), 0);
    await page.goto(`${origin}/?vista=chat&perfil=squai`);
    await ready('guia.md');
  });

  await step('enviar tras perder la respuesta', 'el mensaje se guarda una vez, con cada adjunto y su uso', async () => {
    let lost = false;
    await page.route('**/conversations', async (route) => {
      if (lost || route.request().method() !== 'POST') return route.continue();
      lost = true;
      await route.fetch();
      await route.abort('connectionreset');
    });
    await sendButton().click();
    await page.getByRole('alert').getByText('No se envió.').waitFor();
    await sendButton().click();
    const sent = page.getByRole('log').getByRole('list', { name: 'Adjuntos' });
    await sent.waitFor();
    assert.deepEqual((await sent.getByRole('link').allTextContents()).sort(), [
      'captura.pngReferencia', 'foto.pngPara publicar', 'guia.mdReferencia', 'https://example.com/articuloReferencia', 'toma.mp4Referencia',
    ]);
    assert.equal(ctx.store.conversations.list('squai').length, 1);
    assert.equal(await page.locator('form').getByRole('listitem').count(), 0);
    assert.equal(await ctx.queue.work('chat'), true);
    await page.getByText('Recibido.').waitFor();
    assert.equal(asked.length, 1);
    assert.match(asked[0].prompt, /Tono: cercano/);
    assert.equal(asked[0].media?.length, 2);
    assert.equal(ctx.store.listItems().length, 0, 'adjuntar no crea ni publica nada');
    await shot('adjuntos-enviados-claro');
  });

  page = await open({ viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true, colorScheme: 'dark' }, '/?vista=chat&perfil=squai');

  await step('móvil, oscuro y tacto', 'las filas caben en el ancho y lo que se toca mide 44 px', async () => {
    await box().fill('Mira');
    await pick([image('una-foto-con-un-nombre-realmente-largo-para-el-telefono.png'), image('roto.pdf')]);
    await ready('una-foto-con-un-nombre-realmente-largo-para-el-telefono.png');
    await row('roto.pdf').getByRole('alert').waitFor();
    for (const name of ['Adjuntar archivos', 'Quitar roto.pdf']) {
      const size = (await page.getByRole('button', { name }).boundingBox())!;
      assert.ok(size.width >= 44 && size.height >= 44, `${name} mide ${size.width}×${size.height}`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'la página se desborda a lo ancho');
    await shot('adjuntos-movil-oscuro');
    await page.getByRole('button', { name: 'Quitar roto.pdf' }).tap();
    assert.ok(await sendButton().isEnabled());
  });
});
