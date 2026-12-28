import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { ItemView } from '../src/server/domain.ts';
import { manifestProblem } from '../src/server/workspace.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { scene } from './chat-support.ts';
import { activate, login, setup } from './support.ts';

const MANIFEST = 'manifiesto.md';

/** Un perfil con el workspace al día, manejado por la API. Guarda lo que recibió cada ejecución. */
async function world() {
  const inputs: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    inputs.push(input);
    return null;
  });
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
  activate(ctx);
  ctx.store.updateHook('aprobar-preproduccion', { enabled: false });
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(path, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: (await response.json()) as ItemView & { error: string } };
  };
  const drain = async () => { while (await ctx.queue.work()); };
  /** Un motion sin voz, de la idea a la revisión. */
  const produce = async () => {
    const { body: { id } } = await call('POST', '/api/items', { title: 'Una idea', service: 'One', cta: 'Diagnóstico', profile_id: 'squai', format: 'motion' });
    await call('POST', `/api/items/${id}/run`, { action: 'produce' });
    await drain();
    await call('POST', `/api/items/${id}/approve`);
    await drain();
    return (await call('GET', `/api/items/${id}`)).body;
  };
  const files = ctx.workspace.profile('squai');
  const manifest = (from: string | RegExp, to: string) => files.write('manifiesto', MANIFEST, (files.read('manifiesto', MANIFEST) as string).replace(from, to), 'archivos');
  /** Le cambia el nombre a la carpeta de una skill; con `declared`, también al nombre que dice su encabezado. */
  const rename = (from: string, to: string, declared = true) => {
    const text = files.read('skills', from) as string;
    files.write('skills', to, declared ? text.replace(`name: ${from}`, `name: ${to}`) : text, 'archivos');
    files.remove('skills', from);
  };
  return { ctx, inputs, call, drain, produce, files, manifest, rename };
}

const STEPS = { preproduccion: 'propuesta-de-composicion', composicion: 'composicion-hyperframes', sonido: 'audio-de-la-pieza', grabacion: 'edicion-hyperframes' };

test('al instalar los pasos del productor se conserva la selección de skills de otros agentes', async () => {
  const { ctx, say, results } = await scene();
  const files = ctx.workspace.profile('squai');
  const other = '## supervisor\n- motion: audio-de-la-pieza, otra-skill\n- reel-grabado: edicion-hyperframes';
  files.write('manifiesto', MANIFEST, `${files.read('manifiesto', MANIFEST)}\n${other}\n`, 'archivos');
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === 223));
  await say('Muéstrame el manifiesto', ['abrir', { id: 'sistema:manifiesto/manifiesto.md' }]);
  const { contenido } = JSON.parse(results.at(-1) ?? '');
  assert.ok(contenido.includes('- sonido: audio-de-la-pieza'));
  assert.ok(contenido.includes(other), contenido);
});

test('el manifiesto dice en un solo lugar qué skill usa cada paso de un video', async () => {
  const { files } = await world();
  const text = files.read('manifiesto', MANIFEST) as string;
  for (const [step, skill] of Object.entries(STEPS)) {
    assert.match(text, new RegExp(`^- ${step}: ${skill}$`, 'm'));
    assert.equal(text.split('\n').filter((line) => line.startsWith('- ') && line.includes(`: ${skill}`)).length, 1, skill);
  }
});

for (const [step, skill] of Object.entries(STEPS).slice(0, 3)) {
  test(`renombrar la skill del paso ${step} y decirlo en el manifiesto no detiene la producción`, async () => {
    const { inputs, produce, manifest, rename } = await world();
    rename(skill, 'mi-forma-de-hacerlo');
    manifest(`- ${step}: ${skill}`, `- ${step}: mi-forma-de-hacerlo`);
    const item = await produce();
    assert.equal(item.status, 'revision', item.error ?? '');
    const prompts = inputs.map(({ prompt }) => prompt).join('\n');
    assert.match(prompts, /mi-forma-de-hacerlo/);
    assert.doesNotMatch(prompts, new RegExp(`nombre="${skill}"|la skill ${skill}`));
  });
}

test('si solo se renombra la carpeta, la skill se encuentra por el nombre que ella misma declara', async () => {
  const { inputs, produce, rename } = await world();
  for (const skill of [STEPS.preproduccion, STEPS.composicion, STEPS.sonido]) rename(skill, `nueva-${skill}`, false);
  const item = await produce();
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.ok(inputs.some(({ prompt }) => prompt.includes(`<skill nombre="nueva-${STEPS.composicion}">`)));
});

test('un paso puede quedar sin skill, y uno que nombra una skill borrada dice cuál y dónde se cambia', async () => {
  const { produce, manifest, files, call } = await world();
  manifest(`- sonido: ${STEPS.sonido}`, '- sonido:');
  files.remove('skills', STEPS.sonido);
  assert.equal((await produce()).status, 'revision');

  files.remove('skills', STEPS.composicion);
  const { body: { id } } = await call('POST', '/api/items', { title: 'Otra', service: 'One', cta: 'Diagnóstico', profile_id: 'squai', format: 'motion' });
  const refused = await call('POST', `/api/items/${id}/run`, { action: 'produce' });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /composicion-hyperframes.*composicion.*Biblioteca.*[Mm]anifiesto/);
});

test('desde el chat se puede cambiar la skill de un paso, y una clave desconocida se sigue rechazando', async () => {
  const { files } = await world();
  const text = files.read('manifiesto', MANIFEST) as string;
  const exists = (name: string) => name === 'otra-forma' || files.read('skills', name) !== null;
  const without = text.replace(`- sonido: ${STEPS.sonido}\n`, '');
  assert.equal(manifestProblem(text, text.replace(STEPS.sonido, 'otra-forma'), exists), null);
  assert.equal(manifestProblem(without, text, exists), null);
  assert.match(manifestProblem(text, text.replace('- sonido:', '- musica:'), exists) ?? '', /«musica»/);
});
