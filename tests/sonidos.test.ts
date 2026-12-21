import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { login, setup } from './support.ts';

type Track = { id: string; title: string; url: string; mood: string; bpm: number | null; duration: number | null; source: string };
type Library = { moods: string[]; music: Track[]; effects: { name: string; url: string }[] };

const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 1)]);
const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(32)]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const SOUNDS = WORKSPACE_UPDATES.find((update) => update.number === 122);

test('actualización 133 instala diseño sonoro y valores de mezcla en cada perfil', () => {
  const { ctx } = setup(async () => ({}));
  const update = WORKSPACE_UPDATES.find(({ number }) => number === 133);
  assert.ok(update);
  const profile = ctx.workspace.profile('squai');
  const file = 'sistema-de-video.md';
  const before = profile.read('bases', file)!.replace(/^mezcla\..*\r?\n/gm, '');
  profile.write('bases', file, before, 'archivos');
  applyWorkspaceUpdates(ctx, [update]);
  const read = (path: string) => readFileSync(join(ctx.workspace.root, path), 'utf8');
  assert.match(read('.claude/skills/diseno-sonoro/SKILL.md'), /sfx/);
  assert.match(read('bases/perfiles/squai/sistema-de-video.md'), /mezcla.cama-db: -16,5/);
  revertWorkspaceUpdate(ctx, 133);
  assert.equal(profile.read('bases', file), before);
});

test('Archivos rechaza tiempos y ganancias incompatibles con la mezcla', () => {
  const { ctx } = setup(async () => ({}));
  const profile = ctx.workspace.profile('squai');
  const file = 'sistema-de-video.md';
  const settings = profile.read('bases', file)!;
  for (const [key, value] of [['ataque-s', '0'], ['salida-s', '-1'], ['ducking-db', '3'], ['pico-db', '1'], ['voz-hz', '0']]) {
    const line = new RegExp(`mezcla\\.${key}: .*`);
    assert.throws(() => profile.write('bases', file, settings.replace(line, `mezcla.${key}: ${value}`), 'archivos'), new RegExp(key));
  }
});

async function soundsApp(ports: Parameters<typeof setup>[2] = {}) {
  const made = setup(async () => ({}), {}, ports);
  if (SOUNDS) applyWorkspaceUpdates(made.ctx, [SOUNDS]);
  const app = createApp(made.ctx);
  const headers = { cookie: await login(app) };
  const library = async () => (await (await app.request('/api/sonidos', { headers })).json()) as Library;
  const upload = (name: string, body: BodyInit = MP3) =>
    app.request(`/api/sonidos/musica?name=${encodeURIComponent(name)}`, { method: 'POST', headers, body });
  const tag = (id: string, patch: object) =>
    app.request(`/api/sonidos/musica/${id}`, {
      method: 'PATCH',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    });
  return { ...made, app, headers, library, upload, tag };
}

test('la actualización 122 deja los 6 efectos sintetizados y los ánimos iniciales en la biblioteca', async () => {
  assert.ok(SOUNDS, 'falta la actualización 122');
  const { app, headers, library } = await soundsApp();
  const { effects, moods, music } = await library();
  assert.deepEqual(effects.map((effect) => effect.name), ['ding', 'pop', 'sparkle', 'step', 'tap', 'whoosh']);
  assert.ok(moods.includes('Relajado') && moods.includes('Enérgico'));
  assert.deepEqual(music, []);
  const pop = await app.request(effects[1].url, { headers });
  assert.equal(pop.status, 200);
  assert.equal(pop.headers.get('content-type'), 'audio/wav');
  assert.equal(Buffer.from(await pop.arrayBuffer()).subarray(8, 12).toString(), 'WAVE');
});

test('subir un tema lo agrega a la biblioteca con su audio y luego se etiqueta', async () => {
  const { app, headers, library, upload, tag } = await soundsApp();
  const response = await upload('Autumn Trail.mp3');
  assert.equal(response.status, 201);
  const track = (await response.json()) as Track;
  assert.equal(track.title, 'Autumn Trail');
  assert.deepEqual([track.mood, track.bpm, track.duration, track.source], ['', null, null, '']);
  const audio = await app.request(track.url, { headers });
  assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), MP3);

  const source = 'https://pixabay.com/music/beats-autumn-trail-loop-100-bpm-10020/';
  const tagged = await tag(track.id, { title: 'Autumn Trail (Loop)', mood: 'Relajado', bpm: 100, duration: 77, source });
  assert.equal(tagged.status, 200);
  const [saved] = (await library()).music;
  assert.deepEqual(
    { title: saved.title, mood: saved.mood, bpm: saved.bpm, duration: saved.duration, source: saved.source },
    { title: 'Autumn Trail (Loop)', mood: 'Relajado', bpm: 100, duration: 77, source },
  );
  assert.equal((await upload('tono.wav', WAV)).status, 201);
  assert.equal((await library()).music.length, 2);
});

test('se rechazan archivos que no son audio y no queda nada en la biblioteca', async () => {
  const { library, upload } = await soundsApp();
  assert.equal((await upload('tema.txt', 'hola')).status, 400);
  const disguised = await upload('tema.mp3', PNG);
  assert.equal(disguised.status, 400);
  assert.match(((await disguised.json()) as { error: string }).error, /audio/);
  assert.equal((await upload('tema.wav', MP3)).status, 400);
  assert.deepEqual((await library()).music, []);
});

test('las etiquetas se validan y el ánimo sale de la lista editable de la biblioteca', async () => {
  const { app, headers, library, upload, tag } = await soundsApp();
  const { id } = (await (await upload('tema.mp3')).json()) as Track;
  assert.equal((await tag(id, { mood: 'Nostálgico' })).status, 400);
  assert.equal((await tag(id, { bpm: -3 })).status, 400);
  assert.equal((await tag(id, { duration: 'largo' })).status, 400);
  assert.equal((await tag(id, { source: 'javascript:alert(1)' })).status, 400);
  assert.equal((await tag('nada', { mood: 'Relajado' })).status, 404);

  const moods = [...(await library()).moods, 'Nostálgico'];
  const saved = await app.request('/api/sonidos/animos', {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ moods: [...moods, ' ', 'Nostálgico'] }),
  });
  assert.equal(saved.status, 200);
  assert.deepEqual((await library()).moods, moods);
  assert.equal((await tag(id, { mood: 'Nostálgico' })).status, 200);
  assert.equal((await library()).music[0].mood, 'Nostálgico');
});

test('borrar un tema lo quita de la biblioteca y borra su audio', async () => {
  const { ctx, app, headers, library, upload } = await soundsApp();
  const track = (await (await upload('tema.mp3')).json()) as Track;
  const deleted = await app.request(`/api/sonidos/musica/${track.id}`, { method: 'DELETE', headers });
  assert.equal(deleted.status, 200);
  assert.deepEqual((await library()).music, []);
  assert.equal((await app.request(track.url, { headers })).status, 404);
  assert.equal((await app.request(`/api/sonidos/musica/${track.id}`, { method: 'DELETE', headers })).status, 404);
  assert.throws(() => readFileSync(join(ctx.config.dataDir, 'media', track.url.slice('/media/'.length))));
});

const json = (headers: Record<string, string>, body: object) => ({
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

test('un efecto se importa con su procedencia, se busca y se escucha', async () => {
  const { app, headers, upload, library } = await soundsApp();
  const query = new URLSearchParams({
    name: 'whoosh.mp3', kind: 'efecto', title: 'Whoosh', description: 'Barrido corto', tags: 'transición, aire',
    author: 'Ana', license: 'CC0', attribution: 'Ana (CC0)', source: 'https://example.com/whoosh', duration: '1.2',
  });
  const response = await app.request(`/api/sonidos/musica?${query}`, { method: 'POST', headers, body: MP3 });
  assert.equal(response.status, 201);
  const effect = (await response.json()) as Track & { kind: string; tags: string[]; license: string; author: string };
  assert.deepEqual([effect.kind, effect.tags, effect.license, effect.author], ['efecto', ['transición', 'aire'], 'CC0', 'Ana']);
  await upload('tema.mp3', Buffer.concat([MP3, Buffer.from('otro')]));
  const lib = await library();
  assert.deepEqual(lib.music.map((track) => track.title), ['tema']);
  assert.deepEqual(((lib as unknown) as { imported: Track[] }).imported.map((track) => track.title), ['Whoosh']);
  const found = async (q: string, tipo = '') => (await (await app.request(`/api/sonidos/buscar?q=${encodeURIComponent(q)}&tipo=${tipo}`, { headers })).json()) as Track[];
  assert.deepEqual((await found('barrido AIRE')).map((track) => track.title), ['Whoosh']);
  assert.deepEqual(await found('whoosh', 'musica'), []);
  assert.equal((await app.request(`/api/sonidos/buscar?tipo=raro`, { headers })).status, 400);
  assert.equal((await app.request(effect.url, { headers })).status, 200);
});

test('el mismo contenido con otro nombre reutiliza el archivo y conserva cada procedencia', async () => {
  const { app, headers, library, upload } = await soundsApp();
  const first = (await (await upload('uno.mp3')).json()) as Track;
  const second = await app.request(`/api/sonidos/musica?name=dos.mp3&source=${encodeURIComponent('https://example.com/dos')}&author=Beto`, { method: 'POST', headers, body: MP3 });
  const again = (await second.json()) as Track;
  assert.equal(again.id, first.id);
  assert.equal(again.url, first.url);
  assert.equal((await library()).music.length, 1);
  const origins = (await (await app.request(`/api/sonidos/musica/${first.id}/procedencia`, { headers })).json()) as { name: string; source: string; author: string }[];
  assert.deepEqual(origins.map((origin) => origin.name), ['uno.mp3', 'dos.mp3']);
  assert.equal(origins[1].source, 'https://example.com/dos');
  assert.equal(origins[1].author, 'Beto');
});

test('los temas anteriores a la huella siguen accesibles y se reconocen como duplicados', async () => {
  const { ctx, app, headers, library, upload } = await soundsApp();
  const first = (await (await upload('viejo.mp3')).json()) as Track;
  (ctx.store as unknown as { setSoundHash(id: string, hash: string): void }).setSoundHash(first.id, '');
  assert.equal((await library()).music.length, 1);
  const again = (await (await upload('nuevo.mp3')).json()) as Track;
  assert.equal(again.id, first.id);
});

test('importar desde una fuente autorizada anota licencia y origen; falla sin dejar nada y se reintenta', async () => {
  let attempts = 0;
  const { app, headers, library } = await soundsApp({
    soundSource: async (url) => {
      attempts += 1;
      if (url.endsWith('/caido.mp3')) throw new Error('sin red');
      return new Response(url.endsWith('/falso.mp3') ? PNG : MP3).body as never;
    },
  });
  const post = (body: object) => app.request('/api/sonidos/importar', json(headers, body));
  assert.equal((await post({ url: 'https://example.com/a.mp3' })).status, 400);
  assert.equal((await post({ url: 'http://cdn.pixabay.com/a.mp3' })).status, 400);
  assert.equal(attempts, 0);
  assert.equal((await post({ url: 'https://cdn.pixabay.com/falso.mp3' })).status, 400);
  assert.equal((await post({ url: 'https://cdn.pixabay.com/caido.mp3' })).status, 409);
  assert.deepEqual((await library()).music, []);
  const url = 'https://cdn.pixabay.com/audio/tema.mp3';
  const ok = await post({ url, kind: 'musica', author: 'Cleo' });
  assert.equal(ok.status, 201);
  const track = (await ok.json()) as Track & { license: string };
  assert.equal(track.license, 'Pixabay Content License');
  assert.equal(track.source, url);
  const retry = (await (await post({ url: `${url}?again=1` })).json()) as Track;
  assert.equal(retry.id, track.id);
  const origins = (await (await app.request(`/api/sonidos/musica/${track.id}/procedencia`, { headers })).json()) as { license: string }[];
  assert.equal(origins.length, 2);
  assert.equal(origins[0].license, 'Pixabay Content License');
});
