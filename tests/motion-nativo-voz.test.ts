import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Item, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, copies, login, MP3, reelProposal, setup } from './support.ts';

const HTML = '<!doctype html><html><head></head><body><div data-composition-id="root"></div><audio src="audio/voz/voz.mp3"></audio></body></html>';
/** La voz que lee el guion: una palabra cada 0,5 s desde el segundo 1. */
const reading = ['Un', 'agente', 'es', 'software', 'que', 'decide'].map((text, index) => ({ text, start: 1 + index * 0.5, end: 1.4 + index * 0.5 }));

/** Un motion narrado con la composición nativa instalada y los puertos de voz que dejan el archivo nivelado. */
function voiceNative() {
  const productor: ExecutorInput[] = [];
  const normalized: string[] = [];
  const transcribed: string[] = [];
  const world = setup(
    async (input) => {
      if (!input.writable) return structuredClone(reelProposal);
      productor.push(input);
      writeFileSync(join(input.writable, 'index.html'), HTML);
      return { copies: copies('Copy'), revision: 'Voz, música y efectos revisados.' };
    },
    {},
    {
      voice: async (source, target) => {
        normalized.push(source);
        writeFileSync(target, 'voz nivelada');
        return 9;
      },
      transcribe: async (path) => {
        transcribed.push(path);
        return reading;
      },
    },
  );
  applyWorkspaceUpdates(world.ctx, WORKSPACE_UPDATES.filter((update) => update.number === 122 || update.number === 144));
  return { ...world, productor, normalized, transcribed };
}

async function preproduced(ctx: ReturnType<typeof setup>['ctx'], app: ReturnType<typeof createApp>, headers: Record<string, string>) {
  const created = await app.request('/api/items', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ profile_id: 'squai', title: 'Qué es un agente', format: 'motion', service: 'One', voiceover: true }),
  });
  const motion = (await created.json()) as ItemView;
  assert.equal(created.status, 201, JSON.stringify(motion));
  lifecycle.requestRun(ctx, 'produce', motion.id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(motion.id)?.status, 'preproduccion');
  return motion;
}

test('motion con voz y composición nativa: aprobar espera la voz, subirla continúa el mismo encargo una sola vez', async () => {
  const { ctx, productor, normalized, transcribed } = voiceNative();
  activate(ctx);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const motion = await preproduced(ctx, app, headers);

  // Sin voz no se encola ninguna producción.
  assert.equal(lifecycle.approve(ctx, motion.id).status, 'esperando-material');
  assert.equal(await ctx.queue.work(), false);
  assert.equal(productor.length, 0);

  const uploaded = await app.request(`/api/items/${motion.id}/voice?name=voz.mp3`, { method: 'POST', headers, body: MP3 });
  assert.equal(uploaded.status, 200);
  assert.equal(((await uploaded.json()) as ItemView).status, 'produciendo');
  while (await ctx.queue.work());

  const item = ctx.store.getItem(motion.id) as Item;
  assert.equal(item.status, 'revision', item.error ?? '');
  // Un solo productor, una sola preparación de la voz.
  assert.equal(productor.length, 1);
  assert.equal(normalized.length, 1);
  assert.equal(transcribed.length, 1);
  // La carpeta lleva la voz y la transcripción con tiempos por palabra; el encargo, la duración real.
  const folder = productor[0].writable as string;
  const [voice] = readdirSync(join(folder, 'audio', 'voz')).filter((name) => name.startsWith('voz.'));
  assert.ok(voice);
  assert.equal(readFileSync(join(folder, 'audio', 'voz', voice), 'utf8'), 'voz nivelada');
  const transcript = JSON.parse(readFileSync(join(folder, 'audio', 'voz', 'transcripcion.json'), 'utf8')) as { duration: number; words: { text: string; start: number }[] };
  assert.equal(transcript.duration, 9);
  assert.deepEqual(transcript.words.map((word) => word.text), reading.map((word) => word.text));
  assert.match(productor[0].prompt, /dura 9 s/);
  assert.match(productor[0].prompt, /agente 1.5-1.9/);
  assert.ok(productor[0].prompt.includes(`audio/voz/${voice}`));
  // El servidor no escribe beats ni mezcla: la entrega es el HTML del productor tal cual.
  assert.equal(readFileSync(join(folder, 'index.html'), 'utf8'), HTML);
  assert.equal(item.assets.length, 1);
});

test('con la voz subida antes de aprobar se reutiliza: aprobar produce sin esperar y no se vuelve a preparar', async () => {
  const { ctx, productor, normalized } = voiceNative();
  activate(ctx);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const motion = await preproduced(ctx, app, headers);

  const uploaded = await app.request(`/api/items/${motion.id}/voice?name=voz.mp3`, { method: 'POST', headers, body: MP3 });
  assert.equal(uploaded.status, 200);
  // Subirla antes de aprobar solo la guarda.
  assert.equal(ctx.store.getItem(motion.id)?.status, 'preproduccion');
  assert.equal(await ctx.queue.work(), false);
  assert.equal(productor.length, 0);

  assert.equal(lifecycle.approve(ctx, motion.id).status, 'produciendo');
  while (await ctx.queue.work());
  assert.equal(ctx.store.getItem(motion.id)?.status, 'revision');
  assert.equal(productor.length, 1);

  // Un ajuste conserva la voz preparada: no se normaliza ni se transcribe otra vez y la carpeta la sigue teniendo.
  lifecycle.edit(ctx, motion.id, { annotations: [{ target: 'general', text: 'Más aire al final' }] });
  lifecycle.requestRun(ctx, 'revise', motion.id);
  while (await ctx.queue.work());
  assert.equal(ctx.store.getItem(motion.id)?.iteration, 2);
  assert.equal(productor.length, 2);
  assert.equal(normalized.length, 1);
  assert.ok(existsSync(join(productor[1].writable as string, 'audio', 'voz', 'transcripcion.json')));
});
