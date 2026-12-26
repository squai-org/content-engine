import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, proposal, reach, setup } from './support.ts';

test('las conversiones se cargan a mano solo en una pieza publicada', async () => {
  const { ctx, instagram } = setup(async () => proposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const patch = (id: string, body: object) =>
    app.request(`/api/items/${id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });

  const item = await reach(ctx, 'aprobada', { title: 'x', format: 'carrusel', cta: 'Diagnóstico' }, new Date(ctx.now().getTime() - 60000).toISOString());
  assert.equal(item.conversions, null);
  const early = await patch(item.id, { conversions: 3 });
  assert.equal(early.status, 409);

  instagram.connected = true;
  await lifecycle.publishDue(ctx);
  assert.equal(ctx.store.getItem(item.id)?.status, 'publicada');

  const saved = await patch(item.id, { conversions: 7 });
  assert.equal(saved.status, 200);
  assert.equal(((await saved.json()) as { conversions: number }).conversions, 7);
  const read = (await (await app.request(`/api/items/${item.id}`, { headers })).json()) as Record<string, unknown>;
  assert.equal(read.conversions, 7);

  assert.equal((await patch(item.id, { conversions: -1 })).status, 400);
  assert.equal((await patch(item.id, { conversions: 2.5 })).status, 400);
  const cleared = await patch(item.id, { conversions: null });
  assert.equal(((await cleared.json()) as { conversions: number | null }).conversions, null);
});
