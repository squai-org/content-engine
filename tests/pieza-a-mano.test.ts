import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Item } from '../src/server/domain.ts';
import { login, proposal, setup } from './support.ts';

/** La app con sesión y un atajo para llamar la API. */
async function api(ctx: ReturnType<typeof setup>['ctx']) {
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  return async (path: string, method = 'GET', body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
}

test('pieza a mano: sin perfil dueño se rechaza con un error claro', async () => {
  const { ctx, instagram } = setup(async () => proposal);
  instagram.connected = true;
  const call = await api(ctx);
  const missing = await call('/items', 'POST', { title: 'Suelta', format: 'post' });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, 'Elige el perfil dueño de la pieza.');
  const unknown = await call('/items', 'POST', { title: 'Suelta', format: 'post', profile_id: 'nadie' });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.error, 'No existe ese perfil.');
  assert.deepEqual(ctx.store.listItems(), []);

  const created = await call('/items', 'POST', { title: 'Suelta', format: 'post', profile_id: 'squai' });
  assert.equal(created.status, 201);
  assert.equal((created.body as Item).profile_id, 'squai');
});

test('pieza a mano: un perfil inactivo no se puede elegir', async () => {
  const { ctx, instagram } = setup(async () => proposal);
  const call = await api(ctx);
  const inactive = await call('/items', 'POST', { title: 'Suelta', profile_id: 'squai' });
  assert.equal(inactive.status, 400);
  assert.equal(inactive.body.error, 'Squai está inactivo: conecta un canal para crearle piezas.');
  assert.deepEqual(ctx.store.listItems(), []);

  instagram.connected = true;
  assert.equal((await call('/items', 'POST', { title: 'Suelta', profile_id: 'squai' })).status, 201);
});

/** Un perfil con su canal de Instagram conectado: activo. */
function activeProfile(ctx: ReturnType<typeof setup>['ctx'], id: string, type: 'empresa' | 'persona', token = 'tok') {
  ctx.store.createProfile({ id, name: id, type });
  ctx.store.saveChannel(id, 'instagram', { accountId: id, username: id, avatar: '', token, expiresAt: null });
}

test('pieza a mano: la taxonomía sale del perfil dueño y lo de otro perfil se descarta', async () => {
  const { ctx } = setup(async () => proposal);
  activeProfile(ctx, 'acme', 'empresa');
  const call = await api(ctx);
  await call('/profiles/acme/taxonomy', 'PUT', { hooks: ['Mito roto'], situations: ['Bodega llena'] });

  const own = await call('/items', 'POST', { title: 'Propia', profile_id: 'acme', hook: 'Mito roto', situation: 'Bodega llena' });
  assert.equal(own.status, 201);
  assert.deepEqual([own.body.profile_id, own.body.hook, own.body.situation], ['acme', 'Mito roto', 'Bodega llena']);

  // "Creencia corregida" es un gancho de squai, no de acme.
  const foreign = await call('/items', 'POST', { title: 'Ajena', profile_id: 'acme', hook: 'Creencia corregida', situation: 'Otra' });
  assert.equal(foreign.status, 201);
  assert.deepEqual([foreign.body.hook, foreign.body.situation], ['', '']);
});

test('pieza a mano: los canales salen del perfil dueño y una pieza de empresa puede amplificarse en canales de personas', async () => {
  const { ctx, instagram } = setup(async () => proposal);
  instagram.connected = true;
  activeProfile(ctx, 'ana', 'persona');
  activeProfile(ctx, 'acme', 'empresa');
  const call = await api(ctx);
  const channelsOf = (id: string) => ctx.store.listPublications(id).map((p) => `${p.profile_id}/${p.network}`);

  // Sin elegir canales, la pieza va a los canales conectados de su perfil dueño.
  const plain = await call('/items', 'POST', { title: 'Sola', profile_id: 'squai' });
  assert.deepEqual(channelsOf(plain.body.id), ['squai/instagram']);

  const amplified = await call('/items', 'POST', {
    title: 'Amplificada',
    profile_id: 'squai',
    channels: [{ profile_id: 'squai', network: 'instagram' }, { profile_id: 'ana', network: 'instagram' }],
  });
  assert.equal(amplified.status, 201);
  assert.deepEqual(channelsOf(amplified.body.id).sort(), ['ana/instagram', 'squai/instagram']);

  // Solo el canal de la persona también vale.
  const onlyAna = await call('/items', 'POST', { title: 'Solo Ana', profile_id: 'squai', channels: [{ profile_id: 'ana', network: 'instagram' }] });
  assert.deepEqual(channelsOf(onlyAna.body.id), ['ana/instagram']);

  const before = ctx.store.listItems().length;
  const rejected = async (body: unknown, error: string) => {
    const response = await call('/items', 'POST', body);
    assert.equal(response.status, 400);
    assert.equal(response.body.error, error);
  };
  // Una pieza personal no se publica en la marca, ni una empresa en otra empresa.
  await rejected({ title: 'X', profile_id: 'ana', channels: [{ profile_id: 'squai', network: 'instagram' }] }, 'ana no puede publicar en el canal de Squai.');
  await rejected({ title: 'X', profile_id: 'squai', channels: [{ profile_id: 'acme', network: 'instagram' }] }, 'Squai no puede publicar en el canal de acme.');
  await rejected({ title: 'X', profile_id: 'squai', channels: [] }, 'Elige al menos un canal.');
  await rejected({ title: 'X', profile_id: 'squai', channels: [{ profile_id: 'squai', network: 'tiktok' }] }, 'Ese canal no está conectado.');
  ctx.store.disconnectChannel('ana', 'instagram');
  await rejected({ title: 'X', profile_id: 'squai', channels: [{ profile_id: 'ana', network: 'instagram' }] }, 'Ese canal no está conectado.');
  assert.equal(ctx.store.listItems().length, before);
});
