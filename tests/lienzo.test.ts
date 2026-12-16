import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { chromium, type Page } from 'playwright-core';
import { build } from 'vite';
import { createApp } from '../src/server/app.ts';
import { findLayer, type Geometry, type Layer, type Operation, type VisualTemplateState } from '../src/server/domain.ts';
import { headlessShell, login, setup } from './support.ts';

const shell = headlessShell();
const box = (x: number, y: number, width: number, height: number, rotation = 0): Geometry => ({ x, y, width, height, rotation });
const shape = (id: string, geometry: Geometry, fill: string | { brand: string } = '#333333'): Layer => ({
  id,
  type: 'shape',
  name: id,
  geometry,
  shape: 'rect',
  fill,
  radius: 0,
});

/** El diseño del ensayo: un grupo girado con otro grupo adentro, una capa bloqueada, un SVG y el título de marca. */
const SEED: Operation[] = [
  { op: 'create', parent: 'lamina-1', index: 0, layer: { ...shape('bloqueada', box(700, 1100, 300, 200)), locked: true } as Layer },
  { op: 'create', parent: 'lamina-1', layer: { ...shape('punto-a', box(120, 950, 120, 120), { brand: 'acento' }), shape: 'ellipse' } as Layer },
  { op: 'create', parent: 'lamina-1', layer: shape('punto-b', box(280, 950, 120, 120)) },
  { op: 'create', parent: 'lamina-1', layer: shape('barra', box(120, 1110, 280, 40)) },
  { op: 'group', layers: ['punto-a', 'punto-b'], id: 'interno', name: 'Interno' },
  { op: 'group', layers: ['interno', 'barra'], id: 'externo', name: 'Externo' },
  { op: 'update', layer: 'externo', changes: { geometry: { rotation: 15 } } },
  {
    op: 'create',
    parent: 'lamina-1',
    layer: {
      id: 'logo',
      type: 'svg',
      name: 'Logo',
      geometry: box(80, 80, 160, 160),
      svg: { tag: 'svg', attributes: { viewBox: '0 0 10 10' }, children: [{ tag: 'circle', attributes: { cx: '5', cy: '5', r: '5', fill: '#ff3366' } }] },
    },
  },
];
const LAYERS = ['titulo', 'bloqueada', 'externo', 'interno', 'punto-a', 'punto-b', 'barra', 'logo'];

/** Cada caja del lienzo contra el elemento de la página compilada con el mismo id: diferencia en px de pantalla. */
async function fidelity(page: Page) {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('.canvas-page');
    if (!frame?.contentDocument) throw new Error('El lienzo no tiene página.');
    const outer = frame.getBoundingClientRect();
    const zoom = outer.width / frame.offsetWidth;
    const rows = [...document.querySelectorAll<HTMLElement>('[data-proxy]')].map((proxy) => {
      const id = proxy.dataset.proxy ?? '';
      const element = frame.contentDocument?.querySelector(`[data-capa="${id}"]`);
      if (!element) return { id, delta: Infinity };
      const a = proxy.getBoundingClientRect();
      const b = element.getBoundingClientRect();
      const delta = Math.max(
        Math.abs(a.left - (outer.left + b.left * zoom)),
        Math.abs(a.top - (outer.top + b.top * zoom)),
        Math.abs(a.width - b.width * zoom),
        Math.abs(a.height - b.height * zoom),
      );
      return { id, delta: Math.round(delta * 100) / 100 };
    });
    const style = (id: string, property: string) =>
      frame.contentDocument?.defaultView?.getComputedStyle(frame.contentDocument.querySelector(`[data-capa="${id}"]`) as Element).getPropertyValue(property);
    return {
      rows,
      text: style('titulo', 'color'),
      font: style('titulo', 'font-family'),
      brandShape: style('punto-a', 'background-color'),
      svg: frame.contentDocument.querySelector('[data-capa="logo"] > svg > circle')?.getAttribute('fill'),
    };
  });
}

/** Espera a que la página del lienzo muestre la capa `id` en `x` del diseño. */
async function pageShows(page: Page, id: string, x: number) {
  await page.waitForFunction(
    ([layer, left]) => {
      const frame = document.querySelector<HTMLIFrameElement>('.canvas-page');
      const element = frame?.contentDocument?.querySelector<HTMLElement>(`[data-capa="${layer}"]`);
      return !!element && Math.abs(element.offsetLeft - left) < 0.6 && !element.getAttribute('style');
    },
    [id, x] as const,
  );
}

const center = async (page: Page, id: string) => {
  const rect = await page.locator(`[data-proxy="${id}"]`).boundingBox();
  assert.ok(rect, `sin caja ${id}`);
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
};

async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number, steps = 20) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step++) await page.mouse.move(from.x + (dx * step) / steps, from.y + (dy * step) / steps);
  await page.mouse.up();
}

const names = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((buttons) => buttons.map((button) => button.textContent?.replace(/\s+/g, ' ').trim()));
const pressed = (page: Page) => names(page, '.layer-name[aria-pressed="true"]');

test(
  'el lienzo edita un grupo anidado, respeta una capa bloqueada y un SVG; arrastrar no llama a Claude ni renderiza en cada movimiento',
  { skip: shell ? false : 'no hay headless shell de playwright', timeout: 120_000 },
  async () => {
    const web = mkdtempSync(join(tmpdir(), 'ce-web-'));
    await build({ configFile: resolve('vite.config.ts'), logLevel: 'error', build: { outDir: web, emptyOutDir: true } });
    let claude = 0;
    const world = setup(
      async () => {
        claude++;
        return {};
      },
      { PUBLIC_URL: 'http://127.0.0.1' },
    );
    const app = createApp({ ...world.ctx, config: { ...world.ctx.config, webDir: web } });
    const cookie = await login(app);
    const call = async <T>(method: string, path: string, body?: unknown) => {
      const response = await app.request(path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      assert.ok(response.ok, `${method} ${path}: ${response.status} ${await response.clone().text()}`);
      return (await response.json()) as T;
    };
    await call('POST', '/api/visual-templates?profile=squai', { name: 'mi-post' });
    await call('POST', '/api/visual-templates/mi-post/draft?profile=squai', { revision: 1, operations: SEED });
    const draft = () => call<VisualTemplateState>('GET', '/api/visual-templates/mi-post?profile=squai');
    const geometry = async (id: string) => findLayer((await draft()).document, id)?.layer.geometry;
    const seeded = await draft();

    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const browser = await chromium.launch({ executablePath: shell });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const requests: string[] = [];
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.pathname.startsWith('/api/')) requests.push(`${request.method()} ${url.pathname}`);
      });
      // Lo que un gesto del editor puede pedir: escribir el borrador o renderizar la vista previa. La app además
      // consulta la cola y las piezas cada tanto, y eso no cuenta.
      const since = (mark: number) => requests.slice(mark).filter((request) => /visual-templates|templates\/preview/.test(request));
      const saved = () => page.getByRole('status').filter({ hasText: 'Borrador guardado' }).waitFor();

      const open = async () => {
        await page.getByRole('button', { name: 'Templates' }).first().click();
        await page.getByRole('button', { name: 'mi-post' }).click();
        await page.waitForFunction((count) => {
          const frame = document.querySelector<HTMLIFrameElement>('.canvas-page');
          return frame?.contentDocument?.querySelectorAll('[data-capa]').length === count;
        }, LAYERS.length);
      };
      await page.goto(base);
      await page.getByPlaceholder('Contraseña').fill('clave');
      await page.getByRole('button', { name: 'Entrar' }).click();
      await page.getByRole('button', { name: 'Calendario' }).first().waitFor();
      await open();

      // Fidelidad: cada caja del lienzo coincide con su elemento en la página compilada, también las de un grupo
      // girado con otro grupo adentro; la marca y el SVG se ven como en la producción.
      const first = await fidelity(page);
      assert.deepEqual(first.rows.map((row) => row.id).sort(), [...LAYERS].sort());
      for (const row of first.rows ?? []) assert.ok(row.delta <= 1, `${row.id} se corre ${row.delta}px`);
      assert.equal(first.text, 'rgb(245, 245, 247)');
      assert.match(first.font ?? '', /Inter/);
      assert.equal(first.brandShape, 'rgb(124, 140, 255)');
      assert.equal(first.svg, '#ff3366');

      // Un clic en una capa de un grupo elige el grupo de afuera; el doble clic entra un nivel cada vez.
      const dot = await center(page, 'punto-a');
      await page.mouse.click(dot.x, dot.y);
      assert.deepEqual(await pressed(page), ['Grupo Externo']);
      await page.mouse.dblclick(dot.x, dot.y);
      assert.deepEqual(await pressed(page), ['Grupo Interno']);
      await page.mouse.dblclick(dot.x, dot.y);
      assert.deepEqual(await pressed(page), ['Forma punto-a']);

      // La capa bloqueada no se elige ni se mueve desde el lienzo.
      await page.keyboard.press('Escape');
      let mark = requests.length;
      const locked = await page.locator('[data-proxy="bloqueada"]').boundingBox();
      assert.ok(locked);
      await drag(page, { x: locked.x + 20, y: locked.y + 20 }, 60, -40);
      await page.waitForTimeout(600);
      assert.deepEqual(await pressed(page), []);
      assert.deepEqual(since(mark), []);
      assert.deepEqual(await geometry('bloqueada'), box(700, 1100, 300, 200));
      assert.equal(await page.getByRole('button', { name: 'Bloquear bloqueada' }).getAttribute('aria-pressed'), 'true');

      // Arrastrar el título: ninguna petición mientras se mueve; al soltar, una intervención y una vista previa.
      mark = requests.length;
      const title = await center(page, 'titulo');
      await page.mouse.move(title.x, title.y);
      await page.mouse.down();
      for (let step = 1; step <= 30; step++) await page.mouse.move(title.x + step * 3, title.y + step * 2);
      await page.waitForTimeout(400);
      assert.deepEqual(since(mark), [], 'el arrastre pidió algo antes de soltar');
      await page.mouse.up();
      await saved();
      await page.waitForTimeout(800);
      assert.deepEqual(since(mark).sort(), ['POST /api/visual-templates/mi-post/draft', 'POST /api/visual-templates/mi-post/preview']);
      const moved = await geometry('titulo');
      assert.ok(moved && Math.abs(moved.x - (96 + 180)) <= 12 && Math.abs(moved.y - (480 + 120)) <= 12, JSON.stringify(moved));
      await pageShows(page, 'titulo', moved.x);
      for (const row of (await fidelity(page)).rows) assert.ok(row.delta <= 1, `${row.id} se corre ${row.delta}px tras arrastrar`);

      // Con zoom, 67 px de pantalla son 100 px del diseño; cambiar el zoom no escribe nada.
      mark = requests.length;
      await page.getByRole('button', { name: 'Acercar' }).click();
      await page.getByLabel('Zoom').filter({ hasText: '67 %' }).waitFor();
      await page.waitForTimeout(500);
      assert.deepEqual(since(mark), []);
      const logo = await center(page, 'logo');
      await page.mouse.click(logo.x, logo.y);
      await drag(page, logo, 67, 0);
      await saved();
      const shifted = await geometry('logo');
      assert.ok(shifted && Math.abs(shifted.x - 180) <= 9 && shifted.y === 80, JSON.stringify(shifted));

      // Cada gesto es un paso: deshacer dos veces vuelve al diseño sembrado y rehacer trae el arrastre del título.
      await page.keyboard.press('Control+z');
      await saved();
      assert.deepEqual(await geometry('logo'), box(80, 80, 160, 160));
      assert.deepEqual(await geometry('titulo'), moved);
      await page.keyboard.press('Control+z');
      await saved();
      assert.deepEqual((await draft()).document, seeded.document);
      await page.keyboard.press('Control+Shift+z');
      await saved();
      assert.deepEqual(await geometry('titulo'), moved);

      // Redimensionar y girar con las asas de Moveable: cada gesto, una escritura del borrador.
      const writes = (mark: number) => since(mark).filter((request) => request.endsWith('/draft')).length;
      await page.locator('.layer-name', { hasText: 'Logo' }).click();
      mark = requests.length;
      const corner = await page.locator('.moveable-se').boundingBox();
      assert.ok(corner);
      await drag(page, { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 }, 67, 67);
      await saved();
      const resized = await geometry('logo');
      assert.ok(resized && resized.width > 200 && resized.height > 200 && resized.x === 80, JSON.stringify(resized));
      const handle = await page.locator('.moveable-rotation-control').boundingBox();
      assert.ok(handle);
      await drag(page, { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, 150, 150);
      await saved();
      const turned = await geometry('logo');
      assert.ok(turned && turned.rotation !== 0 && turned.width === resized.width, JSON.stringify(turned));
      assert.equal(writes(mark), 2);

      // Duplicar, borrar, ocultar, ordenar y alinear desde las capas: una escritura y un paso de deshacer cada una.
      const tree = () => names(page, '.layer-name');
      mark = requests.length;
      await page.getByRole('button', { name: 'Duplicar' }).click();
      await saved();
      assert.deepEqual((await tree()).filter((name) => name === 'SVG Logo').length, 2);
      await page.getByRole('button', { name: 'Borrar' }).click();
      await saved();
      assert.deepEqual((await tree()).filter((name) => name === 'SVG Logo').length, 1);
      await page.getByRole('button', { name: 'Ocultar Logo' }).click();
      await saved();
      assert.equal(await page.locator('[data-proxy="logo"]').count(), 0);
      await page.waitForFunction(() => !document.querySelector<HTMLIFrameElement>('.canvas-page')?.contentDocument?.querySelector('[data-capa="logo"]'));
      await page.getByRole('button', { name: 'Ocultar Logo' }).click();
      await saved();
      await page.locator('.layer-name', { hasText: 'Logo' }).click();
      await page.getByRole('button', { name: 'Bajar' }).click();
      await saved();
      // La lista va de arriba hacia abajo: el logo queda debajo del grupo y sobre el título.
      assert.deepEqual(await tree(), [
        'Grupo Externo',
        'Forma barra',
        'Grupo Interno',
        'Forma punto-b',
        'Forma punto-a',
        'SVG Logo',
        'Texto Título',
        'Forma bloqueada',
      ]);
      await page.getByRole('button', { name: 'Alinear: Izquierda' }).click();
      await saved();
      assert.equal((await geometry('logo'))?.x, 0);
      assert.equal(writes(mark), 6);
      for (let step = 0; step < 6; step++) {
        await page.getByRole('button', { name: 'Deshacer' }).click();
        await saved();
      }
      assert.deepEqual(await geometry('logo'), turned);

      // Al recargar se conservan la jerarquía, el orden y el aspecto.
      const before = await draft();
      const layout = await names(page, '.layer-name');
      await page.reload();
      await open();
      assert.deepEqual(await names(page, '.layer-name'), layout);
      assert.deepEqual((await draft()).document, before.document);
      await pageShows(page, 'titulo', moved.x);
      for (const row of (await fidelity(page)).rows) assert.ok(row.delta <= 1, `${row.id} se corre ${row.delta}px tras recargar`);

      assert.equal(claude, 0, 'el lienzo llamó a Claude');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      server.close();
    }
  },
);

