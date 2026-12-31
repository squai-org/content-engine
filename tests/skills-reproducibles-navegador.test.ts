/**
 * Renovar las instrucciones desde la pieza y ver el aviso de auxiliares sin fijar (#292). Datos controlados, sin Claude.
 * Se ejecuta sola: `node --test tests/skills-reproducibles-navegador.test.ts`.
 */
import { test } from 'node:test';
import { UNPINNED_EVENT } from '../src/server/domain.ts';
import { captureInsumos } from '../src/server/insumos.ts';
import { capture, openApp, openPiece, options, step } from './web-support.ts';

test('la pieza muestra qué auxiliares usa sin fijar y deja renovar sus instrucciones', options, async (t) => {
  let id = '';
  const { page, url, ctx } = await openApp(t, [], {}, async (_, ctx) => {
    for (const hook of ctx.store.listHooks()) ctx.store.updateHook(hook.id, { enabled: false });
    const item = ctx.store.createItem({ title: 'Carrusel por aprobar', format: 'carrusel' });
    id = item.id;
    ctx.store.updateItem(id, { iteration: 1, insumos: captureInsumos(ctx, item).hash });
    ctx.store.setStatus(id, 'revision', null);
    ctx.store.addEvent(id, UNPINNED_EVENT, 'Usa los auxiliares de ahora en ganchos.');
  });
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=principal&perfil=squai`);
  await openPiece(page, id);
  const warning = page.getByText('Usa los auxiliares de ahora en ganchos.').first();
  await step('el aviso se ve sin abrir los detalles', true, () => warning.isVisible());
  await capture(page, 'auxiliares-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await capture(page, 'auxiliares-oscuro');

  await page.getByRole('button', { name: 'Más acciones' }).click();
  await page.getByRole('menuitem', { name: 'Renovar instrucciones' }).click();
  await step('el aviso se cierra', 0, () => page.getByText('Usa los auxiliares de ahora en ganchos.').and(page.locator('.sq-mensaje *')).count());
  await step('queda dicho en la pieza', true, async () => ctx.store.listEvents(id).some(({ detail }) => detail.startsWith('Se renovaron las instrucciones')));
});
