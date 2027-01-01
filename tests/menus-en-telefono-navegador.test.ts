/** Lo que hacía lentos los menús en el teléfono: las listas bajaban los videos enteros y el fondo se volvía a desenfocar. */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PNG } from './chat-support.ts';
import { capture, openApp, options, step } from './web-support.ts';

test('en el teléfono, Producción, el Calendario y la Biblioteca enseñan los videos sin bajarlos', options, async (t) => {
  let id = '';
  const asked = new Set<string>();
  const { page } = await openApp(
    t,
    [],
    { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    async (page, ctx) => {
      page.on('request', (request) => {
        const { pathname, search } = new URL(request.url());
        if (pathname.startsWith('/media/')) asked.add(pathname + search);
      });
      id = ctx.store.createItem({ title: 'Video por aprobar', format: 'motion', profile_id: 'squai', scheduled_at: ctx.now().toISOString() }).id;
      mkdirSync(join(ctx.config.dataDir, 'media', id), { recursive: true });
      writeFileSync(join(ctx.config.dataDir, 'media', id, 'v1.mp4'), 'video entero');
      ctx.store.updateItem(id, { assets: [`${id}/v1.mp4`], iteration: 1 });
      ctx.store.setStatus(id, 'revision', null);
    },
    {},
    { still: async (_source, _at, target) => writeFileSync(target, PNG) },
  );
  const drawn = (scope: string) => page.locator(`${scope} img`).first().evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0);
  const menu = page.getByRole('navigation', { name: 'Menú' });
  for (const [tab, scope] of [['Producción', '.sq-panel .sq-cuadro'], ['Calendario', 'main .sq-cuadro'], ['Biblioteca', 'main .sq-teja']] as const) {
    await menu.getByRole('button', { name: tab }).tap();
    await step(`${tab} enseña la imagen del video`, [true, 0], async () => [await drawn(scope), await page.locator('video').count()]);
    await capture(page, `menus-telefono-${tab.toLowerCase()}`);
  }
  assert.deepEqual([...asked], [`/media/${id}/v1.mp4?miniatura`]);

  await page.getByRole('button', { name: 'Mostrar el menú' }).tap();
  await step('el menú lateral se abre', true, () => page.getByRole('dialog', { name: 'Perfiles y chats' }).isVisible());
  await capture(page, 'menus-telefono-cajon');
  // El desenfoque del fondo cuesta según su área y su radio: reducido, cada lado es la octava parte y se ve del mismo tamaño.
  const { radius, laid, seen } = await page.locator('.sq-fondo').evaluate((node) => ({
    radius: Number(/blur\(([\d.]+)px\)/.exec(getComputedStyle(node.firstElementChild as Element).filter)?.[1]),
    laid: (node as HTMLElement).offsetWidth,
    seen: Math.round(node.getBoundingClientRect().width),
  }));
  assert.ok(radius <= 16 && laid <= 50, `el fondo desenfoca ${radius} px sobre ${laid} px de ancho`);
  assert.ok(Math.abs(seen - 390) <= 8, `el fondo cubre ${seen} px`);
});
