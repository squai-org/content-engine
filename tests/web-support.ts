/** La app compilada en un navegador, para las pruebas de la interfaz. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, type TestContext } from 'node:test';
import { serve } from '@hono/node-server';
import { type Browser, type BrowserContextOptions, chromium, type Locator, type Page } from 'playwright-core';
import { build } from 'vite';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import * as profiles from '../src/server/profiles.ts';
import { headlessShell, setup } from './support.ts';

const shell = headlessShell();
export const options = { skip: shell ? false : 'no hay headless shell de playwright', timeout: 180_000 };

let webDir: string;
let browser: Browser;
before(async () => {
  if (!shell) return;
  webDir = mkdtempSync(join(tmpdir(), 'ce-web-'));
  await build({ configFile: resolve('vite.config.ts'), logLevel: 'error', build: { outDir: webDir, emptyOutDir: true } });
  browser = await chromium.launch({ executablePath: shell });
});
after(async () => {
  await browser?.close();
  if (webDir) rmSync(webDir, { recursive: true, force: true });
});

/** Con `CE_CAPTURAS=<carpeta>` las pruebas dejan capturas para revisar la interfaz. */
export async function capture(page: Page, name: string) {
  const folder = process.env.CE_CAPTURAS;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  // Que terminen de aparecer menús y diálogos.
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(folder, `${name}.png`), animations: 'disabled' });
}

/** Si el texto principal es claro, la app se ve en oscuro. */
export const appTheme = (page: Page) => async () =>
  page.evaluate(() => {
    const [red, green, blue] = getComputedStyle(document.querySelector('main')!).color.match(/[\d.]+/g)!.map(Number);
    return red + green + blue > 382 ? 'oscuro' : 'claro';
  });

/** Un paso del recorrido: si lo observado no llega a ser lo esperado, el fallo nombra el paso y los dos valores. */
export async function step<T>(name: string, expected: T, observe: () => Promise<T>) {
  const limit = Date.now() + 5_000;
  let observed: T | string;
  do {
    observed = await observe().catch((failure: Error) => `no se pudo observar: ${failure.message}`);
    try {
      assert.deepEqual(observed, expected);
      return;
    } catch {
      await new Promise((done) => setTimeout(done, 50));
    }
  } while (Date.now() < limit);
  assert.fail(`Paso: ${name}\nEsperado: ${JSON.stringify(expected)}\nObservado: ${JSON.stringify(observed)}`);
}

/**
 * Espera a que el hilo ya tenga la respuesta. Hasta entonces la tarjeta va con la pregunta, y al llegar pasa a la respuesta:
 * tocarla en medio falla porque ese elemento ya no está. «Enviar» solo se ve cuando no hay una respuesta en curso.
 */
export const answered = (page: Page) => page.getByRole('button', { name: 'Enviar', exact: true }).waitFor();

/**
 * Una pieza se abre en el centro, en el lugar del hilo. Las pruebas que hablan de ella y la miran la cierran para escribir y
 * la vuelven a abrir como lo haría un enlace, sin recargar.
 */
export const openPiece = (page: Page, id: string) =>
  page.evaluate((piece) => {
    const url = new URL(location.href);
    url.searchParams.set('pieza', piece);
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  }, id);
export const closePiece = (page: Page) => page.getByRole('button', { name: 'Cerrar la pieza' }).click();
/** Si ocupa la ventana de un teléfono y tiene el foco. */
export const fillsPhone = (panel: Locator) =>
  panel.evaluate((node) => {
    const { left, top, right, bottom } = node.getBoundingClientRect();
    return left === 0 && top === 0 && right === innerWidth && bottom === innerHeight && node.contains(document.activeElement);
  });

/** La app compilada, con datos temporales, sin red externa y con la sesión abierta. */
export async function openApp(
  t: TestContext,
  names: string[] = [],
  context: BrowserContextOptions = {},
  prepare: (page: Page, ctx: Context, clock: ReturnType<typeof setup>['clock']) => Promise<unknown> = async () => {},
  env: Record<string, string> = {},
) {
  const { ctx, clock } = setup(async () => assert.fail('No corresponde llamar a Claude'), { PUBLIC_URL: 'http://127.0.0.1', ...env });
  for (const name of names) profiles.create(ctx, { name, type: 'persona' });
  const app = createApp({ ...ctx, config: { ...ctx.config, webDir } });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const session = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', ...context });
  t.after(async () => {
    await session.close();
    server.close();
    rmSync(ctx.config.dataDir, { recursive: true, force: true });
  });
  await session.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()));
  const page = await session.newPage();
  await prepare(page, ctx, clock);
  await page.goto(`${url}/?vista=calendario`);
  await page.getByPlaceholder('Contraseña').fill('clave');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByRole('button', { name: /^Perfil:/ }).waitFor();
  return { page, session, url, ctx };
}

/** Lo que mide la imagen que ve la persona y el color de su esquina. */
export const look = (image: Locator) =>
  image.evaluate(async (node) => {
    const img = node as HTMLImageElement;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    context.drawImage(img, 0, 0);
    return { size: [img.naturalWidth, img.naturalHeight], corner: [...context.getImageData(8, 8, 1, 1).data.slice(0, 3)] };
  });
/** El dibujo de una imagen no da el color exacto. */
export const near = (seen: number[], color: number[]) => seen.every((value, index) => Math.abs(value - color[index]) <= 4);
