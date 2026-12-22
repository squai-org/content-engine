import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Context } from '../src/server/context.ts';
import { type Item, SQUAI } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { createApp } from '../src/server/app.ts';
import { login, reelProposal, setup } from './support.ts';

const VIDEO = 'sistema-de-video.md';

/** El sistema de video de squai, como lo deja una persona desde Archivos. */
function editVideo(ctx: Pick<Context, 'workspace'>, edit: (text: string) => string) {
  const files = ctx.workspace.profile(SQUAI.id);
  files.write('bases', VIDEO, edit(files.read('bases', VIDEO) ?? ''), 'archivos');
}

test('Archivos no guarda un bloque de valores mal formado o con un valor del tipo equivocado, y dice por qué', async () => {
  const { ctx } = setup(async () => reelProposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const before = ctx.workspace.profile(SQUAI.id).read('bases', VIDEO) ?? '';
  const save = (content: string) =>
    app.request(`/api/files/bases/${VIDEO}`, { method: 'PUT', headers, body: JSON.stringify({ content }) });

  const wrongType = await save(before.replace(/^mezcla\.lufs:.*$/m, 'mezcla.lufs: fuerte'));
  assert.equal(wrongType.status, 400);
  assert.match(((await wrongType.json()) as { error: string }).error, /mezcla\.lufs es un número, como 1,5; dice «fuerte»/);

  const broken = await save(before.replace(/^duracion\.motion:.*$/m, 'duracion.motion 30 a 45'));
  assert.equal(broken.status, 400);
  assert.match(((await broken.json()) as { error: string }).error, /La línea «duracion\.motion 30 a 45» no es «clave: valor»/);

  const outside = await save(before.replace(/^zona_segura\.lados:.*$/m, 'zona_segura.lados: 1200'));
  assert.equal(outside.status, 400);
  assert.match(((await outside.json()) as { error: string }).error, /zona_segura\.lados va de 0 a 900 px/);

  assert.equal(ctx.workspace.profile(SQUAI.id).read('bases', VIDEO), before);
  // Las claves que solo leía el motor anterior no impiden guardar el documento, digan lo que digan.
  const valid = await save(before.replace(/^guion\.palabras_por_segundo:.*$/m, 'guion.palabras_por_segundo: rápido'));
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
  const { ctx } = setup(async () => reelProposal, {}, { updates: [] });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana');
  const root = ctx.workspace.root;
  const videoOf = (id: string) => join(root, `bases/perfiles/${id}/${VIDEO}`);
  const skill = join(root, '.claude/skills/video-reel/SKILL.md');
  for (const id of [SQUAI.id, 'ana']) writeFileSync(videoOf(id), OLD_VIDEO);
  writeFileSync(skill, OLD_SKILL);

  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 115));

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

  revertWorkspaceUpdate(ctx, 115);
  assert.equal(readFileSync(videoOf('ana'), 'utf8'), OLD_VIDEO);
  assert.equal(readFileSync(skill, 'utf8'), OLD_SKILL);
});

test('un perfil nuevo sin copia nace con los valores vigentes en su sistema de video', async () => {
  const { ctx } = setup(async () => reelProposal);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana');
  const text = ctx.workspace.profile('ana').read('bases', VIDEO) ?? '';
  assert.match(text, /^duracion\.motion: 30 a 45$/m);
  assert.match(text, /^mezcla\.lufs: -14$/m);
  assert.doesNotMatch(text, /^guion\./m);
  assert.match(text, /# Sistema de video/);
});

test('sin el rango de duración del formato, la pieza se preproduce sin límite de duración', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return reelProposal;
  });
  editVideo(ctx, (text) => text.replace(/^duracion\.reel-grabado:.*\r?\n/m, ''));
  const item = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'reel', service: 'One' });
  lifecycle.requestRun(ctx, 'produce', item.id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'preproduccion');
  assert.equal(lifecycle.view(ctx, ctx.store.getItem(item.id) as Item).duration_range, null);
  assert.doesNotMatch(prompts[0], /Duración del formato/);
});
