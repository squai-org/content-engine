import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { revertWorkspaceUpdate, applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { setup } from './support.ts';

test('136 instala catálogo editable, limpia instrucciones y permite revertir', () => {
  const { ctx } = setup(async () => ({}));
  const files = ctx.workspace.profile('squai');
  const before = files.read('skills', 'video-reel');
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(update => update.number === 136));
  assert.ok(files.read('bases', 'personajes.md')?.includes('long-curly'));
  assert.doesNotMatch(files.read('skills', 'video-reel')!, /sofi|nico:|reel-marco/i);
  assert.doesNotMatch(files.read('skills', 'animador-reel')!, /sofi|MARCO\./i);
  revertWorkspaceUpdate(ctx, 136);
  assert.equal(files.read('skills', 'video-reel'), before);
});

test('personajes.md mal formado o con partes inexistentes no se guarda y queda la versión anterior', () => {
  const { ctx } = setup(async () => ({}));
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => [122, 130, 136].includes(update.number)));
  const files = ctx.workspace.profile('squai');
  const before = files.read('bases', 'personajes.md');
  assert.throws(() => files.write('bases', 'personajes.md', '- Sofi, pelo rizado', 'archivos'), /personajes\.md debe contener una lista JSON/);
  assert.throws(
    () => files.write('bases', 'personajes.md', JSON.stringify([{ id: 'ana', head: 'cresta', face: 'sonrisa', pose: 'busto-laptop' }]), 'archivos'),
    /ana: .*no existe la cabeza "cresta"/,
  );
  assert.equal(files.read('bases', 'personajes.md'), before);
  files.write('bases', 'personajes.md', JSON.stringify([{ id: 'ana', head: 'afro', face: 'sonrisa', pose: 'busto-laptop' }]), 'archivos');
  const svg = ctx.workspace.profile('squai').videoAsset('peeps/ana.svg')?.toString('utf8') ?? '';
  assert.match(svg, /data-pose="busto-laptop"/);
  assert.match(svg, /data-face="sonrisa"/);
});

