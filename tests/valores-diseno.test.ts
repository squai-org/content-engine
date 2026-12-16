import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Context } from '../src/server/context.ts';
import { type Format, SQUAI } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { createApp } from '../src/server/app.ts';
import { copies, login, proposal, setup, slide } from './support.ts';

const PEXELS = 'https://images.pexels.com/photos/3184465/pexels-photo-3184465.jpeg';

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
    // El pase visual de la foto no cuenta: devuelve la última propuesta sin consumir respuestas.
    if ('seen' in ((schema as { properties?: object }).properties ?? {})) return last;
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

test('las láminas del carrusel salen del sistema de diseño: el valor del documento manda en la validación y en la regla del agente', async () => {
  const usual = await produce([carousel(4)], { title: 'Qué delegar', format: 'carrusel' });
  assert.equal(usual.status, 'revision');
  assert.match(usual.prompts[0], /Un carrusel lleva de 4 a 8 láminas\./);

  const changed = await produce([carousel(4), carousel(3)], { title: 'Qué delegar', format: 'carrusel' }, (ctx) =>
    setValue(ctx, 'laminas.carrusel', '2 a 3'),
  );
  assert.match(changed.prompts[0], /Un carrusel lleva de 2 a 3 láminas\./);
  assert.equal(changed.prompts.length, 2);
  assert.match(changed.prompts[1], /Un carrusel necesita entre 2 y 3 láminas\./);
  assert.equal(changed.status, 'revision');
});

test('los emojis del copy y de la pieza visual salen del sistema de diseño', async () => {
  const twoInCopy = { ...proposal, copies: copies('Uno 🙂 dos 🙂') };
  const usual = await produce([twoInCopy, proposal], { title: 'x', format: 'carrusel' });
  assert.match(usual.prompts[0], /El copy lleva máximo un emoji\./);
  assert.match(usual.prompts[1], /El copy admite máximo un emoji\./);

  const allowed = await produce([twoInCopy], { title: 'x', format: 'carrusel' }, (ctx) => setValue(ctx, 'copy.emojis_maximos', '2'));
  assert.equal(allowed.prompts.length, 1);
  assert.match(allowed.prompts[0], /El copy lleva máximo 2 emojis\./);
  assert.equal(allowed.status, 'revision');

  const visual = { ...carousel(4), slides: carousel(4).slides.map((one, index) => (index ? one : { ...one, title: 'Hola 🚀' })) };
  const noEmojis = await produce([visual, carousel(4)], { title: 'x', format: 'carrusel' });
  assert.match(noEmojis.prompts[0], /La pieza visual no lleva emojis\./);
  assert.match(noEmojis.prompts[1], /La pieza visual no admite emojis\./);

  const oneEmoji = await produce([visual], { title: 'x', format: 'carrusel' }, (ctx) => setValue(ctx, 'visual.emojis_maximos', '1'));
  assert.equal(oneEmoji.prompts.length, 1);
  assert.equal(oneEmoji.status, 'revision');
});

test('el resaltado del título con foto sale del sistema de diseño', async () => {
  const photoPost = (title: string) => ({
    ...proposal,
    template: 'post-foto-squai.html',
    slides: [{ ...slide, title, align: 'left', position: 'center', photo: PEXELS }],
  });
  const usual = await produce([photoPost('El [[proceso de siempre]]')], { title: 'Proceso', format: 'post' });
  assert.equal(usual.status, 'revision');

  const changed = await produce(
    [photoPost('El [[proceso de siempre]]'), photoPost('El [[proceso]]')],
    { title: 'Proceso', format: 'post' },
    (ctx) => setValue(ctx, 'titulo_con_foto.palabras_por_resaltado', '1 a 2'),
  );
  assert.match(changed.prompts[0], /un solo resaltado de 1 a 2 palabras/);
  assert.match(changed.prompts[1], /El resaltado del título es de 1 a 2 palabras\./);
  assert.equal(changed.status, 'revision');
});

test('cuántas piezas recientes no repiten la palabra de CTA sale del sistema de diseño', async () => {
  const run = async (window?: string) => {
    const prompts: string[] = [];
    const { ctx } = setup(async ({ prompt }) => {
      prompts.push(prompt);
      return { ...proposal, cta_word: 'Agente' };
    });
    ctx.workspace.setTaxonomy({ ...ctx.workspace.taxonomy(), ctasWithWord: ['Diagnóstico'] }, 'archivos');
    if (window) setValue(ctx, 'cta.piezas_sin_repetir_palabra', window);
    const older = ctx.store.createItem({ title: 'Más antigua' });
    ctx.store.updateItem(older.id, { cta_word: 'AGENTE', scheduled_at: new Date(ctx.now().getTime() - 86400000).toISOString() });
    const newer = ctx.store.createItem({ title: 'Anterior' });
    ctx.store.updateItem(newer.id, { cta_word: 'GUIA', scheduled_at: ctx.now().toISOString() });
    const item = lifecycle.create(ctx, { title: 'Nueva', format: 'carrusel', cta: 'Diagnóstico' });
    await ctx.queue.work();
    return { prompts, status: ctx.store.getItem(item.id)?.status };
  };

  const usual = await run();
  assert.match(usual.prompts[0], /No repitas las de las últimas 10 piezas: GUIA, AGENTE/);
  assert.match(usual.prompts[1], /La palabra de CTA AGENTE ya se usó en las últimas 10 piezas/);

  const one = await run('1');
  assert.match(one.prompts[0], /No repitas las de las últimas 1 piezas: GUIA\./);
  assert.equal(one.prompts.length, 1);
  assert.equal(one.status, 'revision');
});

test('si falta un valor del sistema de diseño, la ejecución falla con su nombre; Archivos no guarda un bloque mal formado', async () => {
  const { ctx, clock } = setup(async () => proposal);
  editDesign(ctx, (text) => text.replace(/^copy\.emojis_maximos:.*\r?\n/m, ''));
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  for (let attempt = 0; attempt < 3; attempt++) {
    await ctx.queue.work();
    clock.advance(3600000);
  }
  const failed = ctx.store.getItem(item.id);
  assert.equal(failed?.status, 'error');
  assert.match(failed?.error ?? '', /Falta el valor copy\.emojis_maximos en el bloque de valores de bases\/perfiles\/squai\/sistema-de-diseno\.md/);

  const app = createApp(ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const before = ctx.workspace.profile(SQUAI.id).read('bases', DESIGN) ?? '';
  const save = (content: string) => app.request(`/api/files/bases/${DESIGN}`, { method: 'PUT', headers, body: JSON.stringify({ content }) });
  const unknownFormat = await save(before.replace(/^laminas\.post:.*$/m, 'laminas.poster: 1 a 1'));
  assert.equal(unknownFormat.status, 400);
  assert.match(((await unknownFormat.json()) as { error: string }).error, /laminas\.poster no es un formato con láminas/);
  const wrongType = await save(before.replace(/^titulo_con_foto\.palabras_por_resaltado:.*$/m, 'titulo_con_foto.palabras_por_resaltado: tres'));
  assert.equal(wrongType.status, 400);
  assert.match(((await wrongType.json()) as { error: string }).error, /es un rango, como 30 a 45; dice «tres»/);
  assert.equal(ctx.workspace.profile(SQUAI.id).read('bases', DESIGN), before);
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
    assert.match(text, /^cta\.piezas_sin_repetir_palabra: 10$/m);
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
  assert.match(text, /^cta\.piezas_sin_repetir_palabra: 10$/m);
  assert.match(text, /# Sistema de diseño/);
});
