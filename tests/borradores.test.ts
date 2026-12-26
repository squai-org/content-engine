// Quien piensa ideas y textos tiene dónde escribir borradores, compararlos y descartarlos antes de responder.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as assignments from '../src/server/assignments.ts';
import * as chat from '../src/server/chat.ts';
import { claudeArgs } from '../src/server/claude.ts';
import { LimitReachedError } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { proposal, setup } from './support.ts';

/** Un especialista que escribe dos borradores, los lee y responde. */
function world() {
  const drafts: string[] = [];
  const inputs: ExecutorInput[] = [];
  const env = setup(async (input) => {
    inputs.push(input);
    if (input.agent === 'coordinador') return { respuesta: 'Va', piezas: [] };
    assert.ok(input.drafts && input.prompt.includes(input.drafts), 'sabe cuál es su carpeta');
    drafts.push(input.drafts);
    for (const name of ['a.md', 'b.md']) writeFileSync(join(input.drafts, name), name);
    assert.equal(readFileSync(join(input.drafts, 'b.md'), 'utf8'), 'b.md');
    return input.agent === 'planner' ? { items: [], research: '', aclaracion: '¿Para quién?', idea: null } : { ...structuredClone(proposal), title: 'T', copy: 'Un texto.', first_comment: '', motivo: '', aclaracion: '' };
  });
  return { ...env, drafts, inputs };
}

test('un encargo de idea y uno de texto traen su carpeta de borradores, que desaparece al terminar', async () => {
  const { ctx, drafts, inputs } = world();
  const { id } = chat.start(ctx, 'squai', { text: 'Hola', key: 'clave-uno-1' });
  await ctx.queue.work('chat');
  const [message] = ctx.store.conversations.messages(id);
  const origin = { profile_id: 'squai', conversation_id: id, message_id: message.id };
  assignments.assign(ctx, origin, 'idea', { brief: 'Una idea', refs: [] });
  assignments.assign(ctx, origin, 'texto', { brief: 'Un texto', refs: [] });
  await Promise.all([ctx.queue.work('encargo'), ctx.queue.work('encargo')]);
  assert.equal(new Set(drafts).size, 2, 'cada encargo la suya');
  for (const dir of drafts) assert.ok(!existsSync(dir));
  assert.equal(inputs[0].drafts, undefined, 'el coordinador no la necesita');
  assert.deepEqual(readdirSync(join(ctx.config.dataDir, 'cache', 'borradores')), []);
});

test('la propuesta de una pieza y la parrilla también', async () => {
  const { ctx, drafts } = world();
  lifecycle.create(ctx, { title: 'Una idea', format: 'carrusel' });
  await ctx.queue.work();
  ctx.store.enqueue('plan', 'planner', null);
  await ctx.queue.work();
  assert.ok(drafts.length >= 2);
});

test('argumentos de claude: los borradores se escriben solo en su carpeta, sin quitar la web ni abrir el workspace a quien no lo lee', () => {
  const drafts = resolve('/data/cache/borradores/abc');
  const flags = (args: string[]) => {
    const list = (name: string) => { const from = args.indexOf(name) + 1; const to = args.findIndex((arg, index) => index >= from && arg.startsWith('--')); return args.slice(from, to < 0 ? undefined : to); };
    return { tools: list('--tools')[0], allowed: list('--allowedTools'), denied: list('--disallowedTools'), dirs: list('--add-dir') };
  };
  const planner = flags(claudeArgs({ agent: 'planner', prompt: 'p', schema: {}, tools: ['Read', 'WebSearch'], drafts }, 3));
  assert.equal(planner.tools, 'Read,WebSearch,Write,Edit');
  const rule = `/${drafts.replace(/\\/g, '/')}/**`;
  if (process.platform !== 'win32') assert.deepEqual(planner.allowed, ['Read(./**)', `Read(${rule})`, `Edit(${rule})`, 'WebSearch']);
  assert.deepEqual(planner.dirs, [drafts]);

  const writer = flags(claudeArgs({ agent: 'productor', prompt: 'p', schema: {}, tools: ['Read'], noTools: true, drafts, cwd: resolve('/data/workspace') }, 3));
  assert.equal(writer.tools, 'Read,Write,Edit');
  assert.ok(!writer.allowed.includes('Read(./**)'));
  if (process.platform !== 'win32') assert.ok(writer.denied.includes('Read(//data/workspace/**)'), 'lo del perfil lo sigue abriendo con sus herramientas');
});

test('si la propuesta de una pieza llega a un tope, reintentar sigue la misma conversación con sus borradores', async () => {
  const seen: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    seen.push(input);
    const draft = join(input.drafts as string, 'idea.md');
    if (seen.length === 1) {
      input.onSession?.('textos-1');
      writeFileSync(draft, 'Una dirección');
      throw new LimitReachedError('tope');
    }
    assert.equal(readFileSync(draft, 'utf8'), 'Una dirección');
    return structuredClone(proposal);
  });
  const { id } = lifecycle.create(ctx, { title: 'Una idea', format: 'carrusel' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(id)?.status, 'error');
  lifecycle.requestRun(ctx, 'produce', id);
  await ctx.queue.work();
  assert.equal(seen[1].session?.resume, 'textos-1');
  assert.ok(!existsSync(seen[1].drafts as string), 'al responder ya no hacen falta');
  // Componer es otra conversación: la de los textos pudo leer la web.
  assert.equal(ctx.store.sessions.get({ item_id: id, profile_id: 'squai', agent: 'productor' })?.id ?? null, null);
});
