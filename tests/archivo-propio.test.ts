// La persona reemplaza los archivos de una pieza con uno suyo (#243): queda como otra versión y se puede volver a cualquiera.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Item, ItemView } from '../src/server/domain.ts';
import { scene as chat } from './chat-support.ts';
import { activate, copies, proposal, writeSlides } from './support.ts';

/** Un carrusel con su primera versión en revisión. */
async function scene() {
  const env = await chat();
  const { ctx, call, request } = env;
  activate(ctx);
  ctx.executor = async (input) => {
    if (input.writable) writeSlides(input.writable, proposal.slides);
    return { ...structuredClone(proposal), copies: copies(proposal.copies[0].copy, 'squai/instagram'), revision: 'Revisado.' };
  };
  ctx.store.updateHook('aprobar-preproduccion', { enabled: true });
  const { id } = ctx.store.createItem({ title: 'Delegar', format: 'carrusel', profile_id: 'squai' });
  const drain = async () => { while (await ctx.queue.work()); };
  await call('POST', `/items/${id}/run`, { action: 'produce' });
  await drain();
  const item = () => ctx.store.getItem(id) as Item;
  assert.deepEqual([item().status, item().iteration, item().assets.length], ['revision', 1, 4], item().error ?? '');
  const view = async () => (await call('GET', `/items/${id}`)).body as ItemView;
  const replace = async (text: string) => {
    const response = await request(`/items/${id}/assets?name=mia.jpg`, { method: 'POST', body: Buffer.from(text) });
    assert.equal(response.status, 200, await response.clone().text());
    return item().assets;
  };
  const back = async (version: number) => {
    const asked = await call('POST', `/items/${id}/versions/${version}/reproduce`);
    await drain();
    return asked.status;
  };
  return { ...env, item, view, replace, back };
}

test('un archivo propio queda como la versión siguiente y la de antes se conserva', async () => {
  const { item, view, replace } = await scene();
  const before = item();
  const assets = await replace('mi imagen');
  assert.deepEqual([item().iteration, item().status, assets.length], [2, 'revision', 1]);
  const { looks = [], publications = [], events = [] } = await view();
  assert.deepEqual(looks.map(({ iteration, assets, usable }) => [iteration, assets, usable]), [[1, before.assets, true], [2, assets, true]]);
  assert.equal(publications[0].copy, proposal.copies[0].copy, 'el texto no cambia');
  assert.ok(events.some(({ detail }) => detail === 'Versión 2 con un archivo propio'));
});

test('se vuelve a la versión del agente y después a la propia, con sus mismos archivos', async () => {
  const { item, replace, back } = await scene();
  const own = await replace('mi imagen');
  assert.equal(await back(1), 200);
  assert.deepEqual([item().iteration, item().assets.length, item().status], [3, 4, 'revision'], item().error ?? '');
  assert.equal(await back(2), 200);
  assert.deepEqual([item().iteration, item().assets, item().status], [4, own, 'revision'], item().error ?? '');
});

test('antes de la primera versión, el archivo se guarda sin contar como una', async () => {
  const { ctx, request } = await scene();
  const { id } = ctx.store.createItem({ title: 'Otra', format: 'post', profile_id: 'squai' });
  await request(`/items/${id}/assets?name=mia.jpg`, { method: 'POST', body: Buffer.from('mi imagen') });
  assert.deepEqual([ctx.store.getItem(id)?.iteration, ctx.store.getItem(id)?.assets.length], [0, 1]);
});
