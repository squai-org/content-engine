import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { setup } from './support.ts';

test('130 instala biblioteca, catálogo y skill, y restaura la edición anterior al revertir', () => {
  const { ctx } = setup(async () => ({}));
  const files = ctx.workspace.profile('squai');
  files.write('templates', 'video-hyperframes.html', 'personalizada', 'archivos');
  files.write('skills', 'edicion-video', 'anterior', 'archivos');
  const before = files.read('bases', 'sistema-de-video.md')!;
  files.write('bases', 'sistema-de-video.md', before + '\nMi regla personalizada.\n', 'archivos');
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === 130));
  assert.equal(files.read('templates', 'video-hyperframes.html'), null);
  const updated = files.read('bases', 'sistema-de-video.md')!;
  assert.doesNotMatch(updated, /Una animación cada 5 a 8 segundos/);
  assert.match(updated, /Mi regla personalizada/);
  assert.equal(files.read('skills', 'edicion-video'), null);
  assert.match(files.read('templates', 'componentes.html')!, /<svg id="logo"/);
  assert.ok(files.read('skills', 'graficos-sobre-video'));
  assert.ok(files.videoCatalog().icons.length >= 451);
  assert.ok(files.videoCatalog().characters.length >= 189);
  assert.ok(files.videoAsset('fonts/gloria-hallelujah-latin-400-normal.woff2'));
  ctx.workspace.createProfile('nuevo');
  assert.ok(ctx.workspace.profile('nuevo').read('templates', 'componentes.html'));
  revertWorkspaceUpdate(ctx, 130);
  assert.equal(files.read('templates', 'video-hyperframes.html'), 'personalizada');
  assert.equal(files.read('skills', 'edicion-video'), 'anterior');
});

test('Skills permite agregar un SVG de línea y editar personajes del catálogo', () => {
  const { ctx } = setup(async () => ({}));
  const files = ctx.workspace.profile('squai');
  const svg = '<svg viewBox="0 0 24 24"><path fill="black" d="M1 1L2 2Z"/></svg>';
  files.write('skills', 'icono-nuevo.svg', svg, 'archivos');
  assert.ok(files.videoCatalog().icons.includes('nuevo'));
  assert.ok(files.list('skills').includes('personaje-peep-bust-2.svg'));
  assert.equal(files.videoAsset('icons/nuevo.svg')?.toString(), svg);
});
