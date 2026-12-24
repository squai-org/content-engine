import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { LibraryEntry } from '../src/server/domain.ts';
import { login, setup } from './support.ts';

/** Dos perfiles con datos distintos: Squai con estrategia y Lago recién creado. */
async function library(t: TestContext) {
  const { ctx } = setup(async () => { throw new Error('No corresponde llamar a Claude'); });
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  const app = createApp(ctx);
  const cookie = await login(app);
  const request = (path: string, body?: unknown, method = 'POST') => app.request(path, {
    method: body === undefined ? 'GET' : method, headers: { cookie },
    body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
  });
  assert.equal((await request('/api/profiles', { name: 'Lago', type: 'persona' })).status, 201);
  const list = async (scope: string) => {
    const response = await request(`/api/library?scope=${scope}`);
    assert.equal(response.status, 200);
    return (await response.json()) as LibraryEntry[];
  };
  return { ctx, request, list };
}

const find = (entries: LibraryEntry[], section: LibraryEntry['section'], title: string) =>
  entries.find((entry) => entry.section === section && entry.title === title);

test('la estrategia se localiza en Recursos de cada perfil, exista o no', async (t) => {
  const { request, list } = await library(t);
  await request('/api/files/bases/estrategia.md?profile=squai', { content: '# Estrategia\n\nVersión nueva.\n' }, 'PUT');

  const squai = find(await list('squai'), 'recursos', 'Estrategia');
  assert.deepEqual(squai?.open, { type: 'file', kind: 'bases', name: 'estrategia.md' });
  assert.equal(squai?.owner, 'perfil');

  const lago = await list('lago');
  assert.equal(find(lago, 'recursos', 'Estrategia')?.open, null);
  assert.equal(lago.filter((entry) => entry.title === 'Estrategia').length, 1);
});

test('Marca reúne la identidad, las guías, los templates y los logos solo del perfil', async (t) => {
  const { ctx, list } = await library(t);
  ctx.workspace.profile('squai').write('templates', 'solo-squai.html', '<p></p>', 'archivos');
  const lago = await list('lago');

  for (const title of ['Identidad', 'Voz y tono', 'Guía de diseño', 'Marca de video']) {
    assert.ok(find(lago, 'marca', title), title);
  }
  assert.equal(find(lago, 'marca', 'solo-squai'), undefined);
  assert.ok(find(await list('squai'), 'marca', 'solo-squai'));
  assert.equal((await list('general')).filter((entry) => entry.section === 'marca').length, 0);
});

test('Recursos y Skills distinguen lo General de lo del perfil y no cruzan perfiles', async (t) => {
  const { ctx, request, list } = await library(t);
  const upload = (name: string) => {
    const form = new FormData();
    form.set('kind', 'svg');
    form.set('files', new Blob([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg>`]), name);
    return form;
  };
  assert.equal((await request('/api/resources', upload('comun.svg'))).status, 201);
  assert.equal((await request('/api/profiles/lago/resources', upload('propio.svg'))).status, 201);
  ctx.workspace.files('lago', true).write('skills', 'voz-lago', '---\nname: voz-lago\ndescription: Cómo habla Lago.\n---\n', 'archivos');

  const lago = await list('lago');
  assert.equal(find(lago, 'recursos', 'comun.svg')?.owner, 'general');
  assert.equal(find(lago, 'recursos', 'propio.svg')?.owner, 'perfil');
  assert.equal(find(lago, 'skills', 'voz-lago')?.owner, 'perfil');
  assert.equal(find(lago, 'skills', 'voz-lago')?.detail, 'Cómo habla Lago.');

  for (const scope of ['squai', 'general']) {
    const other = await list(scope);
    assert.equal(find(other, 'recursos', 'propio.svg'), undefined, scope);
    assert.equal(find(other, 'skills', 'voz-lago'), undefined, scope);
    assert.equal(find(other, 'recursos', 'comun.svg')?.owner, 'general', scope);
  }

  // El enlace de cada recurso se abre tal cual.
  for (const title of ['comun.svg', 'propio.svg']) {
    const open = find(lago, 'recursos', title)!.open as { url: string };
    assert.equal((await request(`/api${open.url}`)).status, 200, title);
  }
});

test('Memoria trae los aprendizajes vigentes que llegan al perfil y Rutinas las automatizaciones', async (t) => {
  const { ctx, list } = await library(t);
  const learn = (text: string, profiles: string[], status: 'aprobado' | 'pendiente' = 'aprobado') =>
    ctx.store.addLearning({ text, profiles, status, scope: { kind: 'global', value: '' }, item_id: null });
  learn('Sin promesas.', []);
  learn('Lago usa frases cortas.', ['lago']);
  learn('Aún sin revisar.', ['lago'], 'pendiente');

  const memory = async (scope: string) =>
    (await list(scope)).filter((entry) => entry.section === 'memoria').map((entry) => `${entry.owner}: ${entry.title}`).sort();
  assert.deepEqual(await memory('lago'), ['general: Sin promesas.', 'perfil: Lago usa frases cortas.']);
  assert.deepEqual(await memory('general'), ['general: Sin promesas.']);
  assert.ok((await memory('squai')).every((line) => !line.includes('Lago') && !line.includes('sin revisar')));

  const routines = (await list('lago')).filter((entry) => entry.section === 'rutinas');
  assert.equal(routines.length, ctx.store.listHooks().length);
  assert.ok(routines.every((entry) => entry.owner === 'general' && entry.open?.type === 'routine'));
});

test('un ámbito que no existe no lista nada', async (t) => {
  const { request } = await library(t);
  assert.equal((await request('/api/library?scope=nadie')).status, 404);
});
