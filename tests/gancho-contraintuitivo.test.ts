import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { assetText } from '../src/server/workspace-updates/assets.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { setup } from './support.ts';

const update = WORKSPACE_UPDATES.filter(({ number }) => number === 310);
const TITLE = '## Gancho contraintuitivo';

function scene(t: TestContext) {
  const { ctx } = setup(async () => null);
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  return { ctx, general: ctx.workspace.files(null) };
}

test('la actualización 310 añade el gancho a la skill de edición, una vez', (t) => {
  const { ctx, general } = scene(t);
  const before = assetText('268-edicion-youtube.md');
  general.write('skills', 'edicion-youtube', before, 'archivos');
  applyWorkspaceUpdates(ctx, update);
  applyWorkspaceUpdates(ctx, update);
  const skill = general.read('skills', 'edicion-youtube') as string;
  assert.ok(skill.startsWith(before.trimEnd()));
  assert.equal(skill.split(TITLE).length, 2);
});

test('una sección de gancho que escribió la persona se queda como está', (t) => {
  const { ctx, general } = scene(t);
  const own = assetText('268-edicion-youtube.md') + '\n' + TITLE + '\n\nEl mío.\n';
  general.write('skills', 'edicion-youtube', own, 'archivos');
  applyWorkspaceUpdates(ctx, update);
  assert.equal(general.read('skills', 'edicion-youtube'), own);
});

test('sin la skill de edición no crea nada', (t) => {
  const { ctx } = scene(t);
  applyWorkspaceUpdates(ctx, update);
  assert.equal(existsSync(join(ctx.workspace.root, '.claude/skills/edicion-youtube/SKILL.md')), false);
});
