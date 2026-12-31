import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { InputError } from '../src/server/domain.ts';
import * as sounds from '../src/server/sounds.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { login, setup } from './support.ts';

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

test('Archivos rechaza niveles imposibles de la mezcla', () => {
  const { ctx } = setup(async () => ({}));
  const profile = ctx.workspace.profile('squai');
  const file = 'sistema-de-video.md';
  const settings = profile.read('bases', file)!;
  for (const [key, value] of [['pico-db', '1'], ['voz-hz', '0']]) {
    const line = new RegExp(`mezcla\\.${key}: .*`);
    assert.throws(() => profile.write('bases', file, settings.replace(line, `mezcla.${key}: ${value}`), 'archivos'), new RegExp(key));
  }
});

async function soundsApp(ports: Parameters<typeof setup>[2] = {}) {
  const made = setup(async () => ({}), {}, ports);
  if (SOUNDS) applyWorkspaceUpdates(made.ctx, [SOUNDS]);
  const app = createApp(made.ctx);
  const headers = { cookie: await login(app) };
  const library = () => sounds.library(made.ctx);
  const upload = (name: string, body: Buffer = MP3, input: object = {}) => sounds.importSound(made.ctx, { name, ...input }, new Response(new Uint8Array(body)).body as ReadableStream | null);
  const tag = (id: string, patch: object) => sounds.tagMusic(made.ctx, id, patch as Record<string, unknown>);
  return { ...made, app, headers, library, upload, tag };
}

test('la actualización 122 deja los 6 efectos sintetizados en la biblioteca', async () => {
  assert.ok(SOUNDS, 'falta la actualización 122');
  const { app, headers, library } = await soundsApp();
  const { effects, music } = library();
  assert.deepEqual(effects.map((effect) => effect.name), ['ding', 'pop', 'sparkle', 'step', 'tap', 'whoosh']);
  assert.deepEqual(music, []);
  const pop = await app.request(effects[1].url, { headers });
  assert.equal(pop.status, 200);
  assert.equal(pop.headers.get('content-type'), 'audio/wav');
  assert.equal(Buffer.from(await pop.arrayBuffer()).subarray(8, 12).toString(), 'WAVE');
});

test('guardar un tema lo agrega a la biblioteca con su audio y luego se etiqueta', async () => {
  const { app, headers, library, upload, tag } = await soundsApp();
  const track = await upload('Autumn Trail.mp3');
  assert.equal(track.title, 'Autumn Trail');
  assert.deepEqual([track.mood, track.bpm, track.duration, track.source], ['', null, null, '']);
  const audio = await app.request(track.url, { headers });
  assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), MP3);

  const source = 'https://pixabay.com/music/beats-autumn-trail-loop-100-bpm-10020/';
  tag(track.id, { title: 'Autumn Trail (Loop)', mood: 'Relajado', bpm: 100, duration: 77, source });
  const [saved] = library().music;
  assert.deepEqual(
    { title: saved.title, mood: saved.mood, bpm: saved.bpm, duration: saved.duration, source: saved.source },
    { title: 'Autumn Trail (Loop)', mood: 'Relajado', bpm: 100, duration: 77, source },
  );
  await upload('tono.wav', WAV);
  assert.equal(library().music.length, 2);
});

test('se rechazan archivos que no son audio y no queda nada en la biblioteca', async () => {
  const { library, upload } = await soundsApp();
  await assert.rejects(upload('tema.txt', Buffer.from('hola')), InputError);
  await assert.rejects(upload('tema.mp3', PNG), /audio/);
  await assert.rejects(upload('tema.wav', MP3), InputError);
  assert.deepEqual(library().music, []);
});

test('los datos de un sonido se validan y el ánimo es texto libre', async () => {
  const { library, upload, tag } = await soundsApp();
  const { id } = await upload('tema.mp3');
  for (const patch of [{ bpm: -3 }, { duration: 'largo' }, { source: 'javascript:alert(1)' }]) assert.throws(() => tag(id, patch), InputError, JSON.stringify(patch));
  assert.throws(() => tag('nada', { mood: 'Relajado' }), /No existe/);
  tag(id, { mood: 'Nostálgico' });
  assert.equal(library().music[0].mood, 'Nostálgico');
});

test('borrar un tema lo quita de la biblioteca y borra su audio', async () => {
  const { ctx, app, headers, library, upload } = await soundsApp();
  const track = await upload('tema.mp3');
  sounds.removeMusic(ctx, track.id);
  assert.deepEqual(library().music, []);
  assert.equal((await app.request(track.url, { headers })).status, 404);
  assert.throws(() => sounds.removeMusic(ctx, track.id), /No existe/);
  assert.throws(() => readFileSync(join(ctx.config.dataDir, 'media', track.url.slice('/media/'.length))));
});

test('un efecto se importa con su procedencia y se escucha', async () => {
  const { app, headers, upload, library } = await soundsApp();
  const effect = await upload('whoosh.mp3', MP3, {
    kind: 'efecto', title: 'Whoosh', description: 'Barrido corto', tags: 'transición, aire',
    author: 'Ana', license: 'CC0', attribution: 'Ana (CC0)', source: 'https://example.com/whoosh', duration: '1.2',
  });
  assert.deepEqual([effect.kind, effect.tags, effect.license, effect.author], ['efecto', ['transición', 'aire'], 'CC0', 'Ana']);
  await upload('tema.mp3', Buffer.concat([MP3, Buffer.from('otro')]));
  assert.deepEqual(library().music.map((track) => track.title), ['tema']);
  assert.deepEqual(library().imported.map((track) => track.title), ['Whoosh']);
  assert.equal((await app.request(effect.url, { headers })).status, 200);
});

test('el mismo contenido con otro nombre reutiliza el archivo y conserva cada procedencia', async () => {
  const { ctx, library, upload } = await soundsApp();
  const first = await upload('uno.mp3');
  const again = await upload('dos.mp3', MP3, { source: 'https://example.com/dos', author: 'Beto' });
  assert.equal(again.id, first.id);
  assert.equal(again.url, first.url);
  assert.equal(library().music.length, 1);
  assert.deepEqual(sounds.facts(ctx, again).filter(([name]) => name === 'También llegó como').map(([, value]) => value), ['uno.mp3', 'dos.mp3 · Beto · https://example.com/dos']);
});

test('los temas anteriores a la huella siguen accesibles y se reconocen como duplicados', async () => {
  const { ctx, library, upload } = await soundsApp();
  const first = await upload('viejo.mp3');
  ctx.store.setSoundHash(first.id, '');
  assert.equal(library().music.length, 1);
  assert.equal((await upload('nuevo.mp3')).id, first.id);
});

test('importar desde una fuente autorizada anota licencia y origen; falla sin dejar nada y se reintenta', async () => {
  let attempts = 0;
  const { ctx, library } = await soundsApp({
    soundSource: async (url) => {
      attempts += 1;
      if (url.endsWith('/caido.mp3')) throw new Error('sin red');
      return new Response(url.endsWith('/falso.mp3') ? PNG : MP3).body as never;
    },
  });
  const bring = (url: string, input: object = {}) => sounds.importFromSource(ctx, url, input);
  await assert.rejects(bring('https://example.com/a.mp3'), /fuente autorizada/);
  await assert.rejects(bring('http://cdn.pixabay.com/a.mp3'), /fuente autorizada/);
  assert.equal(attempts, 0);
  await assert.rejects(bring('https://cdn.pixabay.com/falso.mp3'), InputError);
  await assert.rejects(bring('https://cdn.pixabay.com/caido.mp3'), InputError);
  assert.deepEqual(library().music, []);
  const url = 'https://cdn.pixabay.com/audio/tema.mp3';
  const track = await bring(url, { kind: 'musica', author: 'Cleo' });
  assert.equal(track.license, 'Pixabay Content License');
  assert.equal(track.source, url);
  assert.equal((await bring(`${url}?again=1`)).id, track.id);
  assert.deepEqual(ctx.store.soundImports(track.id).map(({ license }) => license), ['Pixabay Content License', 'Pixabay Content License']);
});
