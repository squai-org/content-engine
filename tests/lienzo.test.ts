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

/**
 * La app real en Chromium con la plantilla `mi-post` sembrada con `seed`; `executor` hace de Claude. `open` entra
 * al editor y espera `layers` capas en la página compilada; `since` filtra lo que un gesto puede pedir.
 */
async function editor(executor: Parameters<typeof setup>[0], seed: Operation[]) {
  const web = mkdtempSync(join(tmpdir(), 'ce-web-'));
  await build({ configFile: resolve('vite.config.ts'), logLevel: 'error', build: { outDir: web, emptyOutDir: true } });
  const world = setup(executor, { PUBLIC_URL: 'http://127.0.0.1' });
  const app = createApp({ ...world.ctx, config: { ...world.ctx.config, webDir: web } });
  const cookie = await login(app);
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const response = await app.request(path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${await response.clone().text()}`);
    return (await response.json()) as T;
  };
  await call('POST', '/api/visual-templates?profile=squai', { name: 'mi-post' });
  if (seed.length) await call('POST', '/api/visual-templates/mi-post/draft?profile=squai', { revision: 1, operations: seed });
  const draft = () => call<VisualTemplateState>('GET', '/api/visual-templates/mi-post?profile=squai');
  const geometry = async (id: string) => findLayer((await draft()).document, id)?.layer.geometry;

  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await chromium.launch({ executablePath: shell });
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
  const open = async (layers: number) => {
    await page.getByRole('button', { name: 'Templates' }).first().click();
    await page.getByRole('button', { name: 'mi-post' }).click();
    await page.waitForFunction((count) => {
      const frame = document.querySelector<HTMLIFrameElement>('.canvas-page');
      return frame?.contentDocument?.querySelectorAll('[data-capa]').length === count;
    }, layers);
  };
  await page.goto(base);
  await page.getByPlaceholder('Contraseña').fill('clave');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByRole('button', { name: 'Calendario' }).first().waitFor();
  const close = async () => {
    await browser.close();
    server.close();
  };
  return { page, errors, requests, since, saved, open, draft, geometry, close };
}

test(
  'el lienzo edita un grupo anidado, respeta una capa bloqueada y un SVG; arrastrar no llama a Claude ni renderiza en cada movimiento',
  { skip: shell ? false : 'no hay headless shell de playwright', timeout: 120_000 },
  async () => {
    let claude = 0;
    const { page, errors, requests, since, saved, open: openAll, draft, geometry, close } = await editor(async () => {
      claude++;
      return {};
    }, SEED);
    const seeded = await draft();
    const open = () => openAll(LAYERS.length);
    try {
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
      await close();
    }
  },
);

test(
  'con Claude desconectado el editor muestra chat, lienzo, capas y Código, y crea, agrupa y bloquea capas con un paso de deshacer cada gesto',
  { skip: shell ? false : 'no hay headless shell de playwright', timeout: 120_000 },
  async () => {
    let claude = 0;
    const { page, errors, requests, since, saved, open, draft, close } = await editor(async () => {
      claude++;
      throw new Error('Claude no tiene una sesión iniciada en el servidor.');
    }, []);
    const blank = await draft();
    try {
      await open(1);

      // Chat a la izquierda, lienzo al centro, capas y propiedades a la derecha.
      const chat = await page.getByRole('complementary', { name: 'Chat de la plantilla' }).boundingBox();
      const center = await page.locator('.visual-center').boundingBox();
      const side = await page.locator('.template-side').boundingBox();
      assert.ok(chat && center && side);
      assert.ok(chat.x + chat.width <= center.x + 1 && center.x + center.width <= side.x + 1, JSON.stringify({ chat, center, side }));
      await page.locator('.template-side').getByRole('heading', { name: 'Capas' }).waitFor();

      // Claude no responde: el turno falla sin tocar el borrador y el lienzo sigue.
      await page.getByLabel('Pedido para Claude').fill('Agrega un logo');
      await page.getByRole('button', { name: 'Enviar' }).click();
      await page.getByText('Claude no tiene una sesión iniciada en el servidor.').waitFor();
      await page.getByText('El borrador no cambió.').waitFor();
      assert.equal(claude, 1);
      assert.deepEqual((await draft()).document, blank.document);

      // Cada tipo de capa desde la barra; con el contenedor elegido, la forma nace adentro.
      const ids = async () => new Set([...JSON.stringify((await draft()).document).matchAll(/"id":"([^"]+)"/g)].map((match) => match[1]));
      const mark = requests.length;
      const added: string[] = [];
      for (const label of ['contenedor', 'forma', 'texto', 'imagen', 'svg']) {
        if (label === 'texto') await page.keyboard.press('Escape');
        const known = await ids();
        await page.getByRole('button', { name: `Añadir ${label}`, exact: true }).click();
        await saved();
        const fresh = [...(await ids())].filter((id) => !known.has(id));
        assert.equal(fresh.length, 1, `${label}: ${fresh}`);
        added.push(fresh[0]);
      }
      const created = (await draft()).document;
      const [container, shapeId, text, image, svg] = added;
      assert.deepEqual(
        added.map((id) => findLayer(created, id)?.layer.type),
        ['container', 'shape', 'text', 'image', 'svg'],
      );
      assert.equal((findLayer(created, shapeId)?.parent as Layer).id, container);
      await page.waitForFunction(
        (ids) => ids.every((id) => document.querySelector<HTMLIFrameElement>('.canvas-page')?.contentDocument?.querySelector(`[data-capa="${id}"]`)),
        added,
      );

      // Agrupar el texto y el SVG.
      await page.locator('.layer-name', { hasText: /^Texto Texto$/ }).click();
      await page.locator('.layer-name', { hasText: /^SVG SVG$/ }).click({ modifiers: ['Shift'] });
      await page.getByRole('button', { name: 'Agrupar', exact: true }).click();
      await saved();
      const grouped = (await draft()).document;
      const group = (findLayer(grouped, text)?.parent as Layer).id;
      assert.equal(findLayer(grouped, group)?.layer.type, 'group');
      assert.equal((findLayer(grouped, svg)?.parent as Layer).id, group);

      // Bloquear la imagen: arrastrarla por su franja de arriba, que no tapa otra capa, no cambia nada.
      await page.getByRole('button', { name: 'Bloquear Imagen', exact: true }).click();
      await saved();
      const fixed = (await draft()).document;
      assert.equal(findLayer(fixed, image)?.layer.locked, true);
      await page.keyboard.press('Escape');
      const steps = since(mark).filter((request) => request.endsWith('/draft')).length;
      const locked = await page.locator(`[data-proxy="${image}"]`).boundingBox();
      assert.ok(locked);
      await drag(page, { x: locked.x + locked.width / 2, y: locked.y + 4 }, 80, 60);
      await page.waitForTimeout(600);
      assert.equal(since(mark).filter((request) => request.endsWith('/draft')).length, steps, 'la imagen bloqueada se movió');
      assert.deepEqual((await draft()).document, fixed);
      assert.equal(steps, 7, 'cinco capas, agrupar y bloquear: una escritura cada uno');

      // Cada gesto, un paso de deshacer: siete pasos vuelven al borrador en blanco.
      for (let step = 0; step < steps; step++) {
        await page.getByRole('button', { name: 'Deshacer' }).click();
        await saved();
      }
      assert.deepEqual((await draft()).document, blank.document);

      // Código muestra la fuente del mismo documento.
      await page.getByRole('tab', { name: 'Código' }).click();
      await page.getByRole('tab', { name: 'Código', selected: true }).waitFor();

      assert.equal(claude, 1, 'el lienzo llamó a Claude');
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  },
);

