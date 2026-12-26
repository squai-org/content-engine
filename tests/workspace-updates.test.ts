import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createWorkspace } from '../src/server/workspace.ts';
import { applyWorkspaceUpdates, type WorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { createApp } from '../src/server/app.ts';
import { login, setup } from './support.ts';

test('el arranque aplica cada actualización una vez en orden numérico, también por perfil', () => {
  const { ctx } = setup(async () => ({}), {}, { updates: [] });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana');
  const updates: WorkspaceUpdate[] = [
    {
      number: 12, title: 'Completar',
      apply({ profiles, write, read }) {
        for (const { id } of profiles) {
          const path = `bases/perfiles/${id}/piloto.md`;
          write(path, read(path) + ' final');
        }
      },
    },
    {
      number: 2, title: 'Empezar',
      apply({ profiles, write }) {
        for (const { id } of profiles) write(`bases/perfiles/${id}/piloto.md`, 'Inicio');
      },
    },
  ];
  applyWorkspaceUpdates(ctx, updates);
  const workspace = createWorkspace(ctx.workspace.root);
  applyWorkspaceUpdates({ ...ctx, workspace }, updates);
  for (const id of ['squai', 'ana']) {
    const files = workspace.files(id);
    assert.equal(files.read('bases', 'piloto.md'), 'Inicio final');
    assert.deepEqual(files.versions('bases', 'piloto.md').map(v => [v.origin, v.update]), [
      ['actualizacion', 12], ['actualizacion', 2],
    ]);
  }
});

test('revertir un archivo nuevo eliminado más tarde igual registra su restauración a ausente', async () => {
  const { ctx } = setup(async () => ({}), {}, { updates: [] });
  applyWorkspaceUpdates(ctx, [
    { number: 10, title: 'Crear', apply: ({ write }) => write('.claude/agents/extra.md', 'Texto') },
  ]);
  ctx.workspace.profile('squai').remove('agents', 'extra.md');
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const response = await app.request('/api/workspace-updates/10/revert', { method: 'POST', headers });
  assert.equal(response.status, 200);
  const [latest] = ctx.workspace.profile('squai').versions('agents', 'extra.md');
  assert.equal(latest.deleted, true);
  assert.equal(latest.origin, 'restauracion');
  assert.equal(latest.update, 10);
});

test('detecta una edición directa posterior al cambio automático y guarda los bytes reales previos', () => {
  const { ctx } = setup(async () => ({}), {}, { updates: [] });
  const path = '.claude/agents/prueba.md';
  applyWorkspaceUpdates(ctx, [{ number: 8, title: 'Inicial', apply: ({ write }) => write(path, 'Automático') }]);
  writeFileSync(join(ctx.workspace.root, path), 'Edición externa');
  applyWorkspaceUpdates(ctx, [{ number: 9, title: 'Cambio', apply: ({ write }) => write(path, 'Nuevo') }]);
  assert.deepEqual(ctx.store.listWorkspaceUpdates()[0].manual, [path]);
  const [, previous] = ctx.workspace.profile('squai').versions('agents', 'prueba.md');
  assert.equal(ctx.workspace.profile('squai').version('agents', 'prueba.md', previous.id)?.content, 'Edición externa');
});

test('dos actualizaciones con el mismo número fallan antes de aplicar la primera', () => {
  const { ctx } = setup(async () => ({}), {}, { updates: [] });
  const update: WorkspaceUpdate = {
    number: 7, title: 'Duplicada', apply: ({ write }) => write('.claude/agents/extra.md', 'Texto'),
  };
  assert.throws(() => applyWorkspaceUpdates(ctx, [update, update]), /número.*7/i);
  assert.equal(ctx.workspace.profile('squai').read('agents', 'extra.md'), null);
  assert.deepEqual(ctx.store.listWorkspaceUpdates(), []);
});

test('las rutas de una actualización pertenecen al workspace y no pueden cambiar el historial directamente', () => {
  const { ctx } = setup(async () => ({}), {}, { updates: [] });
  for (const path of ['../fuera.md', '.versiones/interno', 'bases/../agente.md']) {
    assert.throws(() => applyWorkspaceUpdates(ctx, [
      { number: 9, title: 'Ruta inválida', apply: ({ read }) => { read(path); } },
    ]), /Ruta inválida/);
  }
});

test('ante un fallo parcial el arranque registra el error, deshace archivos e historial y permite reintentar', () => {
  const { ctx } = setup(async () => ({}), {}, { updates: [] });
  const { workspace, store } = ctx;
  workspace.profile('squai').write('bases', 'uno.md', 'Antes', 'archivos');
  const update: WorkspaceUpdate = {
    number: 5, title: 'Incompleta',
    apply({ write }) {
      write('bases/perfiles/squai/uno.md', 'Después');
      write('assets/nuevo.svg', '<svg/>');
      throw new Error('Falta el audio');
    },
  };
  assert.throws(() => applyWorkspaceUpdates(ctx, [update]), /Falta el audio/);
  assert.equal(workspace.profile('squai').read('bases', 'uno.md'), 'Antes');
  assert.deepEqual(workspace.profile('squai').versions('bases', 'uno.md').map(v => v.origin), ['archivos']);
  assert.equal(existsSync(join(workspace.root, 'assets/nuevo.svg')), false);
  assert.deepEqual(store.listWorkspaceUpdates(), []);
  assert.ok(store.listLogs().some(log => log.level === 'error' && /5.*Falta el audio/.test(log.message)));
  applyWorkspaceUpdates(ctx, [{ ...update, apply: ({ write }) => write('bases/perfiles/squai/uno.md', 'Bien') }]);
  assert.equal(workspace.profile('squai').read('bases', 'uno.md'), 'Bien');
});

test('revertir desde Archivos recupera incluso binarios, borrados y archivos sin versión retenida', async () => {
  const { ctx } = setup(async () => ({}), { VERSIONES_POR_ARCHIVO: '1' });
  const { workspace } = ctx;
  const asset = join(workspace.root, 'antes.wav');
  const original = Buffer.from([0, 255, 128, 13]);
  writeFileSync(asset, original);
  workspace.profile('squai').write('agents', 'uno.md', 'A', 'archivos');
  workspace.profile('squai').write('bases', 'dos.md', 'B', 'archivos');
  const updates: WorkspaceUpdate[] = [{
    number: 4, title: 'Cambios',
    apply({ write, remove }) {
      write('antes.wav', Buffer.from([255, 0, 1]));
      write('.claude/agents/uno.md', 'C');
      remove('bases/perfiles/squai/dos.md');
      write('.claude/skills/tres/SKILL.md', 'D');
    },
  }];
  applyWorkspaceUpdates(ctx, updates);
  assert.deepEqual(readFileSync(asset), Buffer.from([255, 0, 1]));
  workspace.profile('squai').write('agents', 'uno.md', 'Posterior', 'archivos');
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const revert = () => app.request('/api/workspace-updates/4/revert', { method: 'POST', headers });
  assert.equal((await revert()).status, 200);
  assert.equal((await revert()).status, 409);
  applyWorkspaceUpdates(ctx, updates);
  assert.deepEqual(readFileSync(asset), original);
  assert.equal(workspace.profile('squai').read('agents', 'uno.md'), 'A');
  assert.equal(workspace.profile('squai').read('bases', 'dos.md'), 'B');
  assert.equal(workspace.profile('squai').read('skills', 'tres'), null);
  assert.ok(workspace.profile('squai').versions('skills', 'tres')[0].deleted);
  for (const version of [workspace.profile('squai').versions('agents', 'uno.md')[0], workspace.profile('squai').versions('bases', 'dos.md')[0], workspace.profile('squai').versions('skills', 'tres')[0]]) {
    assert.equal(version.origin, 'restauracion');
    assert.equal(version.update, 4);
  }
});

test('un borrado numerado conserva el contenido previo y persiste al reiniciar aunque sea archivo inicial', () => {
  const { ctx } = setup(async () => ({}), {}, { updates: [] });
  const before = ctx.workspace.profile('squai').read('agents', 'planner.md');
  assert.ok(before);
  applyWorkspaceUpdates(ctx, [
    { number: 3, title: 'Retirar', apply: ({ remove }) => remove('.claude/agents/planner.md') },
  ]);
  const workspace = createWorkspace(ctx.workspace.root);
  assert.equal(workspace.profile('squai').read('agents', 'planner.md'), null);
  const [removed, previous] = workspace.profile('squai').versions('agents', 'planner.md');
  assert.equal(removed.deleted, true);
  assert.equal(removed.origin, 'actualizacion');
  assert.equal(removed.update, 3);
  assert.ok(workspace.profile('squai').restore('agents', 'planner.md', previous.id));
  assert.equal(workspace.profile('squai').read('agents', 'planner.md'), before);
});

test('Archivos avisa qué sobrescribió y conserva la versión manual hasta después de otra actualización', async () => {
  const { ctx } = setup(async () => ({}), {}, { updates: [] });
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const path = '.claude/skills/nueva/SKILL.md';
  ctx.workspace.profile('squai').write('skills', 'nueva', 'Manual', 'archivos');
  applyWorkspaceUpdates(ctx, [
    { number: 1, title: 'Skill', apply: ({ write }) => write(path, 'Nueva') },
    { number: 2, title: 'Ajuste', apply: ({ write }) => write(path, 'Otra') },
  ]);
  assert.equal(ctx.workspace.profile('squai').read('skills', 'nueva'), 'Otra');
  assert.equal(ctx.workspace.profile('squai').version('skills', 'nueva', 1)?.content, 'Manual');
  const response = await app.request('/api/workspace-updates', { headers });
  assert.equal(response.status, 200);
  const updates = await response.json();
  assert.deepEqual(updates.map((u: { number: number; manual: string[] }) => [u.number, u.manual]), [[2, []], [1, [path]]]);
});
