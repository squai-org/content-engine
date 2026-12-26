// Las skills se ofrecen con su descripción y el agente abre la que necesita: su texto no va pegado en el mensaje.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as assignments from '../src/server/assignments.ts';
import * as chat from '../src/server/chat.ts';
import { claudeArgs } from '../src/server/claude.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { offeredSkill, proposal, reelProposal, setup, useTool, VIDEO_HTML } from './support.ts';

const skill = (name: string, description: string, body: string) => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

/** Un workspace con una skill general y otra del perfil squai, las dos para el productor. */
function world() {
  const inputs: ExecutorInput[] = [];
  const env = setup(async (input) => {
    inputs.push(input);
    if (input.writable) writeFileSync(join(input.writable, 'index.html'), VIDEO_HTML);
    if (input.agent === 'productor' && 'propuesta' in ((input.schema as { properties: object }).properties)) return reelProposal;
    return input.writable ? {} : structuredClone(proposal);
  });
  const { workspace } = env.ctx;
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(workspace.root, path)), { recursive: true });
    writeFileSync(join(workspace.root, path), text);
  };
  put('.claude/skills/ganchos/SKILL.md', skill('ganchos', 'Abre con una tensión real.', 'CUERPO-GENERAL'));
  put('bases/perfiles/squai/skills/humor-squai/SKILL.md', skill('humor-squai', '>-\n  Cuándo y cómo\n  bromear.', 'CUERPO-DEL-PERFIL'));
  put('bases/perfiles/squai/skills/humor-squai/references/chistes.md', 'CHISTES');
  put('contexto/manifiesto.md', '## productor\n\n- todos: icp.md, ganchos, humor-squai\n');
  return { ...env, inputs, put };
}

test('el productor recibe el nombre, la descripción y la ruta de cada skill, no su texto', async () => {
  const { ctx, inputs } = world();
  lifecycle.create(ctx, { title: 'Una idea', format: 'carrusel' });
  await ctx.queue.work();
  const [{ prompt }] = inputs;
  assert.match(prompt, /<skill nombre="ganchos">\nAbre con una tensión real\.\n/);
  assert.match(prompt, /<skill nombre="humor-squai">\nCuándo y cómo bromear\.\n/);
  assert.doesNotMatch(prompt, /CUERPO-/);
  assert.match(offeredSkill(inputs[0], 'ganchos') ?? '', /CUERPO-GENERAL/);
  assert.match(offeredSkill(inputs[0], 'humor-squai') ?? '', /CUERPO-DEL-PERFIL/);
});

test('las del perfil llegan como skills de Claude Code, con sus referencias y en una carpeta sin nada de otro perfil', async () => {
  const { ctx, inputs, put } = world();
  put('bases/perfiles/ana/skills/secreta/SKILL.md', skill('secreta', 'De Ana.', 'CUERPO-DE-ANA'));
  lifecycle.create(ctx, { title: 'Una idea', format: 'carrusel' });
  await ctx.queue.work();
  const folder = inputs[0].skills?.folder as string;
  assert.ok(isAbsolute(folder));
  assert.match(readFileSync(join(folder, '.claude/skills/humor-squai/SKILL.md'), 'utf8'), /CUERPO-DEL-PERFIL/);
  assert.equal(readFileSync(join(folder, '.claude/skills/humor-squai/references/chistes.md'), 'utf8'), 'CHISTES');
  assert.ok(!existsSync(join(folder, '.claude/skills/ganchos')), 'la general ya está en el workspace');
  assert.ok(!existsSync(join(folder, '.claude/skills/secreta')));
});

test('una pieza aprobada abre la versión con que se aprobó, aunque la skill cambie después', async () => {
  const { ctx, inputs, put } = world();
  const { id } = lifecycle.create(ctx, { title: 'Una idea', format: 'motion' });
  await ctx.queue.work();
  lifecycle.approve(ctx, id);
  put('.claude/skills/ganchos/SKILL.md', skill('ganchos', 'Otra cosa.', 'CUERPO-NUEVO'));
  await ctx.queue.work();
  const composing = inputs.find(({ writable }) => writable) as ExecutorInput;
  // La de ahora queda apagada: la aprobada llega con otro nombre para que no se confundan.
  assert.deepEqual(composing.skills?.off, ['ganchos']);
  assert.match(offeredSkill(composing, 'ganchos-aprobada') ?? '', /CUERPO-GENERAL/);
  assert.doesNotMatch(composing.prompt, /<skill nombre="ganchos">/);
});

test('quien escribe un texto las encuentra en el mensaje y las abre con su herramienta', async () => {
  const opened: string[] = [];
  const env = setup(async (input) => {
    if (input.agent === 'coordinador') return { respuesta: 'Va', piezas: [] };
    assert.match(input.prompt, /<skill nombre="humor-squai">\nCuándo y cómo bromear\.\nPara abrirla: skills:skills\/humor-squai\n/);
    assert.doesNotMatch(input.prompt, /CUERPO-/);
    opened.push((await useTool(input, 'abrir', { id: 'skills:skills/humor-squai' })).contenido);
    return { title: 'T', copy: 'Un texto.', first_comment: '', motivo: '', aclaracion: '' };
  });
  const { ctx } = env;
  const root = ctx.workspace.root;
  mkdirSync(join(root, 'bases/perfiles/squai/skills/humor-squai'), { recursive: true });
  writeFileSync(join(root, 'bases/perfiles/squai/skills/humor-squai/SKILL.md'), skill('humor-squai', 'Cuándo y cómo bromear.', 'CUERPO-DEL-PERFIL'));
  writeFileSync(join(root, 'contexto/manifiesto.md'), '## productor\n\n- texto: humor-squai\n');
  const { id } = chat.start(ctx, 'squai', { text: 'Escribe', key: 'clave-uno-1' });
  await ctx.queue.work('chat');
  const [message] = ctx.store.conversations.messages(id);
  const { id: assignment } = assignments.assign(ctx, { profile_id: 'squai', conversation_id: id, message_id: message.id }, 'texto', { brief: 'Un texto', refs: [] });
  await ctx.queue.work('encargo');
  assert.equal(ctx.store.coordination.assignment('squai', assignment)?.status, 'hecho');
  assert.match(opened[0], /CUERPO-DEL-PERFIL/);
});

test('quien propone una idea también las ve antes de buscar', async () => {
  const { ctx, inputs, put } = world();
  put('contexto/manifiesto.md', '## planner\n\n- todos: humor-squai\n');
  const { id } = chat.start(ctx, 'squai', { text: 'Una idea', key: 'clave-uno-1' });
  await ctx.queue.work('chat');
  const [message] = ctx.store.conversations.messages(id);
  assignments.assign(ctx, { profile_id: 'squai', conversation_id: id, message_id: message.id }, 'idea', { brief: 'Una idea', refs: [] });
  await ctx.queue.work('encargo');
  const { prompt } = inputs.find(({ agent }) => agent === 'planner') as ExecutorInput;
  assert.match(prompt, /<skill nombre="humor-squai">\nCuándo y cómo bromear\.\nPara abrirla: skills:skills\/humor-squai/);
  assert.doesNotMatch(prompt, /CUERPO-/);
});

test('argumentos de claude: la carpeta de skills se suma, las cambiadas se apagan y las de fábrica de Claude Code no se ofrecen', () => {
  const args = claudeArgs({ agent: 'productor', prompt: 'p', schema: {}, tools: ['Read', 'Skill'], skills: { folder: '/data/cache/skills/abc', off: ['ganchos'] } }, 3);
  assert.equal(args[args.indexOf('--add-dir') + 1], '/data/cache/skills/abc');
  assert.ok(args.includes('Read(//data/cache/skills/abc/**)'));
  const settings = JSON.parse(args[args.indexOf('--settings') + 1]);
  assert.equal(settings.disableBundledSkills, true);
  assert.deepEqual(settings.skillOverrides, { ganchos: 'off' });
});
