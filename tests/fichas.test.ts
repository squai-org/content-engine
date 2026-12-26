import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, login, proposal, setup, withOpenSkills } from './support.ts';

const SECTIONS = [
  '## Qué es',
  '## Para quién',
  '## Qué incluye',
  '## Formato y duración',
  '## Precio',
  '## Datos con vigencia',
  '## Lo que nunca se afirma',
];

test('las fichas de servicio del workspace se editan desde Archivos', async () => {
  const { ctx } = setup(async () => proposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };

  const names = (await (await app.request('/api/files/servicios?profile=squai', { headers })).json()) as string[];
  assert.deepEqual(names, ['grow.md', 'learn.md', 'one.md']);
  for (const name of names) {
    const { content } = (await (await app.request(`/api/files/servicios/${name}?profile=squai`, { headers })).json()) as {
      content: string;
    };
    for (const section of SECTIONS) assert.ok(content.includes(section), `${name} sin ${section}`);
  }
  const one = ((await (await app.request('/api/files/servicios/one.md?profile=squai', { headers })).json()) as { content: string })
    .content;
  assert.match(one, /vigente hasta 2026-12-31/);
  assert.doesNotMatch(one, /https?:\/\//);

  const saved = await app.request('/api/files/servicios/one.md?profile=squai', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: '# One editada' }),
  });
  assert.equal(saved.status, 200);
  const edited = (await (await app.request('/api/files/servicios/one.md?profile=squai', { headers })).json()) as { content: string };
  assert.equal(edited.content, '# One editada');
  const bases = (await (await app.request('/api/files/bases?profile=squai', { headers })).json()) as string[];
  assert.ok(!bases.some((name) => name.includes('servicios')));
});

const ONE = 'Ficha de servicio de One.';
const GROW = 'Ficha de servicio de Grow.';
const LEARN = 'Ficha de servicio de Learn.';
const TODAY = /Hoy es 2026-12-04\./;
const RULES = /No uses ningún dato cuya vigencia ya venció.*Usa los datos de la ficha solo si la pieza los necesita/s;
/** Las reglas de uso de las fichas llegan en su skill, con la actualización 117. */
const SKILLS = WORKSPACE_UPDATES.filter((update) => update.number === 117);

test('el productor y el revisor reciben solo la ficha del servicio de la pieza, con la fecha de hoy', async () => {
  const prompts: { agent: string; prompt: string }[] = [];
  const { ctx, clock } = setup(async (input) => {
    const { agent } = input;
    prompts.push({ agent, prompt: withOpenSkills(input) });
    return agent === 'revisor' ? { ...proposal, learning: '' } : structuredClone(proposal);
  });
  clock.set('2026-12-04T15:00:00Z');
  applyWorkspaceUpdates(ctx, SKILLS);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  activate(ctx);
  const created = await app.request('/api/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ profile_id: 'squai', title: 'Cohorte de enero', format: 'carrusel', service: 'Grow' }),
  });
  const { id } = (await created.json()) as { id: string };
  await ctx.queue.work();
  await app.request(`/api/items/${id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'ajustes', annotations: [{ target: 'copy', text: 'Más corto.' }] }),
  });
  await ctx.queue.work();

  assert.deepEqual(
    prompts.map((entry) => entry.agent),
    ['productor', 'revisor'],
  );
  for (const { prompt } of prompts) {
    assert.ok(prompt.includes(GROW));
    assert.ok(prompt.includes('Grupos de hasta 15 personas'));
    assert.ok(!prompt.includes(ONE));
    assert.ok(!prompt.includes(LEARN));
    assert.match(prompt, TODAY);
    assert.match(prompt, RULES);
  }
});

test('el planner recibe todas las fichas y la fecha de hoy', async () => {
  const prompts: string[] = [];
  const { ctx, clock } = setup(async (input) => {
    prompts.push(withOpenSkills(input));
    return input.agent === 'planner' ? { items: [], research: '' } : proposal;
  });
  clock.set('2026-12-04T15:00:00Z');
  applyWorkspaceUpdates(ctx, SKILLS);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  await app.request('/api/hooks/parrilla-semanal/fire', { method: 'POST', headers });
  await ctx.queue.work();
  assert.ok(prompts.length > 0);
  for (const sheet of [ONE, GROW, LEARN]) assert.ok(prompts[0].includes(sheet), sheet);
  assert.match(prompts[0], TODAY);
  assert.match(prompts[0], RULES);
});

test('una pieza sin servicio o de un servicio sin ficha se produce igual, y un servicio nuevo toma su ficha', async () => {
  const prompts: string[] = [];
  const { ctx, clock } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return structuredClone(proposal);
  });
  clock.set('2026-12-04T15:00:00Z');
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  await app.request('/api/profiles/squai/taxonomy', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ pillars: ['Anti-humo'], services: ['One', 'Grow', 'Learn', 'Squai Pro', 'Élite'], funnel: [], ctas: [] }),
  });
  const produce = async (service?: string) => {
    activate(ctx);
    const created = await app.request('/api/items', {
      method: 'POST',
      headers,
      body: JSON.stringify({ profile_id: 'squai', title: `Pieza ${service ?? 'sin servicio'}`, format: 'carrusel', service }),
    });
    const { id } = (await created.json()) as { id: string };
    await ctx.queue.work();
    return ctx.store.getItem(id);
  };

  for (const service of [undefined, 'Squai Pro']) {
    const item = await produce(service);
    assert.equal(item?.status, 'revision');
    const prompt = prompts.at(-1) as string;
    for (const sheet of [ONE, GROW, LEARN]) assert.ok(!prompt.includes(sheet));
    assert.match(prompt, TODAY);
  }

  await app.request('/api/files/servicios/squai-pro.md?profile=squai', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: '# Squai Pro\n\nFicha de Pro: cupo de 10.' }),
  });
  await app.request('/api/files/servicios/elite.md?profile=squai', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: '# Élite\n\nFicha de Élite.' }),
  });
  await produce('Squai Pro');
  assert.match(prompts.at(-1) as string, /Ficha de Pro: cupo de 10\./);
  await produce('Élite');
  assert.match(prompts.at(-1) as string, /Ficha de Élite\./);
});
