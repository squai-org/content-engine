// Los auxiliares de una skill quedan fijados por su contenido con los insumos de la pieza: reanudarla abre los mismos.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Insumos, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, offeredSkill, proposal, reelProposal, setup, VIDEO_HTML } from './support.ts';

const GENERAL = '.claude/skills/ganchos';
const OWN = 'bases/perfiles/squai/skills/humor-squai';
const skill = (name: string, body: string) => `---\nname: ${name}\ndescription: Una skill.\n---\n\n${body}\n`;

function world() {
  const inputs: ExecutorInput[] = [];
  const env = setup(async (input) => {
    inputs.push(input);
    if (input.writable) writeFileSync(join(input.writable, 'index.html'), VIDEO_HTML);
    if (input.agent === 'productor' && 'propuesta' in ((input.schema as { properties: object }).properties)) return reelProposal;
    return input.writable ? {} : structuredClone(proposal);
  });
  const { ctx } = env;
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(ctx.workspace.root, path)), { recursive: true });
    writeFileSync(join(ctx.workspace.root, path), text);
  };
  put(`${GENERAL}/SKILL.md`, skill('ganchos', `Lee \`${GENERAL}/references/lista.md\`.`));
  put(`${GENERAL}/references/lista.md`, 'LISTA-APROBADA');
  put(`${OWN}/SKILL.md`, skill('humor-squai', 'CUERPO-DEL-PERFIL'));
  put(`${OWN}/references/chistes.md`, 'CHISTES-APROBADOS');
  put('contexto/manifiesto.md', '## productor\n\n- todos: ganchos, humor-squai\n');
  return { ...env, inputs, put };
}

/** El auxiliar `rel` de la skill que ofrece un mensaje, leído desde la carpeta de la skill que da: null si no está. */
function auxiliary(input: ExecutorInput, name: string, rel: string): string | null {
  const path = new RegExp(`<skill nombre="${name}">\\n[^<]*?Ruta: (.+)\\n</skill>`).exec(input.prompt)?.[1];
  assert.ok(path, `el mensaje no ofrece ${name}`);
  const file = join(dirname(resolve(input.cwd, path)), rel);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

/** Aprueba una pieza y devuelve el mensaje con que se produce, tras hacer `changes` entre una cosa y otra. */
async function produced(env: ReturnType<typeof world>, changes: () => void = () => {}) {
  const { ctx, inputs } = env;
  const { id } = lifecycle.create(ctx, { title: 'Una idea', format: 'motion' });
  await ctx.queue.work();
  lifecycle.approve(ctx, id);
  changes();
  inputs.length = 0;
  await ctx.queue.work();
  return { id, input: inputs.find(({ writable }) => writable) as ExecutorInput };
}

const events = (env: ReturnType<typeof world>, id: string) => env.ctx.store.listEvents(id).map((event) => event.detail).join('\n');

test('una pieza aprobada abre los auxiliares con que se aprobó, de General y del perfil, aunque solo cambien ellos', async () => {
  const env = world();
  const { input } = await produced(env, () => {
    env.put(`${GENERAL}/references/lista.md`, 'LISTA-NUEVA');
    env.put(`${OWN}/references/chistes.md`, 'CHISTES-NUEVOS');
    env.put(`${OWN}/references/otro.md`, 'DESPUÉS');
  });
  assert.equal(auxiliary(input, 'ganchos-aprobada', 'references/lista.md'), 'LISTA-APROBADA');
  assert.equal(auxiliary(input, 'humor-squai', 'references/chistes.md'), 'CHISTES-APROBADOS');
  assert.equal(auxiliary(input, 'humor-squai', 'references/otro.md'), null);
  // La de General cambió solo por un auxiliar: la del workspace se apaga y su texto ya no nombra la ruta de ahora.
  assert.deepEqual(input.skills?.off, ['ganchos']);
  assert.doesNotMatch(offeredSkill(input, 'ganchos-aprobada') ?? '', /\.claude\/skills\/ganchos/);
});

test('una pieza nueva recibe el auxiliar cambiado, con el texto igual o cambiado', async () => {
  const env = world();
  await produced(env);
  env.put(`${OWN}/references/chistes.md`, 'CHISTES-NUEVOS');
  env.put(`${OWN}/SKILL.md`, skill('humor-squai', 'CUERPO-NUEVO'));
  env.put(`${GENERAL}/references/lista.md`, 'LISTA-NUEVA');
  const { input } = await produced(env);
  assert.equal(auxiliary(input, 'humor-squai', 'references/chistes.md'), 'CHISTES-NUEVOS');
  assert.equal(auxiliary(input, 'ganchos', 'references/lista.md'), 'LISTA-NUEVA');
});

const insumosOf = (env: ReturnType<typeof world>, id: string) => {
  const store = join(env.ctx.config.dataDir, 'insumos', id, 'contenido');
  const read = (hash: string) => readFileSync(join(store, hash));
  return { store, insumos: JSON.parse(read(env.ctx.store.getItem(id)?.insumos as string).toString()) as Insumos };
};

test('los insumos inventarían cada auxiliar por huella, origen y versión, sin enlaces ni tipos ajenos, y lo dicen', async () => {
  const env = world();
  const outside = join(env.ctx.config.dataDir, 'ajeno');
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, 'secreto.md'), 'SECRETO');
  symlinkSync(outside, join(env.ctx.workspace.root, OWN, 'enlace'), 'junction');
  env.put(`${OWN}/instalar.exe`, 'MZ');
  env.put(`${OWN}/copia.md`, 'CHISTES-APROBADOS');
  // Los documentos sin extensión que admite instalar una skill también acompañan.
  env.put(`${OWN}/README`, 'LÉEME');
  env.put(`${OWN}/COPYING`, 'LICENCIA');
  // La procedencia de una skill instalada no es un auxiliar.
  env.put(`${OWN}/INSTALADA.json`, '{}');
  const { id, input } = await produced(env);
  const { insumos } = insumosOf(env, id);
  const inventory = insumos.skill_files?.['humor-squai'] ?? {};
  assert.deepEqual(Object.keys(inventory).sort(), ['COPYING', 'README', 'copia.md', 'references/chistes.md']);
  assert.equal(inventory['copia.md'].sha256, inventory['references/chistes.md'].sha256);
  assert.equal(inventory['copia.md'].origin, 'perfil');
  assert.equal(insumos.skill_files?.ganchos['references/lista.md'].origin, 'general');
  assert.ok('version' in inventory['copia.md']);
  assert.equal(auxiliary(input, 'humor-squai', 'enlace/secreto.md'), null);
  assert.match(events(env, id), /humor-squai\/instalar\.exe/);
});

test('un auxiliar fijado que falta o no coincide con su huella se avisa, no se completa y se recupera al renovar', async () => {
  const env = world();
  const { id } = lifecycle.create(env.ctx, { title: 'Una idea', format: 'motion' });
  await env.ctx.queue.work();
  lifecycle.approve(env.ctx, id);
  const { store, insumos } = insumosOf(env, id);
  writeFileSync(join(store, insumos.skill_files?.['humor-squai']['references/chistes.md'].sha256 as string), 'ALTERADO');
  env.inputs.length = 0;
  await env.ctx.queue.work();
  const composing = env.inputs.find(({ writable }) => writable) as ExecutorInput;
  assert.equal(auxiliary(composing, 'humor-squai', 'references/chistes.md'), null);
  assert.match(events(env, id), /skills\/humor-squai\/references\/chistes\.md.*[Rr]enueva/s);

  const app = createApp(env.ctx);
  const headers = { cookie: await login(app) };
  const view = (await (await app.request(`/api/items/${id}`, { headers })).json()) as ItemView;
  assert.equal(view.allowed.renew, true);
  const response = await app.request(`/api/items/${id}/renew-instructions`, { method: 'POST', headers });
  assert.equal(response.status, 200);
  const renewed = insumosOf(env, id);
  const hash = renewed.insumos.skill_files?.['humor-squai']['references/chistes.md'].sha256 as string;
  assert.equal(readFileSync(join(renewed.store, hash), 'utf8'), 'CHISTES-APROBADOS');
  assert.ok(readdirSync(renewed.store).includes(hash));
});

test('unos insumos sin inventario no toman los auxiliares de ahora y lo avisan', async () => {
  const env = world();
  const { id } = lifecycle.create(env.ctx, { title: 'Una idea', format: 'motion' });
  await env.ctx.queue.work();
  lifecycle.approve(env.ctx, id);
  // Como quedaron antes de fijar auxiliares: el mismo documento sin `skill_files`.
  const { skill_files: _, ...old } = insumosOf(env, id).insumos;
  const { insumosFolder } = await import('../src/server/insumos.ts');
  env.ctx.store.updateItem(id, { insumos: insumosFolder(env.ctx.config, id).put(JSON.stringify(old)) });
  env.inputs.length = 0;
  await env.ctx.queue.work();
  const composing = env.inputs.find(({ writable }) => writable) as ExecutorInput;
  assert.equal(auxiliary(composing, 'humor-squai', 'references/chistes.md'), null);
  assert.equal(auxiliary(composing, 'ganchos-aprobada', 'references/lista.md'), null);
  assert.match(events(env, id), /skills\/humor-squai/);
});

test('una skill General precargada por el agente tampoco lee el auxiliar de ahora', async () => {
  const env = world();
  env.put('contexto/manifiesto.md', '## productor\n\n- todos: humor-squai\n');
  const definition = readFileSync(join(env.ctx.workspace.root, '.claude/agents/productor.md'), 'utf8');
  env.put('.claude/agents/productor.md', definition.replace(/^skills:.*$/m, 'skills: ganchos'));
  const { input } = await produced(env, () => env.put(`${GENERAL}/references/lista.md`, 'LISTA-NUEVA'));
  const path = /Lee `([^`]+lista\.md)`/.exec(input.instructions ?? '')?.[1];
  assert.ok(path, 'las instrucciones traen el texto fijado');
  assert.equal(readFileSync(resolve(input.cwd, path), 'utf8'), 'LISTA-APROBADA');
  assert.deepEqual(input.skills?.off, ['ganchos']);
});
