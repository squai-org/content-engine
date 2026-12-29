import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { videoComponents } from '../src/server/initial-files.ts';
import { setup } from './support.ts';

test('143 retira solo el HTML de fábrica y conserva el motor personalizado y su historial', () => {
  const { ctx } = setup(async () => ({}));
  const { workspace, store } = ctx;
  store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  workspace.createProfile('ana');
  const ana = workspace.profile('ana');
  const custom = videoComponents('ana') + '\n<!-- mi gráfico -->';
  ana.write('templates', 'componentes.html', custom, 'archivos');
  const history = ana.versions('templates', 'componentes.html');
  const squai = workspace.profile('squai');
  squai.write('templates', 'componentes.html', videoComponents('squai'), 'archivos');
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(update => update.number === 143));
  assert.equal(squai.read('templates', 'componentes.html'), null);
  assert.equal(ana.read('templates', 'componentes.html'), custom);
  assert.deepEqual(ana.versions('templates', 'componentes.html'), history);
  assert.deepEqual(ana.templatesFor({ format: 'reel', footage: true }), []);
  revertWorkspaceUpdate(ctx, 143);
  assert.equal(squai.read('templates', 'componentes.html'), videoComponents('squai'));
});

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
  assert.ok(files.videoAsset('fonts/gloria-hallelujah-latin-400-normal.woff2'));
  ctx.workspace.createProfile('nuevo');
  assert.deepEqual(ctx.workspace.profile('nuevo').list('templates'), ['tokens.css']);
  revertWorkspaceUpdate(ctx, 130);
  assert.equal(files.read('templates', 'video-hyperframes.html'), 'personalizada');
  assert.equal(files.read('skills', 'edicion-video'), 'anterior');
});

test('Skills permite agregar un SVG de línea y editar personajes del catálogo', () => {
  const { ctx } = setup(async () => ({}));
  const files = ctx.workspace.profile('squai');
  const svg = '<svg viewBox="0 0 24 24"><path fill="black" d="M1 1L2 2Z"/></svg>';
  files.write('skills', 'icono-nuevo.svg', svg, 'archivos');
  assert.ok(files.list('skills').includes('personaje-peep-bust-2.svg'));
  assert.equal(files.videoAsset('icons/nuevo.svg')?.toString(), svg);
});

test('Borrar un dibujo borra solo su SVG, no la carpeta de iconos o personajes', () => {
  const { ctx } = setup(async () => ({}));
  const files = ctx.workspace.profile('squai');
  const svg = '<svg viewBox="0 0 24 24"><path fill="black" d="M1 1L2 2Z"/></svg>';
  files.write('skills', 'icono-uno.svg', svg, 'archivos');
  files.write('skills', 'icono-dos.svg', svg, 'archivos');
  files.remove('skills', 'icono-uno.svg');
  assert.equal(files.videoAsset('icons/uno.svg'), null);
  assert.equal(files.videoAsset('icons/dos.svg')?.toString(), svg);
  files.remove('skills', 'personaje-peep-bust-2.svg');
  assert.ok(!files.list('skills').includes('personaje-peep-bust-2.svg'));
  assert.ok(files.list('skills').some(name => name.startsWith('personaje-')));
});

test('138 corrige la lectura del video ausente en la biblioteca de cada perfil sin tocar su código propio', () => {
  const { ctx } = setup(async () => ({}));
  const broken = 'if (!document.getElementById("footage").getAttribute("src")) document.getElementById("footage").remove();';
  const fixed = 'const footage = document.getElementById("footage");\nif (footage && !footage.getAttribute("src")) footage.remove();';
  const files = ctx.workspace.profile('squai');
  const custom = files.read('templates', 'componentes.html')!.replace('</body>', '<!-- mi gráfico -->\n</body>');
  assert.ok(custom.includes(broken));
  files.write('templates', 'componentes.html', custom, 'archivos');
  ctx.workspace.createProfile('editado');
  const edited = ctx.workspace.profile('editado');
  const own = custom.replace(broken, 'if (!DATA.footage) document.getElementById("footage")?.remove();');
  edited.write('templates', 'componentes.html', own, 'archivos');

  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === 138));
  assert.equal(files.read('templates', 'componentes.html'), custom.replace(broken, fixed.replace('\n', custom.includes('\r\n') ? '\r\n' : '\n')), 'conserva sus saltos de línea');
  assert.equal(edited.read('templates', 'componentes.html'), own, 'una línea ya cambiada por el perfil se respeta');
  revertWorkspaceUpdate(ctx, 138);
  assert.equal(files.read('templates', 'componentes.html'), custom);
});
