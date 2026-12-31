import assert from 'node:assert/strict';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { FileVersion, Planning, Profile } from '../src/server/domain.ts';
import { INITIAL_PLANNING } from '../src/server/workspace-updates/117-planificacion-y-taxonomia.ts';
import { login, proposal, setup } from './support.ts';

/** Los archivos bajo `dir` (ruta con '/'), recorriendo subcarpetas. */
function filesIn(root: string, dir = ''): string[] {
  return readdirSync(join(root, dir)).flatMap((entry) => {
    const path = dir ? `${dir}/${entry}` : entry;
    return statSync(join(root, path)).isDirectory() ? filesIn(root, path) : [path];
  });
}

async function client() {
  const harness = setup(async () => proposal);
  const app = createApp(harness.ctx);
  const headers = { cookie: await login(app) };
  const call = async <T>(path: string, method = 'GET', body?: unknown) => {
    const response = await app.request(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: (await response.json()) as T };
  };
  return { ...harness, call };
}

test('crear un perfil por la API crea su carpeta solo con los archivos mínimos y lo lista en Perfiles', async () => {
  const { call, ctx } = await client();

  const created = await call<Profile>('/profiles', 'POST', { name: 'José Rico', type: 'persona' });
  assert.equal(created.status, 201);
  assert.deepEqual(created.data, { id: 'jose-rico', name: 'José Rico', type: 'persona', avatar: '', active: false });

  const listed = await call<Profile[]>('/profiles');
  assert.deepEqual(listed.data.map((profile) => profile.id), ['jose-rico', 'squai']);
  assert.deepEqual((await call<Profile>('/profiles/jose-rico')).data, created.data);

  // Sin estrategia (es opcional) ni servicios (es persona); sin contenido de relleno.
  assert.deepEqual(filesIn(join(ctx.workspace.root, 'bases/perfiles/jose-rico')).sort(), [
    'DESIGN.md',
    'ficha.md',
    'icp.md',
    'research.md',
    'sistema-de-diseno.md',
    'sistema-de-video.md',
    'skills/copy-linkedin/SKILL.md',
    'skills/criterios-de-pieza/SKILL.md',
    'skills/investigacion-semanal/SKILL.md',
    'skills/llamada-a-la-accion/SKILL.md',
    'skills/rendimiento/SKILL.md',
    'skills/revision-de-copy/SKILL.md',
    'skills/revision-visual/SKILL.md',
    'templates/tokens.css',
    'voz-y-tono.md',
  ]);
});

test('copiar la configuración de otro perfil deja copias independientes, cada una con su versión de origen', async () => {
  const { ctx, call } = await client();
  ctx.workspace.files('squai', true).write('templates', 'editorial.html', '<html>editorial v1</html>', 'archivos');
  ctx.workspace.files('squai', true).write('templates', 'editorial.html', '<html>editorial v2</html>', 'archivos');
  const [original] = (await call<FileVersion[]>('/files/templates/editorial.html/versions?profile=squai')).data;

  const created = await call<Profile>('/profiles', 'POST', { name: 'Otra Empresa', type: 'empresa', copyFrom: 'squai' });
  assert.equal(created.status, 201);

  // Templates con sus tokens, sistema de diseño y skills de sus templates llegan al perfil nuevo.
  const templates = (await call<string[]>('/files/templates?profile=otra-empresa')).data;
  assert.ok(templates.includes('editorial.html') && templates.includes('tokens.css'), templates.join());
  assert.ok((await call<string[]>('/files/skills?profile=otra-empresa')).data.includes('carrusel-squai'));
  const design = async (profile: string) => (await call<{ content: string }>(`/files/bases/sistema-de-diseno.md?profile=${profile}`)).data.content;
  assert.equal(await design('otra-empresa'), await design('squai'));

  const versions = (await call<FileVersion[]>('/files/templates/editorial.html/versions?profile=otra-empresa')).data;
  assert.deepEqual(
    versions.map(({ origin, source }) => ({ origin, source })),
    [{ origin: 'copia', source: { profile: 'squai', version: original.id } }],
  );

  // Editar la copia no cambia el original, ni al revés.
  ctx.workspace.files('otra-empresa', true).write('templates', 'editorial.html', '<html>de otra</html>', 'archivos');
  ctx.workspace.files('otra-empresa', true).write('skills', 'carrusel-squai', '# Carrusel de otra\n', 'archivos');
  const content = async (path: string) => (await call<{ content: string }>(path)).data.content;
  assert.equal(await content('/files/templates/editorial.html?profile=squai'), '<html>editorial v2</html>');
  assert.doesNotMatch(await content('/files/skills/carrusel-squai?profile=squai'), /de otra/);
  ctx.workspace.files('squai', true).write('templates', 'editorial.html', '<html>editorial v3</html>', 'archivos');
  assert.equal(await content('/files/templates/editorial.html?profile=otra-empresa'), '<html>de otra</html>');
  assert.equal((await call<FileVersion[]>('/files/templates/editorial.html/versions?profile=otra-empresa')).data.length, 2);
});

test('un perfil sin estrategia se muestra sin error, la suya no toca la de otro y uno de persona no ofrece servicios', async () => {
  const { ctx, call } = await client();
  await call('/profiles', 'POST', { name: 'Ana', type: 'persona' });

  // Sin estrategia: la API responde que no existe, sin romper.
  const strategy = '/files/bases/estrategia.md';
  assert.equal((await call(`${strategy}?profile=ana`)).status, 404);
  assert.ok(!(await call<string[]>('/files/bases?profile=ana')).data.includes('estrategia.md'));

  ctx.workspace.files('ana', true).write('bases', 'estrategia.md', '# Estrategia de Ana\n', 'chat');
  assert.equal((await call<{ content: string }>(`${strategy}?profile=ana`)).data.content, '# Estrategia de Ana\n');
  assert.notEqual((await call<{ content: string }>(`${strategy}?profile=squai`)).data.content, '# Estrategia de Ana\n');

  const services = await call<{ error: string }>('/files/servicios?profile=ana');
  assert.equal(services.status, 400);
  assert.match(services.data.error, /persona no ofrece servicios/);
  assert.equal((await call('/files/servicios?profile=squai')).status, 200);
});

test('el asistente rechaza un nombre repetido, un tipo desconocido o copiar de un perfil que no existe', async () => {
  const { call } = await client();
  assert.equal((await call('/profiles', 'POST', { name: 'SQUAI', type: 'empresa' })).status, 409);
  assert.equal((await call('/profiles', 'POST', { name: 'Nueva', type: 'marca' })).status, 400);
  assert.equal((await call('/profiles', 'POST', { name: '  ', type: 'empresa' })).status, 400);
  assert.equal((await call('/profiles', 'POST', { name: 'Nueva', type: 'empresa', copyFrom: '../squai' })).status, 400);
  assert.equal((await call('/profiles/nadie')).status, 404);
  assert.equal((await call('/files/bases?profile=nadie')).status, 404);
  assert.deepEqual((await call<Profile[]>('/profiles')).data.map((profile) => profile.id), ['squai']);
});

test('un perfil creado por el asistente nace sin listas editoriales y con la planificación inicial, aunque copie de squai', async () => {
  const { call, ctx } = await client();
  writeFileSync(join(ctx.workspace.root, 'bases/perfiles/squai/taxonomia.json'), JSON.stringify({ pillars: ['Anti-humo'] }));
  assert.equal((await call('/profiles', 'POST', { name: 'Acme', type: 'empresa', copyFrom: 'squai' })).status, 201);
  assert.ok(!filesIn(join(ctx.workspace.root, 'bases/perfiles/acme')).includes('taxonomia.json'));
  assert.deepEqual((await call<{ services: string[] }>('/aprendizajes?profile=acme')).data.services, []);
  assert.deepEqual((await call<Planning>('/profiles/acme/planning')).data, INITIAL_PLANNING);
});
