import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { copies, reelProposal, setup } from './support.ts';

const HTML = '<html><body><div id="root" data-composition-id="main" data-width="1080" data-height="1920" data-duration="5"></div></body></html>';
const LINK = 'https://www.instagram.com/reel/ABC123/';

function env() {
  const productor: ExecutorInput[] = [];
  const seen: string[][] = [];
  const e = setup(
    async (input) => {
      if (!input.writable) return reelProposal;
      productor.push(input);
      writeFileSync(join(input.writable, 'index.html'), HTML);
      // El productor puede leer lo que se le dio como referencia mientras trabaja.
      seen.push((input.dirs ?? []).flatMap((dir) => (existsSync(dir) ? [dir] : [])));
      return { copies: copies('Copy'), revision: 'ok' };
    },
    {},
    {
      frames: async (_video, instants, folder) =>
        instants.map((instant, index) => {
          const path = join(folder, `${index + 1}-${instant.element}.jpg`);
          writeFileSync(path, 'jpg');
          return { ...instant, path, faces: [] };
        }),
    },
  );
  applyWorkspaceUpdates(e.ctx, WORKSPACE_UPDATES.filter((update) => update.number === 144));
  return { ...e, productor, seen };
}

async function motion(ctx: ReturnType<typeof setup>['ctx'], message = ''): Promise<Item> {
  const item = lifecycle.create(ctx, { title: 'Idea', format: 'motion', service: 'One', cta: 'Diagnóstico', message });
  await ctx.queue.work();
  lifecycle.approve(ctx, item.id);
  await ctx.queue.work();
  return ctx.store.getItem(item.id) as Item;
}

/** Una pieza ya publicada con su MP4 final y el enlace registrado. */
async function published(e: ReturnType<typeof env>) {
  const piece = await motion(e.ctx);
  assert.equal(piece.status, 'revision', piece.error ?? '');
  const [publication] = e.ctx.store.listPublications(piece.id);
  e.ctx.store.updatePublication(piece.id, publication.profile_id, publication.network, { status: 'publicada', permalink: LINK });
  return piece;
}

test('el encargo que cita el enlace registrado le da al productor el MP4 final y fotogramas, y la pieza queda intacta', async () => {
  const e = env();
  const piece = await published(e);
  const original = join(e.ctx.config.dataDir, 'media', piece.assets[0]);
  const before = readFileSync(original);
  const item = await motion(e.ctx, `Hazlo parecido a ${LINK}.`);
  assert.equal(item.status, 'revision', item.error ?? '');
  const input = e.productor.at(-1) as ExecutorInput;
  assert.match(input.prompt, /MP4 final/);
  const folder = input.dirs?.find((dir) => dir.includes('referencias')) as string;
  assert.ok(folder, 'la carpeta de referencias se da al productor');
  assert.ok(input.prompt.includes(join(folder, '1', 'final.mp4')));
  assert.match(input.prompt, /1-s0\.jpg/);
  // Terminado el turno la copia temporal se borra y la original sigue igual.
  assert.ok(!existsSync(folder));
  assert.ok(existsSync(original));
  assert.deepEqual(readFileSync(original), before);
  assert.equal(statSync(original).size, before.length);
  assert.deepEqual(e.ctx.store.getItem(piece.id)?.assets, piece.assets);
});

test('sin enlace, el identificador de la pieza publicada también sirve', async () => {
  const e = env();
  const piece = await published(e);
  e.ctx.store.updatePublication(piece.id, 'squai', 'instagram', { permalink: null });
  await motion(e.ctx, `Como la pieza ${piece.id}`);
  assert.match((e.productor.at(-1) as ExecutorInput).prompt, /final\.mp4/);
});

test('una referencia que no existe o no está publicada se avisa y no se inventa', async () => {
  const e = env();
  const piece = await motion(e.ctx);
  await motion(e.ctx, `Como ${piece.id} y 00000000-0000-4000-8000-000000000000`);
  const { prompt, dirs } = e.productor.at(-1) as ExecutorInput;
  assert.match(prompt, /no están disponibles/);
  assert.ok(!prompt.includes('final.mp4'));
  assert.ok(!(dirs ?? []).some((dir) => dir.includes('referencias')));
});

test('sin referencias el encargo no cambia', async () => {
  const e = env();
  await motion(e.ctx, 'Algo nuevo');
  const { prompt } = e.productor.at(-1) as ExecutorInput;
  assert.ok(!prompt.includes('referencia') || !prompt.includes('final.mp4'));
  void mkdirSync;
});
