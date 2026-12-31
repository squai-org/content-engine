import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Executor, ExecutorInput } from '../src/server/agents.ts';
import { insights, proposal, useTool } from './support.ts';
import { openApp, openMore, step } from './web-support.ts';

test('la tarjeta de resultados muestra fuente, fechas, cifras y enlace, distingue lo ausente y solo sugiere', async (t) => {
  let answer: (input: ExecutorInput) => Promise<unknown> = async () => ({});
  let clock!: Parameters<NonNullable<Parameters<typeof openApp>[3]>>[2];
  const { page, ctx, url } = await openApp(t, [], {}, async (_page, ctx, time) => {
    clock = time;
    const executor: Executor = (input) => (input.agent === 'coordinador' ? answer(input) : Promise.resolve(proposal));
    ctx.executor = executor;
  });
  ctx.store.saveChannel('squai', 'instagram', { accountId: 'squai-ig', username: 'squaihq', token: 'falso', expiresAt: null, avatar: '' });
  const link = 'https://ig.test/p/uno';
  const published = new Date(ctx.now().getTime() - 2 * 86_400_000);
  for (const [title, permalink] of [['Pieza medida', link], ['Pieza sin dato', 'https://ig.test/p/dos']]) {
    clock.set(published.toISOString());
    const item = ctx.store.createItem({ title, format: 'post', profile_id: 'squai' }, [{ profile_id: 'squai', network: 'instagram' }]);
    ctx.store.updatePublication(item.id, 'squai', 'instagram', { permalink, status: 'publicada' });
  }
  clock.set(new Date(published.getTime() + 2 * 86_400_000).toISOString());
  ctx.networks.instagram.insights = async () => ({
    ...insights, fetchedAt: ctx.now().getTime(),
    media: [{ permalink: link, id: 'uno', caption: '', thumbnail: '', timestamp: published.toISOString(), type: 'IMAGE', likes: 7, comments: 0, reach: null, saved: null, shares: null, views: null }],
  });
  answer = async (input) => {
    await useTool(input, 'consultar_resultados', { sugerencia: 'Repetir el tema que más gustó' });
    return { respuesta: 'Esto es lo que hay.', piezas: [] };
  };

  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await page.getByRole('textbox', { name: 'Mensaje' }).fill('¿Cómo vamos?');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await page.getByRole('log', { name: 'Mensajes' }).getByText('¿Cómo vamos?', { exact: true }).waitFor();
  await ctx.queue.work('chat');

  const card = page.getByRole('region', { name: 'Resultados' });
  await step('de un vistazo, los totales de la cuenta', true, () => card.getByText('7 me gusta · 0 comentarios', { exact: true }).isVisible());
  const suggestion = card.getByRole('listitem').filter({ hasText: 'Siguiente paso sugerido' });
  assert.match(await suggestion.innerText(), /Repetir el tema que más gustó[\s\S]*No se ha encargado nada/);
  assert.equal(await suggestion.getByRole('button').count(), 0);
  await openMore(card, 'Ver más: Instagram · @squaihq');
  const source = card.getByRole('region', { name: 'Instagram · @squaihq' });
  await step('llega la cuenta consultada', true, () => source.isVisible());
  const text = await source.innerText();
  for (const expected of ['7 me gusta · 0 comentarios', 'Sin dato: alcance, guardados', 'Publicada el', 'leída el', '1 con métricas · 1 sin datos', 'Sin datos de la red.']) {
    assert.ok(text.includes(expected), `falta «${expected}» en: ${text}`);
  }
  assert.equal(await source.getByRole('link', { name: 'Ver publicación' }).first().getAttribute('href') !== null, true);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  const fuera = () => card.evaluate((node) => { const edge = node.getBoundingClientRect(); return [node.scrollWidth, node.clientWidth, innerWidth, ...[...node.querySelectorAll('*')].filter((each) => !each.closest('dialog') && each.getBoundingClientRect().right > edge.right).map((each) => each.className + ' ' + each.getBoundingClientRect().right), 'dlg ' + node.querySelector('dialog')?.getBoundingClientRect().right].join(' | '); });
  console.log('FUERA1', await fuera());
  await page.waitForTimeout(600);
  console.log('FUERA2', await fuera());
  assert.equal(await card.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  await source.getByRole('button', { name: 'Pieza medida' }).click();
  await step('el título abre la pieza', true, () => page.getByRole('dialog', { name: 'Pieza medida' }).isVisible());
});
