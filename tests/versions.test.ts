import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { diffLines, type DiffLine, type FileVersion } from '../src/server/domain.ts';
import { createWorkspace, syncSeed } from '../src/server/workspace.ts';
import { login, setup } from './support.ts';

async function client(env: Record<string, string> = {}) {
  const harness = setup(async () => ({}), env);
  const app = createApp(harness.ctx);
  const headers = { cookie: await login(app) };
  const call = async <T>(path: string, method = 'GET', body?: unknown) => {
    const response = await app.request(`/api/files${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: (await response.json()) as T };
  };
  const write = (path: string, content: string) => call(path, 'PUT', { content });
  return { ...harness, call, write };
}

test('cada escritura desde Archivos deja una versión con hora y origen', async () => {
  const { call, write, clock } = await client();
  clock.set('2026-12-01T10:00:00Z');
  await write('/bases/nueva.md', 'uno\n');
  clock.set('2026-12-02T10:00:00Z');
  await write('/bases/nueva.md', 'uno\ndos\n');

  const { data } = await call<FileVersion[]>('/bases/nueva.md/versions');
  assert.deepEqual(
    data.map(({ at, origin }) => ({ at, origin })),
    [
      { at: '2026-12-02T10:00:00.000Z', origin: 'archivos' },
      { at: '2026-12-01T10:00:00.000Z', origin: 'archivos' },
    ],
  );

  // Guardar sin cambios no agrega una versión.
  await write('/bases/nueva.md', 'uno\ndos\n');
  assert.equal((await call<FileVersion[]>('/bases/nueva.md/versions')).data.length, 2);
});

test('se comparan dos versiones y se restaura una anterior', async () => {
  const { call, write, ctx } = await client();
  await write('/agents/nuevo.md', 'a\nb\nc\n');
  await write('/agents/nuevo.md', 'a\nB\nc\n');
  const [newer, older] = (await call<FileVersion[]>('/agents/nuevo.md/versions')).data;

  const diff = await call<DiffLine[]>(`/agents/nuevo.md/diff?from=${older.id}&to=${newer.id}`);
  assert.deepEqual(diff.data, [
    { op: 'same', text: 'a' },
    { op: 'remove', text: 'b' },
    { op: 'add', text: 'B' },
    { op: 'same', text: 'c' },
    { op: 'same', text: '' },
  ]);
  assert.equal((await call(`/agents/nuevo.md/versions/${older.id}`)).status, 200);
  assert.equal((await call('/agents/nuevo.md/versions/999')).status, 404);
  assert.equal((await call(`/agents/nuevo.md/diff?from=${older.id}&to=999`)).status, 404);

  assert.equal((await call(`/agents/nuevo.md/versions/${older.id}/restore`, 'POST')).status, 200);
  assert.equal(ctx.workspace.read('agents', 'nuevo.md'), 'a\nb\nc\n');
  const after = (await call<FileVersion[]>('/agents/nuevo.md/versions')).data;
  assert.deepEqual(after.map((version) => version.origin), ['restauracion', 'archivos', 'archivos']);
});

test('un archivo sin historial guarda su contenido previo antes del primer cambio', async () => {
  const { call, write, ctx } = await client();
  mkdirSync(join(ctx.workspace.root, 'bases'), { recursive: true });
  writeFileSync(join(ctx.workspace.root, 'bases/vieja.md'), 'previo\n');
  await write('/bases/vieja.md', 'nuevo\n');
  const versions = (await call<FileVersion[]>('/bases/vieja.md/versions')).data;
  assert.deepEqual(versions.map((version) => version.origin), ['archivos', 'previa']);
  const previous = await call<{ content: string }>(`/bases/vieja.md/versions/${versions[1].id}`);
  assert.equal(previous.data.content, 'previo\n');
});

test('los aprendizajes y la semilla también dejan versión', () => {
  const base = mkdtempSync(join(tmpdir(), 'versiones-'));
  const seed = join(base, 'seed');
  const root = join(base, 'workspace');
  mkdirSync(join(seed, 'bases'), { recursive: true });
  writeFileSync(join(seed, 'bases/a.md'), 'a1');
  let now = new Date('2026-12-01T00:00:00Z');
  const versioning = { now: () => now, keep: 10 };
  const workspace = createWorkspace(root, seed, versioning);

  now = new Date('2026-12-02T00:00:00Z');
  writeFileSync(join(seed, 'bases/a.md'), 'a2');
  assert.deepEqual(syncSeed(root, seed, versioning), ['bases/a.md']);
  assert.deepEqual(
    workspace.versions('bases', 'a.md').map(({ at, origin }) => ({ at, origin })),
    [
      { at: '2026-12-02T00:00:00.000Z', origin: 'semilla' },
      { at: '2026-12-01T00:00:00.000Z', origin: 'semilla' },
    ],
  );

  workspace.appendLearning('Evitar la palabra revolución.');
  assert.equal(workspace.versions('bases', 'aprendizajes.md')[0].origin, 'aprendizaje');
  assert.match(readFileSync(join(root, 'bases/aprendizajes.md'), 'utf8'), /- Evitar la palabra revolución\.\n$/);
});

test('la retención borra las versiones más viejas al pasar el límite', async () => {
  const { call, write, ctx } = await client({ VERSIONES_POR_ARCHIVO: '3' });
  assert.equal(ctx.config.versionsKept, 3);
  for (const n of [1, 2, 3, 4, 5]) await write('/bases/limite.md', `v${n}`);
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
