import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { claudeArgs } from '../src/server/claude.ts';
import { valueBlock } from '../src/server/valores.ts';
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
  const put = (kind: string, name: string, content: string) =>
    app.request(`/api/files/${kind}/${name}`, { method: 'PUT', headers, body: JSON.stringify({ content }) });
  // Cada base queda solo con su marca; el sistema de video conserva su bloque de valores, sin el que el reel no se produce.
  const blockOf = (base: string) => {
    const block = valueBlock(ctx.workspace.profile('squai').read('bases', base) ?? '');
    return block === null ? '' : `---\n${block}\n---\n\n`;
  };
  // Directo al workspace: la API no deja escribir los documentos de la marca, que solo cambian desde el chat.
  for (const base of BASES) ctx.workspace.profile('squai').write('bases', base, `${blockOf(base)}# ${base}\n\n${marker(base)}\n`, 'archivos');
  // aprendizajes.md no se lee del archivo: en su lugar van los aprendizajes aprobados.
  await put('bases', 'aprendizajes.md', '# Aprendizajes\n\n- Regla vieja sin aprobar.\n');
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

test('editar el manifiesto desde Archivos cambia el prompt sin deploy', async () => {
  const { app, headers, inputs, put, produce } = await harness();
  const manifest = await (await app.request('/api/files/manifiesto/manifiesto.md', { headers })).json();
  assert.match((manifest as { content: string }).content, /## productor/);

  const saved = await put('manifiesto', 'manifiesto.md', '# Manifiesto\n\n## productor\n\n- todos: icp.md\n- carrusel: research.md, carrusel-squai\n');
  assert.equal(saved.status, 200);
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
  const { app, headers, ctx } = await harness();
  const productor = ctx.workspace.profile('squai').read('agents', 'productor.md') ?? '';
  const save = (content: string) =>
    app.request('/api/files/agents/productor.md', { method: 'PUT', headers, body: JSON.stringify({ content }) });
  const unsafe = await save(productor.replace(/^tools:.*$/m, 'tools: Read, Bash, Write'));
  assert.equal(unsafe.status, 400);
  assert.match(((await unsafe.json()) as { error: string }).error, /Herramientas no permitidas: Bash, Write/);
  // Los agentes son de todos los perfiles: una memoria propia los mezclaría.
  const remembering = await save(productor.replace(/^tools:/m, 'memory: project\ntools:'));
  assert.equal(remembering.status, 400);
  assert.match(((await remembering.json()) as { error: string }).error, /memoria/);
  const flag = await save(productor.replace(/^model:.*$/m, 'model: --dangerously-skip-permissions'));
  assert.equal(flag.status, 400);
  const turns = await save(productor.replace(/^maxTurns:.*$/m, 'maxTurns: muchos'));
  assert.equal(turns.status, 400);
  const response = await app.request('/api/files/agents/productor.md', { headers });
  assert.equal(((await response.json()) as { content: string }).content, productor);
});

test('el manifiesto no se borra por la API y los informes son de solo lectura; el research sí se edita', async () => {
  const { app, headers, ctx } = await harness();
  const removed = await app.request('/api/files/manifiesto/manifiesto.md', { method: 'DELETE', headers });
  assert.equal(removed.status, 400);
  assert.ok(ctx.workspace.profile('squai').read('manifiesto', 'manifiesto.md'));

  ctx.workspace.profile('squai').write('informes', '2026-11-30.md', '# Informe semanal\n', 'informe');
  const body = JSON.stringify({ content: 'cambiado' });
  for (const [method, path] of [
    ['PUT', '/api/files/informes/2026-11-30.md?profile=squai'],
    ['DELETE', '/api/files/informes/2026-11-30.md?profile=squai'],
    ['POST', '/api/files/informes/2026-11-30.md/versions/1/restore?profile=squai'],
  ]) {
    const response = await app.request(path, { method, headers, body: method === 'PUT' ? body : undefined });
    assert.equal(response.status, 400, `${method} ${path}`);
  }
  const report = await app.request('/api/files/informes/2026-11-30.md?profile=squai', { headers });
  assert.equal(((await report.json()) as { content: string }).content, '# Informe semanal\n');

  const research = await app.request('/api/files/research/2026-11-23.md?profile=squai', { method: 'PUT', headers, body });
  assert.equal(research.status, 200);
});
