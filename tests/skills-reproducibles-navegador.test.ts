/**
 * Renovar las instrucciones desde el menú de la pieza, sin un aviso que lo pida (#292). Datos controlados, sin Claude.
 * Se ejecuta sola: `node --test tests/skills-reproducibles-navegador.test.ts`.
 */
import { test } from 'node:test';
import { UNPINNED_EVENT } from '../src/server/domain.ts';
import { captureInsumos } from '../src/server/insumos.ts';
import { capture, openApp, openPiece, options, step } from './web-support.ts';

test('una pieza con auxiliares sin fijar deja renovar sus instrucciones desde su menú, sin avisos', options, async (t) => {
  let id = '';
  const { page, url, ctx } = await openApp(t, [], {}, async (_, ctx) => {
    for (const hook of ctx.store.listHooks()) ctx.store.updateHook(hook.id, { enabled: false });
    const item = ctx.store.createItem({ title: 'Carrusel por aprobar', format: 'carrusel' });
    id = item.id;
    ctx.store.updateItem(id, { iteration: 1, insumos: captureInsumos(ctx, item).hash });
    ctx.store.setStatus(id, 'revision', null);
    ctx.store.addEvent(id, UNPINNED_EVENT, 'Un aviso largo guardado antes, con la lista de archivos de cada skill.');
  });
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=principal&perfil=squai`);
  await openPiece(page, id);
  await page.getByRole('button', { name: 'Detalles avanzados' }).waitFor();
  await step('no hay avisos', 0, () => page.locator('.sq-mensaje').count());
  await capture(page, 'auxiliares-sin-aviso');

  await page.getByRole('button', { name: 'Más acciones' }).click();
  await page.getByRole('menuitem', { name: 'Renovar instrucciones' }).click();
  await step('queda dicho en la pieza', true, async () => ctx.store.listEvents(id).some(({ detail }) => detail.startsWith('Se renovaron las instrucciones')));
});
