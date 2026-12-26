import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { resourceKey, type VisualResource } from '../src/server/domain.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { headlessShell, login, setup } from './support.ts';

const chromiumPath = process.env.CHROMIUM_PATH ?? headlessShell();
const browser = { skip: chromiumPath ? false : 'Falta Chromium para validar el contenido' };
const library = (profile = 'squai') => `/api/profiles/${profile}/resources`;
const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${color}"/></svg>`;
const icon = (color: string) => new File([svg(color)], 'marca.svg', { type: 'image/svg+xml' });
const pack = { pack: 'Bosque', source: 'Taller', terms: 'CC0' };

function upload(kind: string, files: File[], metadata: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ kind, ...metadata })) form.set(key, value);
  files.forEach(file => form.append('files', file));
  return form;
}

async function instance(t: TestContext) {
  const { ctx } = setup(async () => assert.fail('No debe llamar a Claude'), { CHROMIUM_PATH: chromiumPath ?? '' });
  t.after(() => rmSync(ctx.config.dataDir, { recursive: true, force: true }));
  const app = createApp(ctx);
  const cookie = await login(app);
  const request = (path: string, body?: FormData | object, method = body ? 'POST' : 'GET') =>
    app.request(path, { method, headers: { cookie }, body: body instanceof FormData ? body : JSON.stringify(body) });
  async function save(path: string, form: FormData) {
    const response = await request(path, form);
    const result = await response.json();
    assert.equal(response.status, 201, JSON.stringify(result));
    return result as VisualResource[];
  }
  return { app, ctx, request, save };
}

test('las referencias de un recurso son las que lo citan como recurso, no cualquier texto que contenga su id', browser, async t => {
  const { ctx, request, save } = await instance(t);
  const [drawing] = await save(library(), upload('icono', [icon('green')]));
  const key = resourceKey(drawing);
  const profile = ctx.workspace.profile('squai');
  profile.write('templates', 'usa.html', `<img src="recurso:${key}">`, 'archivos');
  profile.write('templates', 'menciona.html', `<p>${drawing.id}x</p><img src="recurso:${drawing.id}0-v1">`, 'archivos');
  const spec = (text: string) => ({ ...ctx.store.createItem({ title: '' }).spec, script: text }) as never;
  const uses = ctx.store.createItem({ title: 'Usa' });
  ctx.store.updateItem(uses.id, { spec: spec(`recurso:${key}`) });
  const mentions = ctx.store.createItem({ title: 'Menciona' });
  ctx.store.updateItem(mentions.id, { spec: spec(`${drawing.id} recurso:${drawing.id}0-v1`) });
  const references = await (await request(`${library()}/${drawing.id}/references`)).json();
  assert.deepEqual(references.sort(), ['Pieza · Usa', 'usa.html', 'usa.html · v1']);
});

test('dos perfiles usan sus propios iconos y fuentes homónimos en HTML', browser, async t => {
  const { app, ctx, request, save } = await instance(t);
  assert.equal((await app.request(library())).status, 401);
  assert.equal((await request(library('nadie'))).status, 404);
  assert.equal((await request('/api/profiles', { name: 'Lago', type: 'empresa', copyFrom: 'squai' })).status, 201);
  for (const [id, color, family] of [['squai', 'red', 'familjen-grotesk'], ['lago', 'blue', 'atkinson-hyperlegible-next']]) {
    const other = id === 'squai' ? 'lago' : 'squai';
    const profile = ctx.workspace.profile(id);
    const font = readFileSync(`assets/video/fonts/${family}-latin-700-normal.woff2`);
    const [drawing] = await save(library(id), upload('icono', [icon(color)]));
    const [face] = await save(library(id), upload('fuente', [new File([font], 'marca.woff2', { type: 'font/woff2' })]));
    const key = resourceKey(drawing);
    const file = resourceKey(face);
    const listed = await (await request(library(id))).json();
    assert.deepEqual(listed.resources, [{ ...drawing, scope: 'perfil' }, { ...face, scope: 'perfil' }]);
    assert.ok(profile.videoAsset(`icons/${key}.svg`));
    assert.throws(() => ctx.workspace.profile(other).videoAsset(`icons/${key}.svg`), /no encontrada en este perfil/);
    assert.equal((await request(`${library(other)}/${key}`)).status, 404);
    assert.equal((await request(`${library(other)}?replace=${drawing.id}`, upload('icono', [icon('pink')]))).status, 404);
    const response = await request(`${library(id)}/${key}`);
    assert.equal(response.headers.get('content-type'), 'image/svg+xml');
    assert.match(response.headers.get('content-security-policy')!, /sandbox/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    const drawingBytes = Buffer.from(await response.arrayBuffer());
    assert.match(drawingBytes.toString(), new RegExp(color));
    const content = `<meta name="size" content="1080x1080"><meta name="formats" content="post"><style>@font-face{src:url(recurso:${file})}</style><img src="recurso:${key}">`;
    const result = await request('/api/templates/preview', { profile: id, content });
    const { slides } = await result.json();
    assert.ok(slides[0].includes(drawingBytes.toString('base64')));
    assert.ok(slides[0].includes(font.toString('base64')));
    assert.equal((await request('/api/templates/preview', { profile: other, content })).status, 404);
  }
});

test('un paquete conserva sus condiciones y cada versión sigue resolviendo tras sustituir, retirar y reiniciar', browser, async t => {
  const { ctx, request, save } = await instance(t);
  const path = library();
  const [first, second] = await save(path, upload('ilustracion', [icon('green'), icon('blue')], pack));
  assert.deepEqual(first.pack, { name: pack.pack, source: pack.source, terms: pack.terms });
  assert.deepEqual(second.pack, first.pack);
  const original = resourceKey(first);
  const bytes = await (await request(`${path}/${original}`)).text();
  const html = `<img src="recurso:${original}">`;
  const profile = ctx.workspace.profile('squai');
  profile.write('templates', 'bosque.html', html, 'archivos');
  const [next] = await save(`${path}?replace=${first.id}`, upload('ilustracion', [icon('purple')], pack));
  assert.equal(next.id, first.id);
  assert.equal(next.version, 2);
  assert.match(await (await request(`${path}/${resourceKey(next)}`)).text(), /purple/);
  const target = `${path}/${first.id}`;
  assert.ok((await (await request(target + '/references')).json()).includes('bosque.html'));
  assert.equal((await request(target, undefined, 'DELETE')).status, 409);
  assert.equal((await request(target + '?confirm=true', undefined, 'DELETE')).status, 200);
  const restarted = createWorkspace(ctx.workspace.root).profile('squai');
  assert.deepEqual(restarted.resources.list(), [{ ...second, scope: 'perfil' }]);
  assert.equal(restarted.videoAsset(`peeps/${original}.svg`)?.toString(), bytes);
  assert.ok(restarted.resources.embed(html).includes(Buffer.from(bytes).toString('base64')));
  assert.equal(await (await request(`${path}/${original}`)).text(), bytes);
});

test('rechaza HTML, SVG activo, fuentes e imágenes dañadas sin publicar paquetes parciales ni cambiar la versión', browser, async t => {
  const { request, save } = await instance(t);
  const path = library();
  const [first] = await save(path, upload('ilustracion', [icon('green')]));
  const invalid: [FormData, RegExp][] = [
    [upload('ilustracion', [icon('red'), icon('blue')]), /procedencia/],
    [upload('ilustracion', [new File(['<html>'], 'portada.html')]), /imagen/],
    [upload('ilustracion', [new File([svg('green')], 'logo.svg', { type: 'text/html' })]), /tipo/],
    [upload('imagen', [new File([new Uint8Array([255, 216, 255])], 'foto.jpg')]), /Imagen inválida/],
    [upload('fuente', [new File(['wOF2rota'], 'rota.woff2')]), /Fuente inválida/],
  ];
  for (const extra of ['<script/>', '<foreignObject/>', '<path onload="x"/>', '<path fill="url(https://example.invalid)"/>']) {
    const bad = new File([svg('red').replace('</svg>', extra + '</svg>')], 'invalido.svg');
    invalid.push([upload('ilustracion', [icon('red'), bad], pack), /SVG no admitido/]);
  }
  for (const [form, reason] of invalid) {
    const result = await request(path, form);
    assert.equal(result.status, 400);
    assert.match((await result.json()).error, reason);
  }
  const replacement = await request(`${path}?replace=${first.id}`, upload('ilustracion', [new File(['<html/>'], 'logo.svg')]));
  assert.equal(replacement.status, 400);
  assert.deepEqual((await (await request(path)).json()).resources, [{ ...first, scope: 'perfil' }]);
});

test('admite fotos, SVG y copias independientes del catálogo común', browser, async t => {
  const { ctx, request, save } = await instance(t);
  const path = library();
  const photo = readFileSync('.claude/skills/verify-content-engine/samples/foto.jpg');
  const [image] = await save(path, upload('imagen', [new File([photo], 'foto.jpg')]));
  assert.equal(image.mime, 'image/jpeg');
  const [vector] = await save(path, upload('svg', [icon('gold')]));
  assert.equal(vector.mime, 'image/svg+xml');
  ctx.workspace.profile('squai').write('skills', 'icono-sol.svg', svg('yellow'), 'archivos');
  assert.ok((await (await request(path)).json()).common.includes('icons/sol.svg'));
  const form = new FormData();
  form.set('common', 'icons/sol.svg');
  const [copy] = await save(path, form);
  ctx.workspace.profile('squai').write('skills', 'icono-sol.svg', svg('blue'), 'archivos');
  assert.match(ctx.workspace.profile('squai').videoAsset('icons/sol.svg')!.toString(), /blue/);
  assert.match(ctx.workspace.profile('squai').videoAsset(`icons/${resourceKey(copy)}.svg`)!.toString(), /yellow/);
});
