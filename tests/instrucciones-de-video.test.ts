// Cómo se corrige un video y qué tapa la red se leen y se cambian en documentos. El código solo pasa los datos.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { assetText } from '../src/server/workspace-updates/assets.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { setup } from './support.ts';

const update = (...numbers: number[]) => WORKSPACE_UPDATES.filter(({ number }) => numbers.includes(number));

test('la actualización 286 escribe las instrucciones en la skill, el coordinador y DESIGN.md, una vez', () => {
  const { ctx } = setup(async () => null, {}, { updates: [131, 201] });
  const files = ctx.workspace.profile('squai');
  const general = ctx.workspace.files(null);
  general.write('skills', 'composicion-hyperframes', assetText('249-composicion-hyperframes.md'), 'archivos');
  files.write('bases', 'DESIGN.md', assetText('147-design-squai.md'), 'archivos');
  applyWorkspaceUpdates(ctx, update(286));
  applyWorkspaceUpdates(ctx, update(286));

  const skill = general.read('skills', 'composicion-hyperframes') as string;
  assert.ok(skill.startsWith(assetText('249-composicion-hyperframes.md').trimEnd()));
  for (const title of ['## El guion al corregir', '## Márgenes de la red']) assert.equal(skill.split(title).length, 2, title);
  assert.match(skill, /no para rehacerla/);
  const coordinator = general.read('agents', 'coordinador.md') as string;
  assert.equal(coordinator.split('## Ajustar un video que ya se hizo').length, 2);

  const design = files.read('bases', 'DESIGN.md') as string;
  assert.match(design, /\*\*Reel:\*\* 270px arriba, 672px abajo/);
  assert.match(design, /\*\*Story:\*\* 250px arriba, 340px abajo/);
  assert.match(design, /abajo: 672/);
  assert.doesNotMatch(design, /1420/);
  assert.match(files.read('bases', 'sistema-de-video.md') as string, /Son los de una story; los de un reel están en `DESIGN\.md`/);
});

test('lo que la persona cambió se queda como está', () => {
  const { ctx } = setup(async () => null, {}, { updates: [131, 201] });
  const files = ctx.workspace.profile('squai');
  const general = ctx.workspace.files(null);
  const skill = '# Mi skill\n\n## Márgenes de la red\n\nLos míos.\n';
  const design = '# Marca\n\nDeja libres 400px abajo.\n';
  general.write('skills', 'composicion-hyperframes', skill, 'archivos');
  files.write('bases', 'DESIGN.md', design, 'archivos');
  applyWorkspaceUpdates(ctx, update(286));
  assert.equal(files.read('bases', 'DESIGN.md'), design);
  const after = general.read('skills', 'composicion-hyperframes') as string;
  assert.ok(after.startsWith(skill.trimEnd()));
  assert.equal(after.split('## Márgenes de la red').length, 2);
});
