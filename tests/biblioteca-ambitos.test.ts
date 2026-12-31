import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { InputError, resourceKey } from '../src/server/domain.ts';
import { saveResources, search, shelfOf } from './recursos-support.ts';
import { headlessShell, login, setup } from './support.ts';

const chromiumPath = process.env.CHROMIUM_PATH ?? headlessShell();
const browser = { skip: chromiumPath ? false : 'Falta Chromium para validar el contenido' };
const GENERAL = '/api/resources';
const profileLibrary = (profile: string) => `/api/profiles/${profile}/resources`;
const icon = (color: string, name = 'estrella.svg') =>
  new File([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${color}"/></svg>`], name, { type: 'image/svg+xml' });

async function instance(t: TestContext, claude: () => Promise<unknown> = async () => assert.fail('No debe llamar a Claude')) {
  const { ctx } = setup(claude as never, { CHROMIUM_PATH: chromiumPath ?? '' });
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  const app = createApp(ctx);
  const cookie = await login(app);
  const request = (path: string, body?: object) => app.request(path, { method: body ? 'POST' : 'GET', headers: { cookie }, body: body && JSON.stringify(body) });
  const json = async <T>(path: string, body?: object) => {
    const response = await request(path, body);
    return { status: response.status, data: (await response.json()) as T };
  };
  return { app, ctx, request, json };
}

test('las skills se separan entre General y cada perfil, y un archivo nuevo queda en el ámbito elegido', async t => {
  const { ctx, json } = await instance(t);
  assert.equal((await json('/api/profiles', { name: 'Lago', type: 'empresa' })).status, 201);
  const generic = (await json<string[]>('/api/files/skills?profile=general')).data;
  const squai = (await json<string[]>('/api/files/skills?profile=squai')).data;
  const ownOfSquai = (await json<Record<string, string>>('/api/file-scopes/skills?profile=squai')).data;
  const squaiOwn = squai.filter(name => ownOfSquai[name] === 'perfil');
  assert.ok(squaiOwn.length > 0, 'Squai trae skills de sus templates');
  assert.ok(squaiOwn.every(name => !generic.includes(name)), 'General no lista las skills de un perfil');
  assert.ok(generic.every(name => ownOfSquai[name] === 'general'));

  // Una skill nueva en Lago no aparece en Squai ni en General; una nueva en General la ven todos.
  ctx.workspace.files('lago', true).write('skills', 'propia', '# Propia de Lago\n', 'chat');
  ctx.workspace.files(null).write('skills', 'comun', '# Común\n', 'chat');
  assert.equal((await json<Record<string, string>>('/api/file-scopes/skills?profile=lago')).data.propia, 'perfil');
  assert.equal((await json<Record<string, string>>('/api/file-scopes/skills?profile=lago')).data.comun, 'general');
  assert.ok(!(await json<string[]>('/api/files/skills?profile=squai')).data.includes('propia'));
  assert.ok(!(await json<string[]>('/api/files/skills?profile=general')).data.includes('propia'));
  assert.ok((await json<string[]>('/api/files/skills?profile=squai')).data.includes('comun'));

  // Los documentos de perfil no existen en General.
  assert.equal((await json('/api/files/bases?profile=general')).status, 400);
  assert.deepEqual((await json<Record<string, string>>('/api/file-scopes/bases?profile=lago')).data,
    Object.fromEntries((await json<string[]>('/api/files/bases?profile=lago')).data.map(name => [name, 'perfil'])));
});

test('los recursos generales se ven en cada perfil marcados como generales y solo se gestionan en General', browser, async t => {
  const { ctx, json, request } = await instance(t);
  assert.equal((await json('/api/profiles', { name: 'Lago', type: 'empresa' })).status, 201);
  const save = async (profile: string | null, color: string, replaces?: string) => (await saveResources(ctx, profile, [icon(color)], { kind: 'icono' }, replaces))[0];
  const listed = (profile: string | null) => search(ctx, profile).results.map(row => [row.id, row.scope]);
  const [general, lago, squai] = [null, 'lago', 'squai'].map(profile => shelfOf(ctx, profile).library);

  const shared = await save(null, 'red');
  const own = await save('lago', 'blue');

  // General lista solo lo general; cada perfil ve lo general marcado y lo suyo.
  assert.deepEqual(listed(null), [[shared.id, 'general']]);
  assert.deepEqual(listed('lago'), [[own.id, 'perfil'], [shared.id, 'general']]);
  assert.deepEqual(listed('squai'), [[shared.id, 'general']]);

  // Un perfil no sustituye ni retira un recurso general ni uno de otro perfil.
  await assert.rejects(save('lago', 'pink', shared.id), InputError);
  assert.throws(() => squai.retire(own.id), InputError);
  assert.throws(() => lago.retire(shared.id), InputError);

  // El recurso general se lee desde General y desde cada perfil, y lo usa el video del perfil.
  const key = resourceKey(shared);
  assert.equal((await request(`${GENERAL}/${key}`)).status, 200);
  assert.equal((await request(`${profileLibrary('lago')}/${key}`)).status, 200);
  assert.match(ctx.workspace.profile('lago').videoAsset(`icons/${key}.svg`)!.toString(), /red/);
  assert.ok(ctx.workspace.profile('squai').videoAsset(`icons/${key}.svg`));
  assert.equal((await request(`${profileLibrary('squai')}/${resourceKey(own)}`)).status, 404);

  // Sustituir en General crea una versión nueva; la anterior sigue resolviendo y no se duplica el recurso.
  const replaced = await save(null, 'green', shared.id);
  assert.deepEqual([replaced.id, replaced.version], [shared.id, 2]);
  assert.deepEqual(general.list().map(row => row.version), [2]);
  assert.match(await (await request(`${GENERAL}/${key}`)).text(), /red/);

  // Retirar en General lo quita de todos los perfiles, sin tocar lo propio de cada uno.
  general.retire(shared.id);
  assert.deepEqual(listed('lago'), [[own.id, 'perfil']]);
  assert.deepEqual(listed('squai'), []);
});
