// Alguien que no sabe cómo se hizo mira la pieza terminada y le dice al productor qué vería de nuevo. Viene apagada, no
// bloquea y no puntúa.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Context } from '../src/server/context.ts';
import type { ItemSeed } from '../src/server/db.ts';
import type { Item } from '../src/server/domain.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { detail } from '../src/server/work.ts';
import { produceNew, proposal, setup } from './support.ts';

const CRITIC = '.claude/agents/critico.md';

/** Una app con el crítico encendido o como viene, que responde `answer`; guarda qué recibió cada quien. */
function world(enabled: boolean, answer: () => object = () => ({ observaciones: ['Lámina 2: el título se pierde sobre el fondo.'] }), post = false) {
  const critics: ExecutorInput[] = [];
  const composing: ExecutorInput[] = [];
  const env = setup(async (input) => {
    if (input.agent === 'critico') {
      critics.push(input);
      return answer();
    }
    if (input.writable) composing.push(input);
    return input.writable ? {} : post ? { ...proposal, slides: proposal.slides.slice(0, 1) } : structuredClone(proposal);
  }, {}, { composes: true });
  const file = INITIAL_FILES[CRITIC];
  writeFileSync(join(env.ctx.workspace.root, CRITIC), enabled ? file.replace('enabled: false', 'enabled: true') : file);
  env.ctx.media.glance = async (_video, folder) => {
    writeFileSync(join(folder, 'cuadro-1.jpg'), 'cuadro');
    return [join(folder, 'cuadro-1.jpg')];
  };
  return { ...env, critics, composing };
}

async function produced(ctx: Context, input: ItemSeed = { title: 'Una idea', format: 'carrusel' }): Promise<Item> {
  return produceNew(ctx, lifecycle.create(ctx, input).id);
}

test('viene apagada: nadie más mira la pieza', async () => {
  const { ctx, critics, composing } = world(false);
  assert.equal((await produced(ctx)).status, 'revision');
  assert.deepEqual([critics.length, composing.length], [0, 1]);
});

test('encendida, ve el resultado, el encargo y la marca, sin herramientas ni la conversación, y sus observaciones llegan una vez al productor', async () => {
  const { ctx, critics, composing } = world(true);
  const item = await produced(ctx);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(critics.length, 1);
  const [critic] = critics;
  assert.deepEqual([critic.noTools, critic.session, critic.writable, critic.media?.length], [true, undefined, undefined, 4]);
  assert.match(critic.prompt, /Una idea/);
  assert.match(critic.prompt, /<base nombre="voz-y-tono\.md">/);
  assert.deepEqual(Object.keys((critic.schema as { properties: object }).properties), ['observaciones'], 'ni nota ni veredicto');
  assert.equal(composing.length, 2);
  assert.match(composing[1].prompt, /Lámina 2: el título se pierde/);
  assert.doesNotMatch(composing[1].prompt, /Decide tú/);
  assert.match(composing[1].prompt, /anotó/);
  assert.doesNotMatch(composing[1].prompt, /falló/);
  assert.equal(item.iteration, 1);
});

test('se ve en el trabajo de la pieza como alguien más, con lo que anotó', async () => {
  const { ctx } = world(true);
  const item = await produced(ctx);
  const [critic, ...others] = detail(ctx, item.profile_id, `pieza-${item.id}`).helpers;
  assert.equal(others.length, 0);
  assert.deepEqual([critic.title, critic.status, critic.found], ['Crítico', 'hecho', '- Lámina 2: el título se pierde sobre el fondo.']);
  assert.match(critic.brief, /sin saber cómo se hizo/);
});

test('sin observaciones, o si falla, la pieza sigue su camino', async () => {
  const quiet = world(true, () => ({ observaciones: [] }));
  assert.equal((await produced(quiet.ctx)).status, 'revision');
  assert.equal(quiet.composing.length, 1);
  const broken = world(true, () => { throw new Error('sin respuesta'); });
  const item = await produced(broken.ctx);
  assert.equal(item.status, 'revision');
  assert.equal(broken.composing.length, 1);
  assert.ok(broken.ctx.store.listJobEvents(broken.ctx.store.latestJob(item.id)?.id ?? '').some(({ name }) => name === 'Sin mirada nueva'));
});

test('de un video ve sus fotogramas', async () => {
  const { ctx, critics, composing } = world(true);
  const item = await produced(ctx, { title: 'Un motion', format: 'motion' });
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(critics.length, 1);
  assert.equal(critics[0].media?.[0].data, Buffer.from('cuadro').toString('base64'));
  assert.match(composing[1].prompt, /el título se pierde/);
});

test('la actualización conserva la marca y el crítico recibe los criterios del perfil en el siguiente encargo', async () => {
  const { ctx, critics } = world(true, () => ({ observaciones: [] }), true);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana');
  const general = ctx.workspace.files(null);
  const files = ctx.workspace.profile('squai');
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 247);
  general.write('skills', 'rendimiento', '# Rendimiento propio', 'archivos');
  const tokens = files.read('templates', 'tokens.css')!;
  const before = general.read('manifiesto', 'manifiesto.md');
  applyWorkspaceUpdates(ctx, update);
  applyWorkspaceUpdates(ctx, update);
  assert.equal(general.read('skills', 'rendimiento'), '# Rendimiento propio');
  assert.equal(files.read('skills', 'rendimiento'), '# Rendimiento propio');
  files.write('skills', 'rendimiento', '# Medir solo las visitas', 'archivos');
  assert.equal(general.read('skills', 'rendimiento'), '# Rendimiento propio');
  assert.doesNotMatch(ctx.workspace.profile('ana').read('skills', 'rendimiento')!, /solo las visitas/);
  assert.ok(files.read('templates', 'tokens.css')!.startsWith(tokens));
  assert.match(files.read('templates', 'tokens.css')!, /story-foto/);
  assert.ok(files.agentContext('planner').skills.some(({ name }) => name === 'investigacion-semanal'));
  assert.ok(files.agentContext('planner').skills.some(({ name }) => name === 'criterios-de-pieza'));
  await produced(ctx, { title: 'Primero', format: 'post' });
  files.write('skills', 'revision-visual', '# Revisión\n\nComprueba la firma violeta', 'archivos');
  await produced(ctx, { title: 'Segundo', format: 'post' });
  assert.doesNotMatch(critics[0].prompt, /firma violeta/);
  assert.match(critics[1].prompt, /firma violeta/);
  assert.doesNotMatch(ctx.workspace.profile('ana').read('skills', 'revision-visual')!, /firma violeta/);
  revertWorkspaceUpdate(ctx, 247);
  assert.equal(general.read('manifiesto', 'manifiesto.md'), before);
  assert.equal(files.read('templates', 'tokens.css'), tokens);
});
