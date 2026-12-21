import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Context } from '../src/server/context.ts';
import { SQUAI } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { createApp } from '../src/server/app.ts';
import { animation, guiones, login, produceNew, reelProposal, setup, words } from './support.ts';

const VIDEO = 'sistema-de-video.md';

/** El sistema de video de squai, como lo deja una persona desde Archivos. */
function editVideo(ctx: Pick<Context, 'workspace'>, edit: (text: string) => string) {
  const files = ctx.workspace.profile(SQUAI.id);
  files.write('bases', VIDEO, edit(files.read('bases', VIDEO) ?? ''), 'archivos');
}

/** Cambia un valor del bloque de valores del sistema de video de squai. */
function setValue(ctx: Pick<Context, 'workspace'>, key: string, value: string) {
  editVideo(ctx, (text) => {
    const line = new RegExp(`^${key.replace(/\./g, '\\.')}:.*$`, 'm');
    assert.match(text, line, `El sistema de video tiene ${key}`);
    return text.replace(line, `${key}: ${value}`);
  });
}

test('el ritmo del guion sale del sistema de video del perfil: el valor del documento cambia los segundos y la regla del agente', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return reelProposal;
  });
  setValue(ctx, 'guion.palabras_por_segundo', '2');
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  assert.match(prompts[0], /1 s de entrada más el texto a 2 palabras por segundo, mínimo 3,5 s/);
  const beats = ctx.store.getItem(item.id)?.spec?.guion?.beats ?? [];
  // 1 s de entrada más 6 palabras a 2 por segundo, sobre el mínimo de 3,5 s.
  assert.equal(beats[1].seconds, 4);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
});

test('el límite de palabras del gancho sale del documento: 6 pasan, 7 se rechazan con ese límite, y al cambiarlo cambia la validación', async () => {
  const hooked = (count: number) => ({
    ...reelProposal,
    guion: { ...guiones.concepto, beats: guiones.concepto.beats.map((beat, index) => (index ? beat : { ...beat, text: words(count) })) },
  });
  const run = async (answers: object[], edit?: (ctx: Context) => void) => {
    const prompts: string[] = [];
    const { ctx } = setup(async ({ agent, prompt }) => {
      if (agent === 'animador') return animation;
      prompts.push(prompt);
      return answers.shift();
    });
    edit?.(ctx);
    const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
    await produceNew(ctx, item.id);
    return { prompts, status: ctx.store.getItem(item.id)?.status };
  };

  const six = await run([hooked(6)]);
  assert.equal(six.prompts.length, 1);
  assert.equal(six.status, 'revision');
  assert.match(six.prompts[0], /El gancho lleva máximo 6 palabras/);

  const seven = await run([hooked(7), hooked(6)]);
  assert.match(seven.prompts[1], /El beat 1 \(gancho\) tiene 7 palabras; el gancho admite máximo 6\./);
  assert.equal(seven.status, 'revision');

  const four = await run([hooked(5), hooked(4)], (ctx) => setValue(ctx, 'guion.palabras_maximas_del_gancho', '4'));
  assert.match(four.prompts[0], /El gancho lleva máximo 4 palabras/);
  assert.match(four.prompts[1], /El beat 1 \(gancho\) tiene 5 palabras; el gancho admite máximo 4\./);
});

test('si falta un valor del guion, la ejecución falla con el nombre del valor y el documento', async () => {
  let calls = 0;
  const { ctx, clock } = setup(async () => {
    calls += 1;
    return reelProposal;
  });
  editVideo(ctx, (text) => text.replace(/^guion\.palabras_por_segundo:.*\r?\n/m, ''));
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  // La cola reintenta la ejecución hasta su máximo; después la pieza queda en error.
  for (let attempt = 0; attempt < 3; attempt++) {
    await ctx.queue.work();
    clock.advance(3600000);
  }
  const failed = ctx.store.getItem(item.id);
  assert.equal(failed?.status, 'error');
  assert.match(failed?.error ?? '', /Falta el valor guion\.palabras_por_segundo en el bloque de valores de bases\/perfiles\/squai\/sistema-de-video\.md/);
  assert.equal(calls, 0);
});

test('Archivos no guarda un bloque de valores mal formado o con un valor del tipo equivocado, y dice por qué', async () => {
  const { ctx } = setup(async () => reelProposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const before = ctx.workspace.profile(SQUAI.id).read('bases', VIDEO) ?? '';
  const save = (content: string) =>
    app.request(`/api/files/bases/${VIDEO}`, { method: 'PUT', headers, body: JSON.stringify({ content }) });

  const fractional = await save(before.replace(/^musica\.propuestas:.*$/m, 'musica.propuestas: 1,5'));
  assert.equal(fractional.status, 400);
  assert.match(((await fractional.json()) as { error: string }).error, /musica\.propuestas es un entero positivo/);

  const wrongType = await save(before.replace(/^guion\.palabras_por_segundo:.*$/m, 'guion.palabras_por_segundo: rápido'));
  assert.equal(wrongType.status, 400);
  assert.match(((await wrongType.json()) as { error: string }).error, /guion\.palabras_por_segundo es un número, como 1,5; dice «rápido»/);

  const broken = await save(before.replace(/^duracion\.motion:.*$/m, 'duracion.motion 30 a 45'));
  assert.equal(broken.status, 400);
  assert.match(((await broken.json()) as { error: string }).error, /La línea «duracion\.motion 30 a 45» no es «clave: valor»/);

  const unknownRole = await save(before.replace(/^guion\.orden\.concepto:.*$/m, 'guion.orden.concepto: gancho, giro+, cierre'));
  assert.equal(unknownRole.status, 400);
  assert.match(((await unknownRole.json()) as { error: string }).error, /guion\.orden\.concepto usa roles que no están en guion\.roles: giro/);

  assert.equal(ctx.workspace.profile(SQUAI.id).read('bases', VIDEO), before);
  const valid = await save(before.replace(/^guion\.palabras_por_segundo:.*$/m, 'guion.palabras_por_segundo: 2'));
  assert.equal(valid.status, 200);
});

/** El sistema de video y la skill video-reel como estaban antes del bloque de valores: repetían los números. */
const OLD_VIDEO = `# Sistema de video

## Guion

La estructura, las palabras por beat y la duración están en la skill video-reel; el servidor las valida.

- El gancho se entiende completo en los primeros 3 segundos: máximo 6 palabras, sin pregunta retórica.
- Máximo 10 palabras por beat y una idea por beat.
`;
const OLD_SKILL = `# Guion del reel

El reel animado explica un tema en 30 a 45 segundos, sin voz en off: el texto en pantalla cuenta la historia completa.

- \`text\`: lo que se lee en pantalla. El gancho, máximo 6 palabras y nunca una pregunta retórica: afírmalo. Los demás beats, máximo 10 palabras.

## Duración

El servidor calcula los segundos de cada beat; no los escribas:

- 1 s de entrada más el texto a 1,5 palabras por segundo, con un mínimo de 3,5 s;
- +1 s si el beat es un mecanismo o lleva personaje;
- el cierre dura al menos 5 s.

La suma tiene que quedar entre 30 y 45 segundos.
`;

test('la actualización 115 escribe los valores iniciales en el sistema de video de cada perfil y quita los números repetidos, con respaldo y reversible', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async ({ agent, prompt }) => {
    if (agent === 'animador') return animation;
    prompts.push(prompt);
    return reelProposal;
  });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana');
  const root = ctx.workspace.root;
  const videoOf = (id: string) => join(root, `bases/perfiles/${id}/${VIDEO}`);
  const skill = join(root, '.claude/skills/video-reel/SKILL.md');
  for (const id of [SQUAI.id, 'ana']) writeFileSync(videoOf(id), OLD_VIDEO);
  writeFileSync(skill, OLD_SKILL);

  // Sin la 144: este motion sigue el motor por beats, que es el que usa los valores del guion.
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number !== 144));

  for (const id of [SQUAI.id, 'ana']) {
    const text = readFileSync(videoOf(id), 'utf8');
    assert.match(text, /^---\nguion\.palabras_por_segundo: 1,5\n/);
    assert.match(text, /^guion\.segundos_minimos_por_beat: 3,5$/m);
    assert.match(text, /^guion\.palabras_maximas_del_gancho: 6$/m);
    assert.match(text, /^duracion\.motion: 30 a 45$/m);
    const prose = text.slice(text.indexOf('# Sistema de video'));
    assert.doesNotMatch(prose, /6 palabras|10 palabras/);
  }
  const reel = readFileSync(skill, 'utf8');
  assert.doesNotMatch(reel, /30 a 45|6 palabras|10 palabras|1,5 palabras|3,5 s/);
  assert.ok(ctx.store.listWorkspaceUpdates().some((update) => update.number === 115));

  // Con los valores de la actualización el reel se produce: un beat dura máx(3,5; 1 + palabras / 1,5) s.
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' });
  await produceNew(ctx, item.id);
  const beats = ctx.store.getItem(item.id)?.spec?.guion?.beats ?? [];
  assert.deepEqual(beats.map((beat) => beat.seconds), [5.3, 5, 5, 6, 5, 5, 7.7]);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');

  revertWorkspaceUpdate(ctx, 115);
  assert.equal(readFileSync(videoOf('ana'), 'utf8'), OLD_VIDEO);
  assert.equal(readFileSync(skill, 'utf8'), OLD_SKILL);
});

test('un perfil nuevo sin copia nace con los valores del guion en su sistema de video', async () => {
  const { ctx } = setup(async () => reelProposal);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana');
  const text = ctx.workspace.profile('ana').read('bases', VIDEO) ?? '';
  assert.match(text, /^guion\.palabras_por_segundo: 1,5$/m);
  assert.match(text, /^guion\.orden\.mito-verdad: gancho, mito\+, verdad\+, mecanismo\*, ejemplo\*, remate, cierre$/m);
  assert.match(text, /# Sistema de video/);
});

test('si falta la duración del formato de la pieza, la ejecución falla con su nombre en lugar de usar la del motion', async () => {
  let calls = 0;
  const { ctx, clock } = setup(async () => {
    calls += 1;
    return reelProposal;
  });
  editVideo(ctx, (text) => text.replace(/^duracion\.reel-grabado:.*\r?\n/m, ''));
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'reel', service: 'One' });
  lifecycle.requestRun(ctx, 'produce', item.id);
  for (let attempt = 0; attempt < 3; attempt++) {
    await ctx.queue.work();
    clock.advance(3600000);
  }
  const failed = ctx.store.getItem(item.id);
  assert.equal(failed?.status, 'error');
  assert.match(failed?.error ?? '', /Falta el valor duracion\.reel-grabado en el bloque de valores de bases\/perfiles\/squai\/sistema-de-video\.md/);
  assert.equal(calls, 0);
});
