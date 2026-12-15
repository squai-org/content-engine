import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { type FileVersion, type Planning, type Profile, type Taxonomy } from '../src/server/domain.ts';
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
    'ficha.md',
    'icp.md',
    'personajes.md',
    'research.md',
    'sistema-de-diseno.md',
    'sistema-de-video.md',
    'templates/componentes.html',
    'templates/reel-marco.html',
    'voz-y-tono.md',
  ]);
});

test('copiar la configuración de otro perfil deja copias independientes, cada una con su versión de origen', async () => {
  const { call } = await client();
  await call('/files/templates/editorial.html', 'PUT', { content: '<html>editorial v1</html>' });
  await call('/files/templates/editorial.html', 'PUT', { content: '<html>editorial v2</html>' });
  const [original] = (await call<FileVersion[]>('/files/templates/editorial.html/versions')).data;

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
  await call('/files/templates/editorial.html?profile=otra-empresa', 'PUT', { content: '<html>de otra</html>' });
  await call('/files/skills/carrusel-squai?profile=otra-empresa', 'PUT', { content: '# Carrusel de otra\n' });
  const content = async (path: string) => (await call<{ content: string }>(path)).data.content;
  assert.equal(await content('/files/templates/editorial.html'), '<html>editorial v2</html>');
  assert.doesNotMatch(await content('/files/skills/carrusel-squai'), /de otra/);
  await call('/files/templates/editorial.html', 'PUT', { content: '<html>editorial v3</html>' });
  assert.equal(await content('/files/templates/editorial.html?profile=otra-empresa'), '<html>de otra</html>');
  assert.equal((await call<FileVersion[]>('/files/templates/editorial.html/versions?profile=otra-empresa')).data.length, 2);
});

test('un perfil sin estrategia se muestra sin error y su ficha y estrategia se editan con versión; uno de persona no ofrece servicios', async () => {
  const { call } = await client();
  await call('/profiles', 'POST', { name: 'Ana', type: 'persona' });

  // Sin estrategia: la página la pide y la API responde que no existe, sin romper.
  assert.equal((await call('/files/bases/estrategia.md?profile=ana')).status, 404);
  assert.ok(!(await call<string[]>('/files/bases?profile=ana')).data.includes('estrategia.md'));

  for (const name of ['ficha.md', 'estrategia.md']) {
    assert.equal((await call(`/files/bases/${name}?profile=ana`, 'PUT', { content: `# ${name} de Ana\n` })).status, 200);
    assert.equal((await call<{ content: string }>(`/files/bases/${name}?profile=ana`)).data.content, `# ${name} de Ana\n`);
    const [latest] = (await call<FileVersion[]>(`/files/bases/${name}/versions?profile=ana`)).data;
    assert.equal(latest.origin, 'archivos');
  }
  // Lo de Ana no toca a Squai.
  assert.notEqual((await call<{ content: string }>('/files/bases/ficha.md')).data.content, '# ficha.md de Ana\n');

  const services = await call<{ error: string }>('/files/servicios/one.md?profile=ana', 'PUT', { content: '# One\n' });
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

test('un perfil creado por el asistente nace con la taxonomía vacía y la planificación inicial, aunque copie de squai', async () => {
  const { call } = await client();
  const squai = (await call<Taxonomy>('/profiles/squai/taxonomy')).data;
  assert.ok(squai.pillars.length > 0);

  assert.equal((await call('/profiles', 'POST', { name: 'Acme', type: 'empresa', copyFrom: 'squai' })).status, 201);
  const empty = { pillars: [], services: [], funnel: [], ctas: [], hooks: [], situations: [] };
  assert.deepEqual((await call<Taxonomy>('/profiles/acme/taxonomy')).data, empty);
  assert.deepEqual((await call<Planning>('/profiles/acme/planning')).data, INITIAL_PLANNING);
});

test('un perfil nuevo nace con un marco de reel sin la marca de Squai; squai conserva la suya', async () => {
  const { call, ctx } = await client();
  assert.equal((await call('/profiles', 'POST', { name: 'Ana', type: 'persona' })).status, 201);
  const marco = (profile: string) => ctx.workspace.profile(profile).read('templates', 'reel-marco.html') ?? '';
  assert.doesNotMatch(marco('ana'), /squai\.io|@heysquai|aria-label="Squai"/);
  assert.ok(ctx.workspace.profile('ana').templatesFor({ format: 'motion' }).length > 0, 'el marco nuevo sigue siendo un marco');
  const fresh = INITIAL_FILES['bases/perfiles/squai/templates/reel-marco.html'];
  assert.match(fresh, /squai\.io/);
  assert.match(fresh, /@heysquai/);
  assert.match(fresh, /aria-label="Squai"/);
});
