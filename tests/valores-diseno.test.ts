import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Context } from '../src/server/context.ts';
import { type Format, SQUAI } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { copies, proposal, setup, slide } from './support.ts';


const DESIGN = 'sistema-de-diseno.md';

/** El sistema de diseño de squai, como lo deja una persona desde Archivos. */
function editDesign(ctx: Pick<Context, 'workspace'>, edit: (text: string) => string) {
  const files = ctx.workspace.profile(SQUAI.id);
  files.write('bases', DESIGN, edit(files.read('bases', DESIGN) ?? ''), 'archivos');
}

/** Cambia un valor del bloque de valores del sistema de diseño de squai. */
function setValue(ctx: Pick<Context, 'workspace'>, key: string, value: string) {
  editDesign(ctx, (text) => {
    const line = new RegExp(`^${key.replace(/\./g, '\\.')}:.*$`, 'm');
    assert.match(text, line, `El sistema de diseño tiene ${key}`);
    return text.replace(line, `${key}: ${value}`);
  });
}

/** Produce una pieza con las respuestas en orden y devuelve los prompts y el estado final. */
async function produce(answers: object[], item: { title: string; format: Format }, edit?: (ctx: Context) => void) {
  const prompts: string[] = [];
  let last: object = answers[0];
  const { ctx } = setup(async ({ prompt, schema }) => {
    prompts.push(prompt);
    last = answers.shift() ?? last;
    return last;
  });
  edit?.(ctx);
  const created = lifecycle.create(ctx, item);
  await ctx.queue.work();
  return { ctx, prompts, status: ctx.store.getItem(created.id)?.status };
}

const carousel = (count: number) => ({ ...proposal, slides: Array.from({ length: count }, (_, index) => ({ ...slide, title: `Lámina ${index + 1}` })) });

test('un criterio de diseño se entrega al agente sin bloquear su propuesta ni exigir valores antiguos', async () => {
  const visual = { ...carousel(3), copies: copies('Uno 🙂 dos 🙂') };
  visual.slides[0].title = 'Hola 🚀';
  const { prompts, status } = await produce([visual], { title: 'x', format: 'carrusel' }, (ctx) => {
    setValue(ctx, 'laminas.carrusel', '5 a 8');
    editDesign(ctx, (text) => text.replace(/^copy\.emojis_maximos:.*\r?\n/m, ''));
  });
  assert.equal(status, 'revision');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /laminas\.carrusel: 5 a 8/);
});

test('el límite de la red sí pide corregir el carrusel antes de guardar', async () => {
  const { prompts, status } = await produce([carousel(11), carousel(2)], { title: 'x', format: 'carrusel' });
  assert.match(prompts[1], /Instagram admite hasta 10/);
  assert.equal(status, 'revision');
});

/** El sistema de diseño y las skills como estaban antes del bloque de valores: repetían los números. */
const OLD_DESIGN = `# Sistema de diseño

Los colores y la tipografía de los templates genéricos se definen en \`templates/tokens.css\`.
`;
const OLD_COPY_SKILL = `# Copy de Instagram

5. Máximo un emoji y solo al final. Máximo cinco hashtags, al final.
`;
const OLD_DESIGN_SKILL = `# Diseño de pieza

5. Carrusel: entre 4 y 8 láminas. La primera es el gancho sobre un problema del lector.
7. Sin emojis en la pieza visual.
`;

test('la actualización 116 escribe los valores iniciales en el sistema de diseño de cada perfil y quita los números repetidos, con respaldo y reversible', async () => {
  const { ctx } = setup(async () => proposal);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana');
  const root = ctx.workspace.root;
  const designOf = (id: string) => join(root, `bases/perfiles/${id}/${DESIGN}`);
  const copySkill = join(root, '.claude/skills/copy-instagram/SKILL.md');
  const designSkill = join(root, '.claude/skills/diseno-pieza/SKILL.md');
  for (const id of [SQUAI.id, 'ana']) writeFileSync(designOf(id), OLD_DESIGN);
  writeFileSync(copySkill, OLD_COPY_SKILL);
  writeFileSync(designSkill, OLD_DESIGN_SKILL);

  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);

  for (const id of [SQUAI.id, 'ana']) {
    const text = readFileSync(designOf(id), 'utf8');
    assert.match(text, /^---\n/);
    assert.match(text, /^copy\.emojis_maximos: 1$/m);
    assert.match(text, /^visual\.emojis_maximos: 0$/m);
    assert.match(text, /^laminas\.carrusel: 4 a 8$/m);
    assert.match(text, /^laminas\.post: 1 a 1$/m);
    assert.match(text, /^laminas\.story: 1 a 1$/m);
    assert.match(text, /^titulo_con_foto\.resaltados: 1$/m);
    assert.match(text, /^titulo_con_foto\.palabras_por_resaltado: 1 a 3$/m);
    assert.match(text, /# Sistema de diseño/);
  }
  assert.doesNotMatch(readFileSync(copySkill, 'utf8'), /Máximo un emoji/);
  assert.doesNotMatch(readFileSync(designSkill, 'utf8'), /entre 4 y 8|Sin emojis/);
  assert.ok(ctx.store.listWorkspaceUpdates().some((update) => update.number === 116));

  // Con los valores de la actualización la pieza se produce como antes.
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');

  revertWorkspaceUpdate(ctx, 116);
  assert.equal(readFileSync(designOf('ana'), 'utf8'), OLD_DESIGN);
  assert.equal(readFileSync(copySkill, 'utf8'), OLD_COPY_SKILL);
  assert.equal(readFileSync(designSkill, 'utf8'), OLD_DESIGN_SKILL);
});

test('un perfil nuevo sin copia nace con los valores del sistema de diseño', () => {
  const { ctx } = setup(async () => proposal);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana');
  const text = ctx.workspace.profile('ana').read('bases', DESIGN) ?? '';
  assert.match(text, /^laminas\.carrusel: 4 a 8$/m);
  assert.doesNotMatch(text, /cta\./);
  assert.match(text, /# Sistema de diseño/);
});
