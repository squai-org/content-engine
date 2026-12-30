// Lo que tapa la red: el reel tiene sus márgenes, el productor los recibe en números y mira el MP4 con ellos encima.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { type Item, safeZone, screenZone, SISTEMA_DE_VIDEO, type VideoZone } from '../src/server/domain.ts';
import { watch } from '../src/server/final-file-look.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { assetText } from '../src/server/workspace-updates/assets.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { produceNew, setup } from './support.ts';

const isMarginLook = ({ prompt }: ExecutorInput) => prompt.includes('Mira los márgenes del MP4');

/** Un motion producido, con lo que respondió cada mirada a los márgenes, en orden. */
async function motion(...looks: object[]) {
  const composing: string[] = [];
  const looking: string[] = [];
  const seen: { at: number[]; zone: VideoZone }[] = [];
  const env = setup(async (input) => {
    if (isMarginLook(input)) {
      looking.push(input.prompt);
      return looks.shift() ?? { aprobado: true, revision: 'Todo cabe.' };
    }
    if (input.writable) composing.push(input.prompt);
    return {};
  }, {}, {
    composes: true,
    frames: async (_video, instants, folder, zone) => {
      seen.push({ at: instants.map(({ at }) => at), zone });
      return instants.map((instant, index) => ({ ...instant, path: join(folder, `${index}.jpg`), faces: [] }));
    },
  });
  const item = await produceNew(env.ctx, lifecycle.create(env.ctx, { title: 'Un motion', format: 'motion' }).id);
  assert.equal(item.status, 'revision', item.error ?? '');
  const notices = env.ctx.store.listEvents(item.id).filter(({ kind }) => kind === 'aviso').map(({ detail }) => detail);
  return { ...env, item, composing, looking, seen, notices };
}

test('el reel deja libre lo que tapa Instagram, y la story conserva lo suyo', () => {
  const { ctx } = setup(async () => null);
  const values = ctx.workspace.profile('squai').values(SISTEMA_DE_VIDEO);
  assert.deepEqual([safeZone(values, 'reel').top, safeZone(values, 'reel').bottom], [270, 1248]);
  assert.deepEqual([safeZone(values, 'story').top, safeZone(values, 'story').bottom], [250, 1580]);
});

test('el productor recibe los márgenes en números y mira el MP4 con ellos encima', async () => {
  const { ctx, composing, looking, seen, notices } = await motion();
  assert.match(composing[0], /entre y 270 y 1248/);
  assert.match(composing[0], /Desde y 1100 tampoco pasa de x 900/);
  assert.deepEqual([composing.length, looking.length, notices], [1, 1, []]);
  assert.match(looking[0], /sombreado en rojo/);
  assert.equal(seen[0].at.length, 7);
  assert.ok(seen[0].at.every((at) => at > 0 && at < 20));
  assert.deepEqual(seen[0].zone, screenZone(ctx.workspace.profile('squai').values(SISTEMA_DE_VIDEO), 'reel'));
});

test('si algo queda tapado, el productor tiene otro turno y se vuelve a mirar', async () => {
  const { composing, looking, notices } = await motion({ aprobado: false, revision: '14 s: el personaje queda cortado a la derecha.' });
  assert.deepEqual([composing.length, looking.length, notices], [2, 2, []]);
  assert.match(composing[1], /el personaje queda cortado a la derecha/);
  assert.doesNotMatch(composing[1], /El render anterior de esta carpeta falló/);
});

test('si sigue tapado, el video se entrega y el hilo lo avisa', async () => {
  const outside = { aprobado: false, revision: '8 s: las uvas quedan bajo el texto.' };
  const { composing, item, notices } = await motion(outside, outside);
  assert.equal(composing.length, 2);
  assert.equal(item.iteration, 1);
  assert.deepEqual(notices, ['Algo sigue donde la red lo tapa: 8 s: las uvas quedan bajo el texto.']);
});

test('si no se pueden mirar los márgenes, el video sale igual', async () => {
  const { ctx } = setup(async () => ({}), {}, { composes: true, frames: async () => { throw new Error('sin navegador'); } });
  const item = await produceNew(ctx, lifecycle.create(ctx, { title: 'Un motion', format: 'motion' }).id);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.ok(ctx.store.listJobEvents(ctx.store.latestJob(item.id)?.id ?? '').some(({ name }) => name === 'Sin revisión de márgenes'));
});

test('el agente mira el video que compuso la app, no solo uno subido', async () => {
  const { ctx, item } = await motion();
  assert.equal(item.final_file, null);
  const seen: number[] = [];
  ctx.media.still = async (_video, at, target) => { seen.push(at); writeFileSync(target, 'jpg'); };
  const shown = await watch(ctx, ctx.store.getItem(item.id) as Item, [3, 14], false);
  assert.deepEqual([seen, 'content' in shown && shown.content.map(({ type }) => type)], [[3, 14], ['text', 'image', 'text', 'image']]);
});

test('la actualización 286 separa los márgenes del reel una vez y respeta lo que cambió la persona', () => {
  const { ctx } = setup(async () => null);
  const files = ctx.workspace.profile('squai');
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 286);
  files.write('bases', 'DESIGN.md', assetText('147-design-squai.md'), 'archivos');
  applyWorkspaceUpdates(ctx, update);
  const video = files.read('bases', 'sistema-de-video.md') as string;
  assert.equal(video.split('zona_segura.reel_abajo: 672').length, 2);
  assert.match(video, /^zona_segura\.abajo: 340$/m);
  const design = files.read('bases', 'DESIGN.md') as string;
  assert.match(design, /270px arriba, 672px abajo y 65px a cada lado/);
  assert.match(design, /abajo: 672/);
  assert.doesNotMatch(design, /1420/);

  const own = setup(async () => null).ctx;
  const mine = own.workspace.profile('squai');
  mine.write('bases', 'DESIGN.md', '# Marca\n\nDeja libres 400px abajo.\n', 'archivos');
  mine.write('bases', 'sistema-de-video.md', video.replace('reel_abajo: 672', 'reel_abajo: 500'), 'archivos');
  applyWorkspaceUpdates(own, update);
  assert.equal(mine.read('bases', 'DESIGN.md'), '# Marca\n\nDeja libres 400px abajo.\n');
  assert.equal(safeZone(mine.values(SISTEMA_DE_VIDEO), 'reel').bottom, 1420);
});
