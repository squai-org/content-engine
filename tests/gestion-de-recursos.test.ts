import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { ResourceDetail, ResourcePage, VisualResource } from '../src/server/domain.ts';
import { answerResources, resourceServer } from '../src/server/resource-tools.ts';
import { headlessShell, login, setup } from './support.ts';

const chromiumPath = process.env.CHROMIUM_PATH ?? headlessShell();
const browser = { skip: chromiumPath ? false : 'Falta Chromium para validar el contenido' };
const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/></svg>`;
const file = (name: string, color = 'red') => new File([svg(color)], name, { type: 'image/svg+xml' });
const SQUAI = '/api/profiles/squai/resources';
const LAGO = '/api/profiles/lago/resources';

/** `look` responde lo que el agente vería en cada recurso, a partir de lo que recibió. */
async function instance(t: TestContext, look: (input: ExecutorInput) => unknown = () => assert.fail('No debe llamar a Claude')) {
  const { ctx } = setup(async (input) => look(input), { CHROMIUM_PATH: chromiumPath ?? '' });
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = (path: string, method = 'GET', body?: FormData | object) =>
    app.request(path, { method, headers: { cookie }, body: body instanceof FormData ? body : body && JSON.stringify(body) });
  const json = async <T>(path: string, method = 'GET', body?: FormData | object) => {
    const response = await call(path, method, body);
    const result = await response.json();
    assert.ok(response.ok, `${method} ${path}: ${JSON.stringify(result)}`);
    return result as T;
  };
  await json('/api/profiles', 'POST', { name: 'Lago', type: 'empresa' });
  const save = (path: string, files: File[], fields: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ kind: 'imagen', ...fields })) form.set(key, value);
    for (const one of files) form.append('files', one);
    return json<VisualResource[]>(path, 'POST', form);
  };
  const search = (path: string, query = '') => json<ResourcePage>(`${path}/search?${query}`);
  return { ctx, app, call, json, save, search };
}

test('dos archivos homónimos en perfiles distintos se sustituyen, retiran y restauran sin tocar al otro', browser, async (t) => {
  const { call, json, save, search } = await instance(t);
  const [mine] = await save(SQUAI, [file('foto.svg', 'red')]);
  const [other] = await save(LAGO, [file('foto.svg', 'blue')]);
  const before = await search(LAGO);
  assert.deepEqual(before.results.map((row) => [row.name, row.scope, row.version]), [['foto.svg', 'perfil', 1]]);

  const [second] = await save(`${SQUAI}?replace=${mine.id}`, [file('foto.svg', 'green')]);
  assert.equal(second.version, 2);
  const old = await (await call(`${SQUAI}/${mine.id}-v1`)).text();
  assert.match(old, /red/, 'una pieza anterior conserva su versión');

  const restored = await json<VisualResource>(`${SQUAI}/${mine.id}/restore`, 'POST', { version: 1 });
  assert.equal(restored.version, 3);
  assert.equal(await (await call(`${SQUAI}/${mine.id}-v3`)).text(), old);
  assert.match(await (await call(`${SQUAI}/${mine.id}-v2`)).text(), /green/);
  const detail = await json<ResourceDetail>(`${SQUAI}/${mine.id}/detail`);
  assert.deepEqual(detail.versions.map((row) => [row.version, row.provenance, row.current]), [
    [3, 'Restaurado de la versión 1', true], [2, 'Subido por la persona', false], [1, 'Subido por la persona', false],
  ]);

  await json(`${SQUAI}/${mine.id}`, 'DELETE');
  assert.equal((await search(SQUAI)).total, 0);
  assert.equal((await call(`${SQUAI}/${mine.id}/detail`)).status, 404);
  assert.match(await (await call(`${SQUAI}/${mine.id}-v2`)).text(), /green/);
  assert.deepEqual((await json<VisualResource[]>(`${SQUAI}/retired`)).map((row) => row.id), [mine.id]);
  await json(`${SQUAI}/${mine.id}/restore`, 'POST', {});
  assert.equal((await search(SQUAI)).results[0].version, 3);

  for (const [path, method] of [[`${LAGO}/${mine.id}/restore`, 'POST'], [`${LAGO}/${mine.id}`, 'DELETE'], [`${LAGO}/${mine.id}/detail`, 'GET'], [`${LAGO}/${mine.id}-v1`, 'GET']]) {
    assert.equal((await call(path, method, method === 'POST' ? {} : undefined)).status, 404, `${method} ${path}`);
  }
  assert.deepEqual(await search(LAGO), before);
  assert.match(await (await call(`${LAGO}/${other.id}-v1`)).text(), /blue/);
});

test('una colección mayor que una página se localiza por contenido o explorándola, y la sustitución invalida lo anterior', browser, async (t) => {
  const inputs: ExecutorInput[] = [];
  const seen: Record<string, string> = {};
  const { ctx, app, call, save, search, json } = await instance(t, (input) => {
    inputs.push(input);
    const [path] = /[^`]+recurso\.png/.exec(input.prompt) ?? [];
    assert.ok(path && existsSync(path), 'el agente recibe una imagen que puede abrir');
    return { descripcion: seen.next, problema: seen.next ? '' : 'La imagen está vacía.' };
  });
  await save(LAGO, [file('secreto-de-lago.svg')], { description: 'Una montaña de otra marca' });
  const pack = { pack: 'Lote', source: 'Propio', terms: 'Uso interno' };
  const saved = await save(SQUAI, Array.from({ length: 24 }, (_, index) => file(`IMG_${index}.svg`)), pack);
  const [target] = await save(SQUAI, [file('IMG_24.svg', 'blue')], { description: 'Fachada de la sede' });

  const first = await search(SQUAI);
  assert.equal(first.total, 25);
  assert.equal(first.results.length, 20);
  assert.equal(first.next, 20);
  const last = await search(SQUAI, `offset=${first.next}`);
  assert.equal(last.next, null);
  assert.equal(new Set([...first.results, ...last.results].map((row) => row.id)).size, 25);
  assert.equal(first.results[0].summary, null, 'un recurso sin descripción también se explora');
  assert.equal((await call(`/api${first.results[0].preview}`)).status, 200);
  assert.equal((await app.request(`/api${first.results[0].preview}`)).status, 401);
  assert.equal((await app.request(`${SQUAI}/search`)).status, 401);
  assert.equal((await call(`${SQUAI}/search?limit=0`)).status, 400);

  seen.next = 'Un gato naranja duerme en un sillón.';
  await ctx.queue.work();
  assert.ok(inputs.length <= 10, 'cada ejecución lee un lote');
  for (const input of inputs) assert.doesNotMatch(input.prompt, /IMG_|secreto|Lago/);
  while (await ctx.queue.work());
  const cats = await search(SQUAI, 'q=GATO+sillon&limit=50');
  assert.equal(cats.total, 25);
  assert.equal(cats.results[0].summary?.from, 'inferida');
  const detail = await json<ResourceDetail>(`${SQUAI}/${target.id}/detail`);
  assert.deepEqual(detail.descriptions.map((row) => row.from), ['persona', 'inferida']);
  assert.deepEqual((await search(SQUAI, 'q=fachada')).results.map((row) => row.id), [target.id]);

  await save(`${SQUAI}?replace=${target.id}`, [file('IMG_24.svg', 'black')]);
  assert.equal((await search(SQUAI, 'q=fachada')).total, 0);
  seen.next = '';
  while (await ctx.queue.work());
  const unread = await json<ResourceDetail>(`${SQUAI}/${target.id}/detail`);
  assert.equal(unread.unread, 'La imagen está vacía.');
  assert.equal((await call(`${SQUAI}/${target.id}-v2`)).status, 200, 'el archivo se conserva');
  seen.next = 'Un faro de noche.';
  await json(`${SQUAI}/${target.id}/describe`, 'POST', {});
  while (await ctx.queue.work());
  assert.deepEqual((await search(SQUAI, 'q=faro')).results.map((row) => [row.id, row.version]), [[target.id, 2]]);

  await json(`${SQUAI}/${target.id}/restore`, 'POST', { version: 1 });
  assert.equal((await search(SQUAI, 'q=faro')).total, 0);
  assert.equal((await search(SQUAI, 'q=fachada+gato')).results[0].version, 3, 'la restaurada recupera lo que ya se había leído');

  await json(`${SQUAI}/${saved[0].id}`, 'DELETE');
  assert.equal((await search(SQUAI, 'q=gato')).total, 24);
  assert.doesNotMatch(JSON.stringify(await search(SQUAI, 'limit=50')), /lago|montaña/i);
});

test('el agente busca, consulta y ve los recursos de su perfil y los generales, nunca los de otro', browser, async (t) => {
  const { ctx, save } = await instance(t);
  const photo = readFileSync('.claude/skills/verify-content-engine/samples/foto.jpg');
  const [mine] = await save(SQUAI, [new File([photo], 'IMG_1.jpg')], { description: 'Equipo reunido' });
  await save('/api/resources', [file('IMG_1.svg')], { description: 'Textura general' });
  const [other] = await save(LAGO, [file('IMG_1.svg')], { description: 'Montaña de Lago' });

  const { command, args } = resourceServer(ctx.config, ctx.workspace.root, 'squai');
  const requests = [['buscar', {}], ['buscar', { texto: 'montaña' }], ['ver', { id: mine.id }], ['consultar', { id: other.id }], ['ver', { id: other.id }]];
  // La base de la prueba vive en memoria: el proceso real solo se comprueba con las descripciones de la persona.
  const { createStore } = await import('../src/server/db.ts');
  createStore(`${ctx.config.dataDir}/content.db`).close();
  const output = execFileSync(command, args, {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
    input: requests.map(([name, input], id) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: input } })).join('\n'),
  });
  const answers = output.trim().split('\n').map((line) => JSON.parse(line)).sort((a, b) => a.id - b.id).map((row) => row.result);
  const page = JSON.parse(answers[0].content[0].text) as ResourcePage;
  assert.deepEqual(page.results.map((row) => [row.ref, row.scope, row.version, row.kind, row.provenance]), [
    [`recurso:${mine.id}-v1`, 'perfil', 1, 'imagen', 'Subido por la persona'],
    [page.results[1].ref, 'general', 1, 'imagen', 'Subido por la persona'],
  ]);
  assert.equal(JSON.parse(answers[1].content[0].text).total, 0);
  assert.equal(answers[2].content[0].mimeType, 'image/jpeg');
  assert.ok(answers[3].isError && answers[4].isError);
  assert.doesNotMatch(output, /Montaña de Lago/);

  const shelf = { profile: 'squai', library: ctx.workspace.profile('squai').resources, descriptions: ctx.store.resourceDescriptions };
  const list = (await answerResources(shelf, { id: 1, method: 'tools/list' })) as { result: { tools: { name: string }[] } };
  assert.deepEqual(list.result.tools.map((tool) => tool.name), ['buscar', 'consultar', 'ver']);
});
