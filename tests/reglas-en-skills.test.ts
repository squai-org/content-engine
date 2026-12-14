import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, login, produceNew, proposal, reelProposal, setup } from './support.ts';

const RULES = WORKSPACE_UPDATES.find((update) => update.number === 117);
const MANIFEST = 'contexto/manifiesto.md';

/** Un contexto de pruebas con la actualización 117 aplicada y la API con sesión. */
async function withRules(answer: (agent: string) => unknown = () => structuredClone(proposal)) {
  const prompts: { agent: string; prompt: string }[] = [];
  const made = setup(async ({ agent, prompt }) => {
    prompts.push({ agent, prompt });
    return answer(agent);
  });
  assert.ok(RULES, 'la actualización 117 está registrada');
  applyWorkspaceUpdates(made.ctx, [RULES]);
  const app = createApp(made.ctx);
  const headers = { cookie: await login(app) };
  return { ...made, app, headers, prompts };
}

test('las reglas de ficha llegan por la skill del manifiesto y editarla cambia el prompt', async () => {
  const { ctx, app, headers, prompts } = await withRules();
  activate(ctx);
  const produce = async () => {
    await app.request('/api/items', {
      method: 'POST',
      headers,
      body: JSON.stringify({ profile_id: 'squai', title: `Pieza ${prompts.length}`, format: 'post', service: 'Grow' }),
    });
    await ctx.queue.work();
    return prompts.findLast((entry) => entry.agent === 'productor')?.prompt ?? '';
  };

  const first = await produce();
  assert.match(first, /<skill nombre="fichas-de-servicio">[\s\S]*vigencia ya venció/);

  const saved = await app.request('/api/files/skills/fichas-de-servicio', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: '# Fichas\n\nUsa solo los precios con vigencia.' }),
  });
  assert.equal(saved.status, 200);
  const second = await produce();
  assert.match(second, /<skill nombre="fichas-de-servicio">\n# Fichas\n\nUsa solo los precios con vigencia\.\n<\/skill>/);
  assert.doesNotMatch(second, /vigencia ya venció/);
});

test('la actualización 117 agrega las skills al manifiesto sin tocar lo demás y se revierte completa', async () => {
  const { ctx } = await withRules();
  const root = ctx.workspace.root;
  const manifest = readFileSync(join(root, MANIFEST), 'utf8');
  assert.match(manifest, /## planner\r?\n\r?\n- todos: voz-y-tono\.md, estrategia\.md/);
  for (const skill of ['fichas-de-servicio', 'palabra-de-cta', 'aprendizajes', 'rendimiento', 'pase-visual']) {
    const text = readFileSync(join(root, `.claude/skills/${skill}/SKILL.md`), 'utf8');
    assert.match(text, new RegExp(`^---\\r?\\nname: ${skill}\\r?\\n`));
  }
  const context = (agent: string, key: string) =>
    ctx.workspace.agentContext(agent, key).skills.map((skill) => skill.name);
  assert.deepEqual(context('planner', 'post'), ['fichas-de-servicio', 'rendimiento']);
  assert.deepEqual(context('productor', 'post').slice(0, 2), ['fichas-de-servicio', 'palabra-de-cta']);
  assert.ok(context('productor', 'reel-grabado').includes('pase-visual'));
  assert.ok(context('productor', 'reel-grabado').includes('aprendizajes'));
  assert.ok(context('revisor', 'post').includes('aprendizajes'));
  assert.ok(context('animador', 'reel').includes('animador-reel'), 'el animador conserva su skill');
  assert.ok(context('animador', 'reel').includes('pase-visual'));

  revertWorkspaceUpdate(ctx, 117);
  assert.doesNotMatch(readFileSync(join(root, MANIFEST), 'utf8'), /fichas-de-servicio|pase-visual/);
  assert.deepEqual(context('planner', 'post'), []);
});

/** Cuántas veces aparece `text` en `prompt`: una regla que llega por su skill no se repite fuera de ella. */
const count = (prompt: string, text: string) => prompt.split(text).length - 1;

test('cada agente recibe por sus skills la palabra de CTA, el aprendizaje, el rendimiento y el pase visual', async () => {
  const { ctx, prompts } = await withRules((agent) =>
    agent === 'planner' ? { items: [], research: '' } : agent === 'productor' ? structuredClone(reelProposal) : { ...proposal, learning: '' },
  );
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 121));
  activate(ctx);
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  await produceNew(ctx, lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' }).id);
  const of = (agent: string, mark = '') => prompts.find((entry) => entry.agent === agent && entry.prompt.includes(mark))?.prompt ?? '';

  const planner = of('planner');
  assert.match(planner, /<skill nombre="rendimiento">/);
  assert.equal(count(planner, 'Repite los ángulos de las mejores'), 1);

  const producer = of('productor');
  assert.match(producer, /<skill nombre="palabra-de-cta">/);
  assert.equal(count(producer, 'se la piden al lector'), 1);

  const look = of('animador', 'Revisión visual del reel animado');
  assert.match(look, /<skill nombre="pase-visual">/);
  assert.match(look, /<skill nombre="aprendizajes">/);
  assert.equal(count(look, '¿Hay elementos encimados que no deberían estarlo?'), 1);
  assert.equal(count(look, 'Resúmelo en una frase, sin cifras.'), 1);
});
