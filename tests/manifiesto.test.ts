import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { claudeArgs } from '../src/server/claude.ts';
import { InputError } from '../src/server/domain.ts';
import { valueBlock } from '../src/server/valores.ts';
import type { Kind } from '../src/server/workspace.ts';
import { activate, login, produceNew, proposal, reelProposal, setup, offeredSkill } from './support.ts';

const BASES = [
  'aprendizajes.md',
  'estrategia.md',
  'icp.md',
  'research.md',
  'sistema-de-diseno.md',
  'sistema-de-video.md',
  'voz-y-tono.md',
];
const marker = (base: string) => `Contenido de ${base}.`;

/** App con cada base (y un aprendizaje aprobado) marcada con su nombre y un executor falso que guarda lo que recibe. */
async function harness() {
  const inputs: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    inputs.push(input);
    if (input.agent === 'planner') return { items: [], research: '' };
    const reel = input.prompt.includes('"formato": "motion"');
    const answer = reel
      ? structuredClone(reelProposal)
      : structuredClone(proposal);
    return input.agent === 'revisor' ? { ...answer, learning: '' } : answer;
  });
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const put = (kind: Kind, name: string, content: string) => ctx.workspace.files(null).write(kind, name, content, 'chat');
  // Cada base queda solo con su marca; el sistema de video conserva su bloque de valores, sin el que el reel no se produce.
  const blockOf = (base: string) => {
    const block = valueBlock(ctx.workspace.profile('squai').read('bases', base) ?? '');
    return block === null ? '' : `---\n${block}\n---\n\n`;
  };
  for (const base of BASES) ctx.workspace.profile('squai').write('bases', base, `${blockOf(base)}# ${base}\n\n${marker(base)}\n`, 'archivos');
  // aprendizajes.md no se lee del archivo: en su lugar van los aprendizajes aprobados.
  ctx.workspace.profile('squai').write('bases', 'aprendizajes.md', '# Aprendizajes\n\n- Regla vieja sin aprobar.\n', 'archivos');
  ctx.store.addLearning({ profile_id: 'squai', text: marker('aprendizajes.md'), scope: { kind: 'global', value: '' }, status: 'aprobado', item_id: null });
  const produce = async (format: string) => {
    activate(ctx);
    const created = await app.request('/api/items', {
      method: 'POST',
      headers,
      body: JSON.stringify({ profile_id: 'squai', title: `Pieza ${format}`, format, service: 'Grow' }),
    });
    const { id } = (await created.json()) as { id: string };
    await produceNew(ctx, id);
    return id;
  };
  return { ctx, app, headers, inputs, put, produce };
}

const received = (prompt: string) => BASES.filter((base) => prompt.includes(marker(base)));

test('el productor de un carrusel recibe las bases del manifiesto para productor y carrusel, y no las demás', async () => {
  const { inputs, produce } = await harness();
  await produce('carrusel');
  const [input] = inputs;
  assert.equal(input.agent, 'productor');
  assert.deepEqual(received(input.prompt), [
    'aprendizajes.md',
    'estrategia.md',
    'icp.md',
    'research.md',
    'sistema-de-diseno.md',
    'voz-y-tono.md',
  ]);
});

test('el revisor y el planner reciben las bases de su manifiesto; el research semanal solo llega al planner', async () => {
  const { app, headers, ctx, inputs, produce } = await harness();
  const id = await produce('carrusel');
  await app.request(`/api/items/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'ajustes', annotations: [{ target: 'copy', text: 'Más corto.' }] }),
  });
  await ctx.queue.work();
  await app.request('/api/hooks/parrilla-semanal/fire', { method: 'POST', headers });
  await ctx.queue.work();

  const [productor, revisor, planner] = ['productor', 'revisor', 'planner'].map((agent) => inputs.find((input) => input.agent === agent) as ExecutorInput);
  const carrusel = ['aprendizajes.md', 'estrategia.md', 'icp.md', 'research.md', 'sistema-de-diseno.md', 'voz-y-tono.md'];
  assert.deepEqual(received(productor.prompt), carrusel);
  assert.deepEqual(received(revisor.prompt), carrusel);
  assert.deepEqual(received(planner.prompt), BASES);
  for (const input of [productor, revisor]) {
    assert.match(input.prompt, /<skill nombre="carrusel-squai">/);
    assert.doesNotMatch(input.prompt, /<skill nombre="video-reel">/);
  }
});

test('editar el manifiesto cambia el prompt sin deploy', async () => {
  const { app, headers, inputs, put, produce } = await harness();
  const manifest = await (await app.request('/api/files/manifiesto/manifiesto.md', { headers })).json();
  assert.match((manifest as { content: string }).content, /## productor/);

  put('manifiesto', 'manifiesto.md', '# Manifiesto\n\n## productor\n\n- todos: icp.md\n- carrusel: research.md, carrusel-squai\n');
  await produce('carrusel');
  await produce('post');
  const [carrusel, post] = inputs;
  assert.deepEqual(received(carrusel.prompt), ['icp.md', 'research.md']);
  assert.match(offeredSkill(carrusel, 'carrusel-squai') ?? '', /# Copy del carrusel Squai/);
  assert.doesNotMatch(carrusel.prompt, /<skill nombre="diseno-pieza">/);
  assert.deepEqual(received(post.prompt), ['icp.md']);
  // Las bases van al principio del prompt, antes de la pieza.
  assert.ok(carrusel.prompt.indexOf(marker('icp.md')) < carrusel.prompt.indexOf('Pieza:'));
});

const READ_ALL = /lee todo `?bases\/?`?/i;

test('ningún prompt ni definición de agente dice "lee todo bases/"', async () => {
  const { app, headers, ctx, inputs, produce } = await harness();
  const id = await produce('carrusel');
  await app.request(`/api/items/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'ajustes', annotations: [{ target: 'copy', text: 'Más corto.' }] }),
  });
  await ctx.queue.work();
  await app.request('/api/hooks/parrilla-semanal/fire', { method: 'POST', headers });
  await ctx.queue.work();
  assert.deepEqual([...new Set(inputs.map((input) => input.agent))], ['productor', 'revisor', 'planner']);
  for (const input of inputs) assert.doesNotMatch(input.prompt, READ_ALL, input.agent);
  for (const agent of ctx.workspace.profile('squai').list('agents')) {
    assert.doesNotMatch(ctx.workspace.profile('squai').read('agents', agent) ?? '', READ_ALL, agent);
  }
});

test('las reglas de formato y de edición no se repiten en el prompt y la verificación en código sigue rechazando', async () => {
  const { ctx, inputs, produce } = await harness();
  const id = await produce('post');
  const [first, second] = inputs;
  for (const rule of ['Reglas del formato', 'Cada lámina lleva kicker, title, body, note y source', 'Si el formato no es reel, deja script vacío']) {
    assert.ok(!first.prompt.includes(rule), rule);
  }
  // El post de dos láminas incumple: se reintenta con la lista y, si insiste, la ejecución falla.
  assert.match(second.prompt, /Un post necesita exactamente una lámina/);
  assert.match(ctx.store.latestJob(id)?.error ?? '', /La propuesta incumple reglas/);
});

test('las herramientas que recibe el adaptador son las del frontmatter de cada agente', async () => {
  const { app, headers, ctx, inputs, put, produce } = await harness();
  await app.request('/api/hooks/parrilla-semanal/fire', { method: 'POST', headers });
  await ctx.queue.work();
  await produce('carrusel');
  const tools = (agent: string) => inputs.find((input) => input.agent === agent)?.tools;
  assert.deepEqual(tools('planner'), ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Skill']);
  assert.deepEqual(tools('productor'), ['Read', 'Glob', 'Grep', 'Skill', 'WebSearch', 'WebFetch']);

  const productor = ctx.workspace.profile('squai').read('agents', 'productor.md') ?? '';
  await put('agents', 'productor.md', productor.replace(/^tools:.*$/m, 'tools: Read, Skill'));
  inputs.length = 0;
  await produce('carrusel');
  assert.deepEqual(tools('productor'), ['Read', 'Skill']);
  assert.deepEqual(claudeArgs({ agent: 'productor', prompt: 'p', schema: {}, tools: ['Read', 'Skill'] }, 3).slice(-3), [
    '--allowedTools',
    'Read(./**)',
    'Skill',
  ]);
  const settings = inputs.find((input) => input.agent === 'productor');
  assert.equal(settings?.model, 'claude-sonnet-5-5');
  assert.equal(settings?.maxTurns, 30);
  assert.equal(settings?.effort, 'high');
});

test('guardar un agente con herramientas que escriben o ejecutan se rechaza', async () => {
  const { ctx } = await harness();
  const files = ctx.workspace.files(null);
  const productor = files.read('agents', 'productor.md') ?? '';
  const save = (content: string) => () => files.write('agents', 'productor.md', content, 'chat');
  assert.throws(save(productor.replace(/^tools:.*$/m, 'tools: Read, Bash, Write')), /Herramientas no permitidas: Bash, Write/);
  // Los agentes son de todos los perfiles: una memoria propia los mezclaría.
  assert.throws(save(productor.replace(/^tools:/m, 'memory: project\ntools:')), /memoria/);
  assert.throws(save(productor.replace(/^model:.*$/m, 'model: --dangerously-skip-permissions')), InputError);
  assert.throws(save(productor.replace(/^maxTurns:.*$/m, 'maxTurns: muchos')), InputError);
  assert.equal(files.read('agents', 'productor.md'), productor);
});
