import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SISTEMA_DE_VIDEO } from '../src/server/domain.ts';
import { profileFiles } from '../src/server/initial-files.ts';
import { readValues } from '../src/server/valores.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { setup } from './support.ts';

test('132 conserva valores propios, instala los de ubicación en perfiles existentes y nuevos y se revierte', () => {
  const { ctx } = setup(async () => null);
  const path = join(ctx.workspace.root, 'bases/perfiles/squai/sistema-de-video.md');
  const before = readFileSync(path, 'utf8').replace(/^ubicacion\..*\r?\n/gm, '').replace(/^---\r?\n/, '---\nubicacion.cta_y: 1200\n');
  writeFileSync(path, before);
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(update => update.number === 132));
  const values = ctx.workspace.profile('squai').values(SISTEMA_DE_VIDEO);
  assert.equal(values.number('ubicacion.cta_y'), 1200);
  assert.equal(values.number('ubicacion.cta_segundos'), 1.5);
  const file = 'bases/perfiles/nuevo/sistema-de-video.md';
  const fresh = readValues(SISTEMA_DE_VIDEO, file, profileFiles('nuevo')[file]);
  assert.equal(fresh.number('ubicacion.cta_y'), 1290);
  assert.equal(fresh.number('ubicacion.botones_y'), 1100);
  revertWorkspaceUpdate(ctx, 132);
  assert.equal(readFileSync(path, 'utf8'), before);
});
