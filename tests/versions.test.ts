import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { diffLines, type FileVersion } from '../src/server/domain.ts';
import { createWorkspace, type Kind } from '../src/server/workspace.ts';
import { login, setup } from './support.ts';

async function client(env: Record<string, string> = {}) {
  const harness = setup(async () => ({}), env);
  const app = createApp(harness.ctx);
  const headers = { cookie: await login(app) };
  const call = async <T>(path: string) => {
    const response = await app.request(`/api/files${path}?profile=squai`, { headers });
    return { status: response.status, data: (await response.json()) as T };
  };
  const write = (path: string, content: string) => {
    const [, kind, name] = path.split('/');
    harness.ctx.workspace.files('squai', true).write(kind as Kind, name, content, 'chat');
  };
  return { ...harness, call, write };
}

test('cada cambio deja una versión con hora y origen', async () => {
  const { call, write, clock } = await client();
  clock.set('2026-12-01T10:00:00Z');
  write('/bases/nueva.md', 'uno\n');
  clock.set('2026-12-02T10:00:00Z');
  write('/bases/nueva.md', 'uno\ndos\n');

  const { data } = await call<FileVersion[]>('/bases/nueva.md/versions');
  assert.deepEqual(
    data.map(({ at, origin }) => ({ at, origin })),
    [
      { at: '2026-12-02T10:00:00.000Z', origin: 'chat' },
      { at: '2026-12-01T10:00:00.000Z', origin: 'chat' },
    ],
  );

  // Guardar sin cambios no agrega una versión.
  write('/bases/nueva.md', 'uno\ndos\n');
  assert.equal((await call<FileVersion[]>('/bases/nueva.md/versions')).data.length, 2);
});

test('una versión que no existe se dice, sin romper', async () => {
  const { call, write } = await client();
  write('/bases/nueva.md', 'uno\n');
  assert.equal((await call('/bases/nueva.md/versions/999')).status, 404);
});

test('un archivo sin historial guarda su contenido previo antes del primer cambio', async () => {
  const { call, write, ctx } = await client();
  mkdirSync(join(ctx.workspace.root, 'bases/perfiles/squai'), { recursive: true });
  writeFileSync(join(ctx.workspace.root, 'bases/perfiles/squai/vieja.md'), 'previo\n');
  write('/bases/vieja.md', 'nuevo\n');
  const versions = (await call<FileVersion[]>('/bases/vieja.md/versions')).data;
  assert.deepEqual(versions.map((version) => version.origin), ['chat', 'previa']);
  const previous = await call<{ content: string }>(`/bases/vieja.md/versions/${versions[1].id}`);
  assert.equal(previous.data.content, 'previo\n');
});

test('un archivo inicial deja versión', () => {
  const root = mkdtempSync(join(tmpdir(), 'versiones-'));
  const workspace = createWorkspace(root, { now: () => new Date('2026-12-01T00:00:00Z'), keep: 10 });
  assert.deepEqual(
    workspace.profile('squai').versions('bases', 'estrategia.md').map(({ at, origin }) => ({ at, origin })),
    [{ at: '2026-12-01T00:00:00.000Z', origin: 'inicial' }],
  );
});

test('la retención borra las versiones más viejas al pasar el límite', async () => {
  const { call, write, ctx } = await client({ VERSIONES_POR_ARCHIVO: '3' });
  assert.equal(ctx.config.versionsKept, 3);
  for (const n of [1, 2, 3, 4, 5]) write('/bases/limite.md', `v${n}`);
  const versions = (await call<FileVersion[]>('/bases/limite.md/versions')).data;
  assert.equal(versions.length, 3);
  const contents = await Promise.all(
    versions.map(async (version) => (await call<{ content: string }>(`/bases/limite.md/versions/${version.id}`)).data.content),
  );
  assert.deepEqual(contents, ['v5', 'v4', 'v3']);
});

test('diferencia por líneas', () => {
  assert.deepEqual(diffLines('', ''), [{ op: 'same', text: '' }]);
  assert.deepEqual(diffLines('x\ny', 'y\nz'), [
    { op: 'remove', text: 'x' },
    { op: 'same', text: 'y' },
    { op: 'add', text: 'z' },
  ]);
});
