import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { chromium, type Page } from 'playwright-core';
import { build } from 'vite';
import { createApp } from '../src/server/app.ts';
import { headlessShell, login, setup } from './support.ts';

const shell = headlessShell();
/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;

const words = (text: string) => text.split(' ').map((word, index) => ({ text: word, start: index, end: index + 1 }));
const recording = (type = 'audio/webm;codecs=opus') => {
  const form = new FormData();
  form.append('audio', new Blob(['voz'], { type }), 'dictado');
  return form;
};

test('El dictado devuelve texto y no deja la grabación', async () => {
  let heard = 'publica el viernes';
  let failing = false;
  const { ctx } = setup(async () => assert.fail('dictar no llama a ningún agente'), {}, {
    transcribe: async (path) => {
      assert.ok(existsSync(path));
      if (failing) throw new Error('whisper: ruta interna');
      return heard ? words(heard) : [];
    },
  });
  const app = createApp(ctx);
  const cookie = await login(app);
  const dictate = (body: FormData) => app.request('/api/dictation', { method: 'POST', body, headers: { cookie } });
  const kept = () => readdirSync(join(ctx.config.dataDir, 'cache', 'dictation'));

  const ok = await dictate(recording());
  assert.deepEqual([ok.status, await ok.json()], [200, { text: 'publica el viernes' }]);
  assert.deepEqual(kept(), []);

  assert.equal((await dictate(recording('text/plain'))).status, 400);
  assert.equal((await dictate(new FormData())).status, 400);
  heard = '';
  assert.deepEqual(await (await dictate(recording())).json(), { error: 'No se detectó voz.' });
  failing = true;
  const failed = await dictate(recording());
  assert.deepEqual([failed.status, await failed.json()], [500, { error: 'El servidor no pudo transcribir la grabación.' }]);
  assert.deepEqual(kept(), []);
});

test('Dictar, corregir o cancelar antes de enviar', {
  skip: shell ? false : 'no hay headless shell de playwright', timeout: 240_000,
}, async (t) => {
  let heard = 'publica el viernes';
  let hold = false;
  let interrupted = false;
  let answer: Promise<void> | null = null;
  const { ctx } = setup(async () => ({ respuesta: 'Anotado.', piezas: [] }), { PUBLIC_URL: 'http://127.0.0.1' }, {
    transcribe: (_path, signal) =>
      hold
        ? new Promise((_done, fail) => signal!.addEventListener('abort', () => {
            interrupted = true;
            fail(new Error('cortada'));
          }))
        : (answer ?? Promise.resolve()).then(() => words(heard)),
  });
  const root = mkdtempSync(join(tmpdir(), 'dictado-'));
  const webDir = join(root, 'web');
  await build({ configFile: resolve('vite.config.ts'), build: { outDir: webDir }, logLevel: 'silent' });
  const app = createApp({ ...ctx, config: { ...ctx.config, webDir } });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const browser = await chromium.launch({
    executablePath: shell,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  t.after(async () => {
    await browser.close();
    server.close();
    rmSync(root, { recursive: true, force: true });
  });

  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let page!: Page;
  const open = async (options: Parameters<typeof browser.newContext>[0], script?: () => void) => {
    const context = await browser.newContext(options);
    if (script) await context.addInitScript(script);
    page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()));
    await page.goto(`${origin}/?vista=principal&perfil=squai`);
    await page.getByPlaceholder('Contraseña').fill('clave');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await box().waitFor();
  };
  const box = () => page.getByRole('textbox', { name: 'Mensaje' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const status = () => page.locator('.sq-dictado-estado');
  const shot = async (name: string) => {
    if (!captures) return;
    mkdirSync(captures, { recursive: true });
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
  const record = async () => {
    await button('Dictar').click();
    await status().getByText('Grabando.').waitFor();
    // Con menos audio, el grabador falso puede no entregar nada.
    await page.waitForTimeout(300);
  };
  const keeps = async (text: string, notice: string) => {
    await status().getByText(notice).waitFor();
    assert.equal(await box().inputValue(), text);
    await button('Dictar').waitFor();
  };

  await open({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });

  await step('dictar sobre un borrador', 'el texto se añade, se corrige y nada se envía solo', async () => {
    await box().fill('Para Lago:');
    await record();
    assert.ok(await button('Enviar').isDisabled());
    await shot('grabando-claro');
    await button('Terminar dictado').click();
    await page.waitForFunction(() => document.querySelector('textarea')!.value === 'Para Lago: publica el viernes');
    assert.ok(await button('Enviar').isEnabled());
    assert.equal(ctx.store.conversations.get('squai', 'principal-squai'), null);
  });

  await step('cancelar al grabar, con teclado', 'el borrador queda como estaba y el foco vuelve a Dictar', async () => {
    await record();
    await button('Cancelar dictado').focus();
    await page.keyboard.press('Enter');
    await button('Dictar').waitFor();
    assert.equal(await box().inputValue(), 'Para Lago: publica el viernes');
    assert.equal(await button('Dictar').evaluate((node) => node === document.activeElement), true);
  });

  await step('cancelar al transcribir', 'se corta la transcripción en el servidor y el borrador sigue', async () => {
    hold = true;
    await record();
    await button('Terminar dictado').click();
    await status().getByText('Transcribiendo').waitFor();
    await button('Cancelar dictado').click();
    await button('Dictar').waitFor();
    for (let tries = 0; !interrupted && tries < 50; tries += 1) await page.waitForTimeout(100);
    assert.ok(interrupted, 'la transcripción siguió después de cancelar');
    assert.equal(await box().inputValue(), 'Para Lago: publica el viernes');
    hold = false;
  });

  await step('interrupción', 'al ocultarse la pestaña se deja de grabar sin perder el borrador', async () => {
    await record();
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await keeps('Para Lago: publica el viernes', 'El dictado se interrumpió.');
    await page.evaluate(() => Reflect.deleteProperty(document, 'hidden'));
  });

  await step('fallo del servidor', 'lo explica, el borrador sigue y se puede volver a dictar', async () => {
    answer = Promise.reject(new Error('whisper: ruta interna'));
    answer.catch(() => {});
    await record();
    await button('Terminar dictado').click();
    await keeps('Para Lago: publica el viernes', 'El servidor no pudo transcribir la grabación.');
    answer = null;
  });

  await step('adjuntar mientras se transcribe', 'lo dictado se suma al borrador sin perder el adjunto ni lo escrito entre tanto', async () => {
    let finish = () => {};
    answer = new Promise((done) => { finish = done; });
    await record();
    await button('Terminar dictado').click();
    await status().getByText('Transcribiendo').waitFor();
    await box().fill('Para Lago, con la guía:');
    await page.locator('form input[type=file]').setInputFiles({ name: 'guia.md', mimeType: 'text/markdown', buffer: Buffer.from('Tono: cercano') });
    await page.getByRole('button', { name: 'Uso de guia.md: Referencia' }).waitFor();
    assert.ok(await button('Enviar').isDisabled(), 'no se envía mientras se transcribe');
    finish();
    await page.waitForFunction(() => document.querySelector('textarea')!.value === 'Para Lago, con la guía: publica el viernes');
    await page.getByRole('button', { name: 'Uso de guia.md: Referencia' }).waitFor();
    assert.ok(await button('Enviar').isEnabled());
    answer = null;
  });

  await step('enviar lo revisado', 'el hilo guarda solo el texto confirmado y corregido, con su adjunto', async () => {
    await box().fill('Para Lago: publica el sábado');
    await button('Enviar').click();
    await page.getByRole('log').getByText('Para Lago: publica el sábado').waitFor();
    assert.equal(ctx.store.conversations.list('squai').length, 0, 'no se abre una conversación aparte');
    const sent = ctx.store.conversations.messages('principal-squai').map(({ text, attachments }) => [text, attachments.map(({ name }) => name)]);
    assert.deepEqual(sent, [['Para Lago: publica el sábado', ['guia.md']]]);
    // Principal es siempre el mismo hilo: sin responder, el siguiente mensaje tendría que esperar.
    await ctx.queue.work('chat');
    await page.getByRole('log').getByText('Anotado.').waitFor();
  });

  await open({ viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true, colorScheme: 'dark' }, () => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotAllowedError'));
  });

  await step('permiso denegado en móvil', 'lo explica, conserva el borrador y el botón mide 44 px', async () => {
    await box().fill('Texto previo');
    await button('Dictar').tap();
    await keeps('Texto previo', 'No hay permiso para usar el micrófono.');
    const { width, height } = (await button('Dictar').boundingBox())!;
    assert.ok(width >= 44 && height >= 44, 'el botón mide menos de 44 px');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await shot('denegado-movil-oscuro');
  });

  await open({}, () => {
    Reflect.deleteProperty(window, 'MediaRecorder');
  });

  await step('sin soporte', 'lo explica y se puede seguir escribiendo', async () => {
    await box().fill('Texto previo');
    await button('Dictar').click();
    await keeps('Texto previo', 'Este navegador no permite dictar.');
    assert.ok(await button('Enviar').isEnabled());
  });
});
