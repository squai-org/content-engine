import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Item, ItemView, Network } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import * as profiles from '../src/server/profiles.ts';
import { resolveReferences } from '../src/server/referencias.ts';
import * as sounds from '../src/server/sounds.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { login, MP3, reelProposal, setup } from './support.ts';

// La limpieza de un video al confirmarse su último destino (#191), con redes simuladas.

const HOUR = 3600000;
const ANA = { accountId: '2', username: 'ana.funda', avatar: '', token: 'tok-ana', expiresAt: null };
const CHANNELS = ['squai/instagram', 'ana/linkedin', 'ana/instagram'];

type Ctx = ReturnType<typeof setup>['ctx'];

const answer = (tag: string) => ({
  copies: CHANNELS.map((channel) => ({ channel, copy: `${channel} ${tag}`, first_comment: `Comentario ${tag}` })),
  revision: `Revisión ${tag}`,
});

/** Las rutas de los archivos de `dir`, relativas y ordenadas. */
function files(dir: string, base = dir): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path, base) : [relative(base, path).split('\\').join('/')];
  }).sort();
}

/** Lo que queda en disco de la pieza fuera del workspace. */
const leftovers = (ctx: Ctx, id: string) => files(ctx.config.dataDir).filter((path) => !path.startsWith('workspace/') && path.includes(id));

/** Todo lo demás: Biblioteca, sonidos y otras piezas. */
const others = (ctx: Ctx, id: string) =>
  Object.fromEntries(files(ctx.config.dataDir).filter((path) => !path.includes(id) && !path.startsWith('content.db')).map((path) => [path, readFileSync(join(ctx.config.dataDir, path), 'base64')]));

/** El estado completo del trabajo de la pieza: archivos, versiones e insumos. */
const work = (ctx: Ctx, id: string) => ({ files: leftovers(ctx, id), versions: ctx.store.listItemVersions(id), insumos: ctx.store.getItem(id)?.insumos });

/** Un perfil con composición nativa y audio autónomo; cada producción usa el siguiente sonido de `tracks`. */
async function world() {
  const tracks: string[] = [];
  let composed = 0;
  const env = setup(async (input: ExecutorInput) => {
    const properties = (input.schema as { properties?: Record<string, unknown> }).properties ?? {};
    if ('imports' in properties) return { local: [tracks[Math.min(composed, tracks.length - 1)]], imports: [], fallos: [], notas: '' };
    if ('aprobado' in properties) return { aprobado: true, revision: 'Se oye bien.' };
    if (input.profile !== 'squai') return answer(`v${composed}`);
    if (!input.writable) return reelProposal;
    composed += 1;
    writeFileSync(join(input.writable, 'index.html'), `<!doctype html><html><body><div data-composition-id="root">Corte ${composed}</div></body></html>`);
    mkdirSync(join(input.writable, '.capturas'), { recursive: true });
    writeFileSync(join(input.writable, '.capturas', 'escena-1.png'), 'png');
    return answer(`v${composed}`);
  });
  const { ctx, instagram } = env;
  ctx.media.normalize = ctx.media.normalizeVoice = async (source: string, target: string) => {
    copyFileSync(source, target);
    return 12;
  };
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => [144, 145, 146].includes(update.number)));
  for (const [title, bytes] of [['Tema uno', 1], ['Tema dos', 2]] as const) {
    const input = { name: `${title}.mp3`, title, author: `Autor de ${title}`, license: 'CC BY 4.0', attribution: `${title}, CC BY`, source: `https://sonidos.test/${bytes}` };
    tracks.push((await sounds.importSound(ctx, input, new Response(Buffer.concat([MP3, Buffer.alloc(8, bytes)])).body as ReadableStream)).id);
  }
  instagram.connected = true;
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  ctx.store.saveChannel('ana', 'linkedin', ANA);
  ctx.store.saveChannel('ana', 'instagram', ANA);
  return { ...env, tracks };
}

/** Lleva una pieza de video por su camino real hasta aprobada, con la fecha ya cumplida y sus amplificaciones. */
async function approved(env: Awaited<ReturnType<typeof world>>, seed: Partial<Item> = {}, networks: Network[] = ['linkedin', 'instagram']): Promise<Item> {
  const { ctx } = env;
  const created = lifecycle.create(ctx, { title: 'Un video', format: 'motion', service: 'One', cta: 'Diagnóstico', ...seed });
  // Crear un reel o una story no encola nada: la preproducción la pide la persona.
  if (!ctx.store.latestJob(created.id)) lifecycle.requestRun(ctx, 'produce', created.id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(created.id)?.status, 'preproduccion', ctx.store.latestJob(created.id)?.error ?? '');
  for (const network of networks) lifecycle.activateChannel(ctx, created.id, 'ana', network);
  lifecycle.approve(ctx, created.id);
  if (ctx.store.getItem(created.id)?.status === 'esperando-material') {
    const write = async () => {
      const asset = `${created.id}/material-original.mov`;
      const path = join(ctx.config.dataDir, 'media', asset);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, 'grabación de la persona');
      return asset;
    };
    if (seed.voiceover) {
      await lifecycle.replaceVoice(ctx, created.id, () => mediaFolder(ctx.config).stageVoice(created.id, '.mp3', new Response(MP3).body as ReadableStream));
    } else await lifecycle.replaceFootage(ctx, created.id, write);
  }
  await ctx.queue.work();
  const item = ctx.store.getItem(created.id) as Item;
  assert.equal(item.status, 'revision', JSON.stringify(ctx.store.listEvents(item.id)));
  return lifecycle.edit(ctx, item.id, { status: 'aprobada', scheduled_at: new Date(ctx.now().getTime() - 60000).toISOString() });
}

const states = (ctx: Ctx, id: string) => ctx.store.listPublications(id).map((entry) => entry.status);

async function api(ctx: Ctx) {
  const app = createApp(ctx);
  const cookie = await login(app);
  return (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { cookie } });
}

test('un fallo parcial y una reconexión pendiente conservan todo el trabajo; el último éxito lo limpia sin esperar', async () => {
  const env = await world();
  const { ctx, linkedin, instagram, clock } = env;
  const item = await approved(env);
  linkedin.failures.ana = 'LinkedIn: rechazado';
  instagram.revoked.push('ana');
  const before = work(ctx, item.id);
  assert.ok(before.files.some((path) => path.startsWith('composiciones/')) && before.files.some((path) => path.startsWith('insumos/')));

  await lifecycle.publishDue(ctx);
  assert.deepEqual(states(ctx, item.id), ['publicada', 'error', 'esperando-reconexion']);
  assert.deepEqual(work(ctx, item.id), before, 'con un destino fallido no se borra nada');

  // Se reintenta y sale LinkedIn: la amplificación de Instagram sigue esperando su reconexión.
  delete linkedin.failures.ana;
  lifecycle.retryPublication(ctx, item.id, 'ana', 'linkedin');
  await lifecycle.publishDue(ctx);
  assert.deepEqual(states(ctx, item.id), ['publicada', 'publicada', 'esperando-reconexion']);
  clock.advance(HOUR);
  assert.deepEqual(lifecycle.purgeFinished(ctx), []);
  assert.deepEqual(work(ctx, item.id), before, 'con una reconexión pendiente no se borra nada');

  const rest = others(ctx, item.id);
  instagram.revoked.length = 0;
  ctx.store.saveChannel('ana', 'instagram', ANA);
  await lifecycle.publishDue(ctx);
  const done = ctx.store.getItem(item.id) as Item;
  assert.equal(done.status, 'publicada');
  assert.ok(done.cleaned_at, 'se limpia con el último éxito');
  assert.deepEqual(leftovers(ctx, item.id), [`media/${item.assets[0]}`], 'los tres destinos comparten un solo MP4');
  assert.deepEqual(ctx.store.listItemVersions(item.id), []);
  assert.deepEqual(others(ctx, item.id), rest, 'Biblioteca, sonidos y workspace intactos');
});

test('cada destino conserva el MP4 que recibió, con sus textos, enlaces, costes, aprendizajes y licencias de sonido', async () => {
  const env = await world();
  const { ctx, linkedin, instagram, tracks } = env;
  const item = await approved(env, {}, ['linkedin']);
  linkedin.failures.ana = 'LinkedIn: rechazado';
  await lifecycle.publishDue(ctx);
  assert.deepEqual(states(ctx, item.id), ['publicada', 'error']);

  // Instagram ya salió con la primera versión; LinkedIn sale con una corregida, que lleva otra música.
  lifecycle.edit(ctx, item.id, { status: 'revision' });
  lifecycle.edit(ctx, item.id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Cambia la música' }] });
  await ctx.queue.work();
  const corrected = ctx.store.getItem(item.id) as Item;
  assert.equal(corrected.status, 'revision', corrected.error ?? '');
  assert.notDeepEqual(corrected.assets, item.assets);
  const learning = ctx.store.addLearning({ profile_id: 'squai', text: 'Música más calmada', item_id: item.id, scope: { kind: 'global', value: '' }, status: 'pendiente' });
  const cost = ctx.store.itemUsage(item.id);
  const jobs = ctx.store.listItemJobs(item.id).length;
  delete linkedin.failures.ana;
  lifecycle.edit(ctx, item.id, { status: 'aprobada', scheduled_at: ctx.now().toISOString() });
  const sent = ctx.store.listPublications(item.id);
  await lifecycle.publishDue(ctx);

  const done = ctx.store.getItem(item.id) as Item;
  assert.ok(done.cleaned_at);
  assert.deepEqual(leftovers(ctx, item.id), [`media/${item.assets[0]}`, `media/${corrected.assets[0]}`].sort());
  assert.equal(instagram.published[0].files[0], join(ctx.config.dataDir, 'media', item.assets[0]));
  assert.equal(linkedin.published[0].files[0], join(ctx.config.dataDir, 'media', corrected.assets[0]));
  assert.deepEqual(
    ctx.store.listPublications(item.id).map(({ copy, first_comment, permalink, assets }) => [copy, first_comment, permalink, assets]),
    [
      [sent[0].copy, sent[0].first_comment, 'https://instagram.com/p/x', item.assets],
      ['ana/linkedin v1', 'Comentario v1', 'https://www.linkedin.com/feed/update/urn:li:share:1/', corrected.assets],
    ],
  );
  assert.deepEqual(ctx.store.itemUsage(item.id), cost);
  assert.equal(ctx.store.listItemJobs(item.id).length, jobs);
  assert.ok(ctx.store.listLearnings().some((entry) => entry.id === learning.id && entry.item_id === item.id));

  // Las licencias de los dos temas quedan en la pieza aunque después se borren de Sonidos.
  for (const id of tracks) sounds.removeMusic(ctx, id);
  const request = await api(ctx);
  const view = (await (await request(`/api/items/${item.id}`)).json()) as ItemView;
  assert.deepEqual(
    view.spec?.credits?.map(({ title, author, license, source }) => [title, author, license, source]),
    [
      ['Tema uno', 'Autor de Tema uno', 'CC BY 4.0', 'https://sonidos.test/1'],
      ['Tema dos', 'Autor de Tema dos', 'CC BY 4.0', 'https://sonidos.test/2'],
    ],
  );
  // La API no ofrece versiones que restaurar, ni las entrega.
  assert.deepEqual(view.versions, []);
  assert.equal((await request(`/api/items/${item.id}/composicion?version=1`)).status, 404);
  assert.equal((await request(`/api/items/${item.id}/versions/1/reproduce`, { method: 'POST' })).status, 409);
  // Los dos MP4 se reproducen desde la app.
  for (const [asset] of [item.assets, corrected.assets]) {
    const played = await request(`/media/${asset}`);
    assert.equal(played.status, 200);
    assert.equal(await played.text(), readFileSync(join(ctx.config.dataDir, 'media', asset), 'utf8'));
  }
  // Sigue sirviendo de referencia, por identificador y por enlace, con el archivo de ese destino.
  const cite = (message: string) => resolveReferences(ctx, { ...done, id: 'otra', message, annotations: [] }).found.map((entry) => entry.video);
  assert.deepEqual(cite(`Como ${item.id}`), [join(ctx.config.dataDir, 'media', item.assets[0])]);
  assert.deepEqual(cite('Como https://www.linkedin.com/feed/update/urn:li:share:1/'), [join(ctx.config.dataDir, 'media', corrected.assets[0])]);
});

test('una limpieza cortada en cualquier paso se retoma sola y repetirla no cambia nada', async () => {
  const env = await world();
  const { ctx } = env;
  const clean = async (cut?: (id: string) => () => void) => {
    const item = await approved(env, {}, []);
    const restore = cut?.(item.id);
    await lifecycle.publishDue(ctx);
    if (restore) {
      assert.equal(ctx.store.getItem(item.id)?.cleaned_at, null, 'quedó cortada');
      restore();
      // La pieza a medio limpiar se consulta igual y no ofrece versiones vacías.
      const view = lifecycle.view(ctx, ctx.store.getItem(item.id) as Item);
      for (const { iteration } of view.versions) assert.ok(existsSync(join(ctx.config.dataDir, 'composiciones', item.id, `v${iteration}`)));
      await lifecycle.publishDue(ctx);
    }
    const state = () => {
      const { cleaned_at, assets, spec, insumos, status } = ctx.store.getItem(item.id) as Item;
      return JSON.parse(JSON.stringify({
        cleaned: Boolean(cleaned_at), assets, credits: spec?.credits, insumos, status,
        files: leftovers(ctx, item.id), versions: ctx.store.listItemVersions(item.id),
        events: ctx.store.listEvents(item.id).filter((event) => event.kind === 'limpieza').length,
      }).replaceAll(item.id, 'ID'));
    };
    const first = state();
    await lifecycle.publishDue(ctx);
    assert.deepEqual(lifecycle.purgeFinished(ctx), []);
    assert.deepEqual(state(), first, 'repetirla no cambia nada');
    return first;
  };
  const fail = (method: 'deleteItemVersions' | 'mediaSharedWithOthers' | 'updateItem', when: (patch: unknown) => boolean = () => true) => () => {
    const original = ctx.store[method] as (...args: unknown[]) => unknown;
    Object.assign(ctx.store, {
      [method]: (...args: unknown[]) => {
        if (when(args[1])) throw new Error('corte');
        return original(...args);
      },
    });
    return () => void Object.assign(ctx.store, { [method]: original });
  };
  const whole = await clean();
  assert.equal(whole.files.length, 1);
  assert.equal(whole.versions.length, 0);
  const steps = [
    fail('deleteItemVersions'),
    fail('mediaSharedWithOthers'),
    fail('updateItem', (patch) => 'cleaned_at' in (patch as object)),
  ];
  for (const step of steps) {
    const resumed = await clean(step);
    // Cada pieza eligió su tema: lo demás es idéntico.
    assert.deepEqual({ ...resumed, credits: resumed.credits.length }, { ...whole, credits: whole.credits.length });
  }
});

test('un reel y un motion con voz borran la grabación y su transcripción; lo que usa otra pieza se conserva', async () => {
  const env = await world();
  const { ctx } = env;
  for (const seed of [{ format: 'reel' }, { format: 'motion', voiceover: true }] as Partial<Item>[]) {
    const item = await approved(env, seed, []);
    const media = files(join(ctx.config.dataDir, 'media', item.id));
    assert.ok(media.includes('material.json'), media.join(', '));
    // Otra pieza, sin publicar, usa la grabación de esta.
    const other = lifecycle.create(ctx, { title: 'Otra', format: 'reel' });
    ctx.store.updateItem(other.id, { footage: item.footage });
    await lifecycle.publishDue(ctx);
    assert.ok(ctx.store.getItem(item.id)?.cleaned_at);
    assert.deepEqual(leftovers(ctx, item.id), [`media/${item.assets[0]}`, `media/${item.footage}`].sort());
    ctx.store.deleteItem(other.id);
  }
});

test('una story de video de otra época, ya publicada, se limpia en la siguiente pasada; un post espera sus tres días', async () => {
  const env = await world();
  const { ctx } = env;
  const make = (seed: Partial<Item>, asset: string) => {
    const item = lifecycle.create(ctx, { title: 'Antes', ...seed });
    const media = join(ctx.config.dataDir, 'media', item.id);
    mkdirSync(media, { recursive: true });
    for (const name of [asset, 'material.json', 'v1-viejo.jpg']) writeFileSync(join(media, name), name);
    ctx.store.updateItem(item.id, { assets: [`${item.id}/${asset}`], iteration: 2, finished_at: ctx.now().toISOString() });
    ctx.store.updatePublication(item.id, 'squai', 'instagram', { status: 'publicada', assets: null });
    ctx.store.setStatus(item.id, 'publicada', null);
    ctx.store.addItemVersion(item.id, { iteration: 2, spec: { template: '', slides: [], script: '' }, insumos: null, music_id: null, replay: null });
    return item.id;
  };
  const story = make({ format: 'story', story_material: 'video' }, 'v2.mp4');
  const post = make({ format: 'post' }, 'v2-1.jpg');
  await lifecycle.publishDue(ctx);
  assert.deepEqual(leftovers(ctx, story), [`media/${story}/v2.mp4`]);
  assert.deepEqual(ctx.store.listItemVersions(story), []);
  assert.equal(leftovers(ctx, post).length, 3, 'el post sigue completo');
  assert.equal(ctx.store.getItem(post)?.cleaned_at, null);
  env.clock.advance(3 * 24 * HOUR);
  await lifecycle.publishDue(ctx);
  assert.equal(ctx.store.getItem(post)?.cleaned_at, null, 'la pasada del programador no limpia piezas estáticas');
  assert.deepEqual(lifecycle.purgeFinished(ctx), [post]);
  assert.deepEqual(leftovers(ctx, post), [`media/${post}/v2-1.jpg`]);
  assert.equal(ctx.store.listItemVersions(post).length, 1, 'su ciclo no cambia');
});

test('borrar una pieza de video borra también sus composiciones', async () => {
  const env = await world();
  const item = await approved(env, {}, []);
  await lifecycle.remove(env.ctx, item.id);
  assert.deepEqual(leftovers(env.ctx, item.id), []);
});
