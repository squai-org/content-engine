import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { resourceKey, type VisualResource } from '../src/server/domain.ts';
import { headlessShell, login, setup } from './support.ts';

const chromiumPath = process.env.CHROMIUM_PATH ?? headlessShell();
const browser = { skip: chromiumPath ? false : 'Falta Chromium para validar el contenido' };
const GENERAL = '/api/resources';
const profileLibrary = (profile: string) => `/api/profiles/${profile}/resources`;
const icon = (color: string, name = 'estrella.svg') =>
  new File([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${color}"/></svg>`], name, { type: 'image/svg+xml' });

function upload(kind: string, file: File) {
  const form = new FormData();
  form.set('kind', kind);
  form.append('files', file);
  return form;
}

async function instance(t: TestContext, claude: () => Promise<unknown> = async () => assert.fail('No debe llamar a Claude')) {
  const { ctx } = setup(claude as never, { CHROMIUM_PATH: chromiumPath ?? '' });
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  const app = createApp(ctx);
  const cookie = await login(app);
  const request = (path: string, body?: FormData | object, method?: string) =>
    app.request(path, {
      method: method ?? (body ? (body instanceof FormData ? 'POST' : 'PUT') : 'GET'),
      headers: body && !(body instanceof FormData) ? { cookie, 'Content-Type': 'application/json' } : { cookie },
      body: body instanceof FormData ? body : body && JSON.stringify(body),
    });
  const json = async <T>(path: string, body?: FormData | object, method?: string) => {
    const response = await request(path, body, method);
    return { status: response.status, data: (await response.json()) as T };
  };
  return { app, ctx, request, json };
}

test('las skills se separan entre General y cada perfil, y un archivo nuevo queda en el ámbito elegido', async t => {
  const { json } = await instance(t);
  assert.equal((await json('/api/profiles', { name: 'Lago', type: 'empresa' }, 'POST')).status, 201);
  const generic = (await json<string[]>('/api/files/skills?profile=general')).data;
  const squai = (await json<string[]>('/api/files/skills?profile=squai')).data;
  const ownOfSquai = (await json<Record<string, string>>('/api/file-scopes/skills?profile=squai')).data;
  const squaiOwn = squai.filter(name => ownOfSquai[name] === 'perfil');
  assert.ok(squaiOwn.length > 0, 'Squai trae skills de sus templates');
  assert.ok(squaiOwn.every(name => !generic.includes(name)), 'General no lista las skills de un perfil');
  assert.ok(generic.every(name => ownOfSquai[name] === 'general'));

  // Una skill nueva en Lago no aparece en Squai ni en General; una nueva en General la ven todos.
  assert.equal((await json('/api/files/skills/propia?profile=lago', { content: '# Propia de Lago\n' })).status, 200);
  assert.equal((await json('/api/files/skills/comun?profile=general', { content: '# Común\n' })).status, 200);
  assert.equal((await json<Record<string, string>>('/api/file-scopes/skills?profile=lago')).data.propia, 'perfil');
  assert.equal((await json<Record<string, string>>('/api/file-scopes/skills?profile=lago')).data.comun, 'general');
  assert.ok(!(await json<string[]>('/api/files/skills?profile=squai')).data.includes('propia'));
  assert.ok(!(await json<string[]>('/api/files/skills?profile=general')).data.includes('propia'));
  assert.ok((await json<string[]>('/api/files/skills?profile=squai')).data.includes('comun'));

  // General guarda versiones y las recupera; los documentos de perfil no existen en General.
  await json('/api/files/agents/nuevo-agente.md?profile=general', { content: '---\nname: nuevo-agente\n---\n\nv1\n' });
  await json('/api/files/agents/nuevo-agente.md?profile=general', { content: '---\nname: nuevo-agente\n---\n\nv2\n' });
  const versions = (await json<{ id: number }[]>('/api/files/agents/nuevo-agente.md/versions?profile=general')).data;
  assert.equal(versions.length, 2);
  await json(`/api/files/agents/nuevo-agente.md/versions/${versions.at(-1)!.id}/restore?profile=general`, {}, 'POST');
  assert.match((await json<{ content: string }>('/api/files/agents/nuevo-agente.md?profile=general')).data.content, /v1/);
  assert.equal((await json('/api/files/bases?profile=general')).status, 400);
  assert.deepEqual((await json<Record<string, string>>('/api/file-scopes/bases?profile=lago')).data,
    Object.fromEntries((await json<string[]>('/api/files/bases?profile=lago')).data.map(name => [name, 'perfil'])));
});

type Listed ={ resources: (VisualResource & { scope?: string })[] };

test('los recursos generales se ven en cada perfil marcados como generales y solo se gestionan en General', browser, async t => {
  const { ctx, json, request } = await instance(t);
  assert.equal((await json('/api/profiles', { name: 'Lago', type: 'empresa' }, 'POST')).status, 201);

  const general = await json<VisualResource[]>(GENERAL, upload('icono', icon('red')));
  assert.equal(general.status, 201, JSON.stringify(general.data));
  const [shared] = general.data;
  const own = (await json<VisualResource[]>(profileLibrary('lago'), upload('icono', icon('blue')))).data[0];

  // General lista solo lo general; cada perfil ve lo general marcado y lo suyo.
  assert.deepEqual((await json<Listed>(GENERAL)).data.resources.map(row => row.id), [shared.id]);
  const lago = (await json<Listed>(profileLibrary('lago'))).data.resources;
  assert.deepEqual(lago.map(row => [row.id, row.scope]), [[own.id, 'perfil'], [shared.id, 'general']]);
  const squai = (await json<Listed>(profileLibrary('squai'))).data.resources;
  assert.deepEqual(squai.map(row => [row.id, row.scope]), [[shared.id, 'general']]);

  // Un perfil no sustituye ni retira un recurso general ni uno de otro perfil.
  assert.equal((await request(`${profileLibrary('lago')}?replace=${shared.id}`, upload('icono', icon('pink')))).status, 404);
  assert.equal((await request(`${profileLibrary('squai')}/${own.id}?confirm=true`, undefined, 'DELETE')).status, 404);
  assert.equal((await request(`${profileLibrary('lago')}/${shared.id}?confirm=true`, undefined, 'DELETE')).status, 404);

  // El recurso general se lee desde General y desde cada perfil, y lo usa el video del perfil.
  const key = resourceKey(shared);
  assert.equal((await request(`${GENERAL}/${key}`)).status, 200);
  assert.equal((await request(`${profileLibrary('lago')}/${key}`)).status, 200);
  assert.match(ctx.workspace.profile('lago').videoAsset(`icons/${key}.svg`)!.toString(), /red/);
  assert.ok(ctx.workspace.profile('squai').videoCatalog().icons.includes(key));
  assert.equal((await request(`${profileLibrary('squai')}/${resourceKey(own)}`)).status, 404);

  // Sustituir en General crea una versión nueva; la anterior sigue resolviendo y no se duplica el recurso.
  const [replaced] = (await json<VisualResource[]>(`${GENERAL}?replace=${shared.id}`, upload('icono', icon('green')))).data;
  assert.equal(replaced.id, shared.id);
  assert.equal(replaced.version, 2);
  assert.deepEqual((await json<Listed>(GENERAL)).data.resources.map(row => row.version), [2]);
  assert.match(Buffer.from(await (await request(`${GENERAL}/${key}`)).arrayBuffer()).toString(), /red/);

  // Retirar en General lo quita de todos los perfiles, sin tocar lo propio de cada uno.
  assert.equal((await request(`${GENERAL}/${shared.id}?confirm=true`, undefined, 'DELETE')).status, 200);
  assert.deepEqual((await json<Listed>(profileLibrary('lago'))).data.resources.map(row => row.id), [own.id]);
  assert.deepEqual((await json<Listed>(profileLibrary('squai'))).data.resources, []);
});
