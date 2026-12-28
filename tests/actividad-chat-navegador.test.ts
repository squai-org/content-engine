/** El recorrido de una respuesta en vivo, en el navegador: pasos, razonamiento, texto que se escribe, detener y sin conexión (#194). */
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
import type { Writing } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { headlessShell, setup, useTool } from './support.ts';

const shell = headlessShell();
/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;

/** Un punto donde el agente espera a que la prueba haya visto lo anterior. */
function gate() {
  let open = () => {};
  const passed = new Promise<void>((done) => { open = done; });
  return { open, passed };
}

test('El chat muestra en vivo lo que hace el coordinador y lo deja plegado al responder', {
  skip: shell ? false : 'no hay headless shell de playwright', timeout: 240_000,
}, async (t) => {
  const webDir = mkdtempSync(join(tmpdir(), 'ce-web-'));
  await build({ configFile: resolve('vite.config.ts'), logLevel: 'error', build: { outDir: webDir, emptyOutDir: true } });
  let gates: ReturnType<typeof gate>[] = [];
  const { ctx } = setup(async (input) => {
    const write = (kind: Writing['kind'], block: number, text: string) => input.onWriting?.({ kind, block, text });
    const stopped = new Promise<never>((_, reject) => input.signal?.addEventListener('abort', () => reject(input.signal?.reason)));
    stopped.catch(() => {});
    const wait = (index: number) => Promise.race([gates[index].passed, stopped]);
    await wait(0);
    write('razonamiento', 0, 'Primero miro qué piezas hablan de agentes.\n\nDespués reviso si alguna ya tiene fecha.');
    await wait(1);
    await useTool(input, 'buscar', { texto: 'agentes', seccion: 'piezas' });
    await useTool(input, 'abrir', { id: 'piezas:no-existe' });
    await wait(2);
    write('respuesta', 1, '{"respuesta":"Falta **produ');
    await wait(3);
    return { respuesta: 'Falta **producirla** esta semana.', piezas: [piece.id] };
  }, { PUBLIC_URL: 'http://127.0.0.1' });
  const piece = ctx.store.createItem({ title: 'Guía de agentes', format: 'post', profile_id: 'squai' });
  ctx.store.setStatus(piece.id, 'revision', null);

  const app = createApp({ ...ctx, config: { ...ctx.config, webDir } });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const browser = await chromium.launch({ executablePath: shell });
  t.after(async () => {
    await browser.close();
    server.close();
    for (const folder of [webDir, ctx.config.dataDir]) rmSync(folder, { recursive: true, force: true });
  });

  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  page.setDefaultTimeout(15_000);
  await page.route('**/*', (route) => (new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()));
  const box = page.getByRole('textbox', { name: 'Mensaje' });
  const now = page.locator('.sq-actividad-ahora [role=status]');
  const steps = page.getByRole('list', { name: 'Pasos' });
  const writing = page.locator('.sq-chat-escribiendo');
  const turn = page.locator('.sq-chat-turno').last();
  const shot = async (name: string) => {
    if (!captures) return;
    mkdirSync(captures, { recursive: true });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(captures, `actividad-${name}-${colorScheme === 'light' ? 'claro' : 'oscuro'}.png`) });
    }
    await page.emulateMedia({ colorScheme: 'light' });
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
  /** Envía un mensaje; el agente espera en cada punto hasta que se abra. */
  const ask = async (text: string) => {
    gates = [gate(), gate(), gate(), gate()];
    await box.fill(text);
    await box.press('Enter');
    await now.getByText('En cola para responder').waitFor();
    return ctx.queue.work('chat');
  };
  const narrowEnough = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'hay desplazamiento horizontal');

  await page.goto(`${origin()}/?vista=principal&perfil=squai`);
  await page.getByPlaceholder('Contraseña').fill('clave');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('heading', { name: 'Hoy en Squai' }).waitFor();
  function origin() {
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  let work: Promise<unknown>;

  await step('qué hace ahora', 'dice que lee el mensaje y las piezas, con la barra y el tiempo', async () => {
    work = ask('¿Qué falta?');
    await now.getByText('Leyendo tu mensaje y la pieza del perfil').waitFor();
    await page.locator('.sq-actividad .sq-progreso').waitFor();
    await page.locator('.sq-actividad-tiempo').getByText(/^\d+ s$/).waitFor();
    assert.equal(await steps.count(), 0);
    await shot('leyendo');
  });

  await step('razonamiento', 'asoma mientras piensa y se abre entero con el teclado', async () => {
    gates[0].open();
    await page.locator('.sq-actividad-asomo').getByText('Primero miro qué piezas').waitFor();
    await shot('razonando');
    const toggle = page.getByRole('button', { name: 'Ver el razonamiento' });
    await toggle.focus();
    await page.keyboard.press('Enter');
    const hide = page.getByRole('button', { name: 'Ocultar el razonamiento' });
    assert.equal(await hide.getAttribute('aria-expanded'), 'true');
    await page.locator('.sq-actividad-razones').getByText('Después reviso si alguna ya tiene fecha.').waitFor();
    assert.equal(await page.locator('.sq-actividad-asomo').count(), 0);
    await page.keyboard.press('Enter');
    await toggle.waitFor();
  });

  await step('pasos', 'cada uno dice qué encontró, y el que falló también se ve', async () => {
    gates[1].open();
    await steps.getByText('Buscó «agentes» en las piezas: 1 resultado').waitFor();
    await steps.getByText('Abriendo una pieza: no se pudo').waitFor();
    await now.getByText('Revisando lo que encontró').waitFor();
    await shot('pasos');
  });

  await step('respuesta que se escribe', 'aparece a medida que llega, sin marcas a medias y marcada como ocupada', async () => {
    gates[2].open();
    await writing.getByText('Falta produ').waitFor();
    assert.equal(await writing.getAttribute('aria-busy'), 'true');
    assert.doesNotMatch((await writing.textContent())!, /\*|\{/);
    await now.getByText('Escribiendo la respuesta').waitFor();
    assert.equal(await page.locator('.sq-actividad-asomo').count(), 0);
    // La respuesta pesa más que los pasos, y los pasos más que el botón y el tiempo.
    const size = (selector: string) => page.locator(selector).first().evaluate((node) => getComputedStyle(node).fontSize);
    assert.deepEqual(
      await Promise.all(['.sq-chat-de-persona > p', '.sq-chat-escribiendo p', '.sq-actividad-pasos li', '.sq-actividad-tiempo', '.sq-actividad .sq-chat-ver'].map(size)),
      ['16px', '16px', '14px', '12px', '12px'],
    );
    await page.getByRole('button', { name: 'Detener' }).waitFor();
    await shot('escribiendo');
  });

  await step('respondido', 'la respuesta queda completa y los pasos, plegados sobre ella', async () => {
    gates[3].open();
    await work;
    await page.getByRole('log').getByText('Falta producirla esta semana.').waitFor();
    await writing.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.sq-progreso').count(), 0);
    const summary = page.getByRole('button', { name: /^2 pasos en / });
    assert.equal(await summary.getAttribute('aria-expanded'), 'false');
    await shot('respondido');
    await page.reload();
    await summary.click();
    await steps.getByText('Buscó «agentes» en las piezas: 1 resultado').waitFor();
    await page.locator('.sq-actividad-razones').getByText('Primero miro qué piezas').waitFor();
    await shot('respondido-abierto');
  });

  await step('detener', 'dice en qué quedó y conserva los pasos', async () => {
    work = ask('Otra vez');
    gates[0].open();
    gates[1].open();
    await turn.getByRole('list', { name: 'Pasos' }).waitFor();
    await page.getByRole('button', { name: 'Detener' }).click();
    await work;
    await page.getByRole('alert').getByText('La respuesta se detuvo.').waitFor();
    await turn.getByText('Quedó en: Revisando lo que encontró').waitFor();
    assert.equal(await turn.locator('.sq-progreso').count(), 0);
    await shot('detenida');
  });

  await step('sin la conexión en vivo', 'los pasos y el texto llegan con la consulta de cada segundo', async () => {
    await page.route('**/activity', (route) => route.abort());
    work = ask('¿Y sin conexión en vivo?');
    gates.slice(0, 3).forEach(({ open }) => open());
    await writing.getByText('Falta produ').waitFor();
    gates[3].open();
    await work;
    await writing.waitFor({ state: 'detached' });
    await page.unroute('**/activity');
  });

  await step('teléfono y movimiento reducido', 'cabe en el ancho y la respuesta aparece completa, sin escribirse', async () => {
    await page.setViewportSize({ width: 375, height: 760 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    work = ask('¿Y en el teléfono?');
    gates.slice(0, 3).forEach(({ open }) => open());
    await now.getByText('Escribiendo la respuesta').waitFor();
    assert.equal(await writing.count(), 0);
    assert.equal(await page.locator('.sq-progreso').evaluate((bar) => getComputedStyle(bar, '::before').animationName), 'none');
    await narrowEnough();
    await shot('movil');
    gates[3].open();
    await work;
    await turn.getByText('Falta producirla esta semana.').waitFor();
    await narrowEnough();
  });
});
