/**
 * Lo que se ve antes de confirmar es lo que recibe cada red (#296): los archivos de cada canal, el PDF de LinkedIn ya hecho y
 * los textos. Con redes simuladas: aquí no sale nada de verdad.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { formatFits, type Item, type ItemView, type Network, type Output } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { shareOnLinkedIn } from '../src/server/linkedin.ts';
import { mediaFolder } from '../src/server/media.ts';
import { outputPrint, printOf } from '../src/server/output-review.ts';
import { copies, linkedinAccount, login, produceNew, proposal, setup } from './support.ts';

const AT = '2026-08-01T15:00:00.000Z';
const LATER = '2026-08-02T15:00:00.000Z';
const PAGE = 'urn:li:organization:42';
const CHANGED = 'La pieza cambió mientras la mirabas. Revisa cómo está ahora y confirma otra vez.';
const LOST = 'El PDF aprobado ya no está. Confirma la salida otra vez.';
const BOTH = (['instagram', 'linkedin'] as const).map((network) => ({ profile_id: 'squai', network }));
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Un carrusel listo para confirmar en el Instagram y en la página de LinkedIn de Squai. `uploads`: los bytes que recibió LinkedIn; `posts`, lo que publicó. */
async function scene(dataDir = mkdtempSync(join(tmpdir(), 'ce-vista-'))) {
  const env = setup(async () => ({ ...structuredClone(proposal), copies: [...copies('Texto de instagram', 'squai/instagram'), ...copies('Texto de linkedin', 'squai/linkedin')] }), {}, { dataDir });
  const { ctx, clock, instagram } = env;
  clock.set('2026-07-10T15:00:00Z');
  const uploads: Buffer[] = [];
  const posts: { author: string; commentary: string }[] = [];
  const state = { calls: 0, rejects: false };
  ctx.networks.linkedin = shareOnLinkedIn({
    ...ctx,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      state.calls += 1;
      const url = String(input);
      if (url.includes('initializeUpload')) return Response.json({ value: { uploadUrl: 'https://www.linkedin.com/subida', document: 'urn:li:document:D1' } });
      if (url.endsWith('/subida')) {
        uploads.push(Buffer.from(init?.body as Uint8Array));
        return state.rejects ? Response.json({ message: 'Sin cupo' }, { status: 400 }) : new Response(null, { status: 201 });
      }
      if (url.includes('/documents/')) return Response.json({ status: 'AVAILABLE' });
      if (url.endsWith('/rest/posts')) {
        posts.push(JSON.parse(String(init?.body)));
        return new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:9' } });
      }
      return assert.fail(`Llamada no esperada a LinkedIn: ${url}`);
    }) as typeof fetch,
  });
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: unknown, status = 200): Promise<any> => {
    const response = await app.request(`/api/${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  };
  const connect = (network: Network, more: object = {}) =>
    ctx.store.saveChannel('squai', network, { ...linkedinAccount(ctx.now()), ...(network === 'linkedin' ? { accountId: PAGE, username: 'Squai' } : { accountId: '1', username: 'heysquai' }), ...more });
  const make = async () => {
    connect('instagram');
    connect('linkedin');
    const { id } = await produceNew(ctx, lifecycle.create(ctx, { title: 'Cinco tareas', format: 'carrusel', profile_id: 'squai' }, BOTH).id);
    assert.equal(ctx.store.getItem(id)?.status, 'revision', ctx.store.latestJob(id)?.error ?? '');
    return id;
  };
  const output = (id: string): Promise<Output> => api('GET', `items/${id}/output`);
  const seenIn = async (id: string, network: Network) => (await output(id)).destinations.find((destination) => destination.network === network)!;
  const confirm = (id: string, seen: string, at = AT, status = 200) => api('POST', `items/${id}/schedule`, { at, seen }, status);
  const path = mediaFolder(ctx.config).path;
  const publication = (id: string, network: Network) => ctx.store.listPublications(id).find((entry) => entry.network === network)!;
  const due = async (at = AT) => {
    clock.set(at);
    await lifecycle.publishDue(ctx);
  };
  return { ...env, dataDir, app, cookie, api, connect, make, output, seenIn, confirm, path, publication, due, uploads, posts, state, instagram, item: (id: string) => ctx.store.getItem(id) as Item };
}

test('cada red recibe los mismos bytes y el mismo texto que se vieron, y mirar no llama a la red', async () => {
  const { app, cookie, make, output, confirm, path, due, uploads, posts, state, instagram, item, publication } = await scene();
  const id = await make();
  const shown = await output(id);
  assert.deepEqual(shown.destinations.map(({ network, username, files, problems }) => [network, username, files, problems]), [
    ['instagram', 'heysquai', item(id).assets, undefined],
    ['linkedin', 'Squai', item(id).assets, undefined],
  ]);
  const [onInstagram, onLinkedIn] = shown.destinations;
  assert.equal(onInstagram.document, undefined);
  const response = await app.request(`/media/${onLinkedIn.document}`, { headers: { cookie } });
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  const pdf = Buffer.from(await response.arrayBuffer());
  assert.equal(pdf.toString('latin1').match(/\/Type \/Page /g)?.length, item(id).assets.length);
  assert.ok(onLinkedIn.document?.includes(sha(pdf)), 'su nombre lleva la huella de sus bytes');
  assert.equal((await output(id)).seen, shown.seen, 'recargar no cambia lo que se confirma');
  assert.deepEqual([state.calls, instagram.published.length], [0, 0]);

  await confirm(id, shown.seen);
  await confirm(id, shown.seen);
  assert.equal(publication(id, 'linkedin').document, onLinkedIn.document);
  await due();
  await due();
  assert.deepEqual(uploads.map(sha), [sha(pdf)]);
  assert.deepEqual(posts.map(({ author, commentary }) => [author, commentary]), [[PAGE, 'Texto de linkedin']]);
  assert.deepEqual(instagram.published.map(({ caption, files, document }) => [caption, files, document]), [['Texto de instagram', item(id).assets.map(path), undefined]]);
  assert.equal(item(id).status, 'publicada');
});

test('el PDF aprobado es el que se envía y se reintenta, también tras reiniciar y con otra forma de armarlo', async () => {
  const before = await scene();
  const id = await before.make();
  const made = (await before.seenIn(id, 'linkedin')).document!;
  // Como si lo hubiera armado una versión anterior de la app: otros bytes para las mismas láminas.
  const old = Buffer.concat([readFileSync(before.path(made)), Buffer.from('% generador anterior\n')]);
  const asset = `${id}/documento-${sha(old)}.pdf`;
  writeFileSync(before.path(asset), old);
  const print = outputPrint(before.item(id).assets.map((slide) => printOf(before.path(slide))));
  before.ctx.store.evidence.add(id, print, 'documento', { asset });
  const shown = await before.output(id);
  assert.equal(shown.destinations[1].document, asset);
  await before.confirm(id, shown.seen);

  const after = await scene(before.dataDir);
  after.state.rejects = true;
  await after.due();
  assert.deepEqual([after.publication(id, 'instagram').status, after.publication(id, 'linkedin').status], ['publicada', 'error']);
  after.state.rejects = false;
  await after.api('POST', `items/${id}/publications/squai/linkedin/retry`);
  await after.due();
  assert.deepEqual(after.uploads.map(sha), [sha(old), sha(old)]);
  assert.equal(after.instagram.published.length, 1, 'lo que ya salió no se repite');
  assert.equal(after.item(id).status, 'publicada');
});

test('si el PDF aprobado falta o cambió no sale otro: se confirma de nuevo', async () => {
  const { make, output, confirm, path, due, publication, uploads, posts, api } = await scene();
  const id = await make();
  await confirm(id, (await output(id)).seen);
  writeFileSync(path(publication(id, 'linkedin').document!), 'otros bytes');
  await due();
  assert.deepEqual([publication(id, 'linkedin').status, publication(id, 'linkedin').error, publication(id, 'instagram').status], ['error', LOST, 'publicada']);
  assert.equal((await api('POST', `items/${id}/publications/squai/linkedin/retry`, undefined, 409)).error, LOST);
  await confirm(id, (await output(id)).seen, LATER);
  await due(LATER);
  assert.deepEqual([uploads.length, posts.length, publication(id, 'linkedin').status], [1, 1, 'publicada']);
});

test('si cambia la cuenta, un archivo, la hora o el texto después de mirar, no se confirma y se ve lo nuevo', async () => {
  const { ctx, make, output, confirm, connect, path, item, state } = await scene();
  const id = await make();
  const changes: [string, () => unknown][] = [
    ['la cuenta', () => connect('linkedin', { accountId: 'urn:li:organization:99', username: 'Otra' })],
    ['un archivo', () => writeFileSync(path(item(id).assets[0]), readFileSync(path(item(id).assets[1])))],
    ['la hora', () => lifecycle.edit(ctx, id, { scheduled_at: LATER })],
    ['el texto', () => lifecycle.editPublication(ctx, id, 'squai', 'linkedin', { copy: 'Otro texto' })],
  ];
  for (const [what, change] of changes) {
    const { seen } = await output(id);
    change();
    assert.equal((await confirm(id, seen, AT, 409)).error, CHANGED, what);
    assert.equal(item(id).status, 'revision', what);
  }
  const { destinations: [, { username, copy }], scheduled_at } = await output(id);
  assert.deepEqual([username, copy, scheduled_at, state.calls], ['Otra', 'Otro texto', LATER, 0]);
});

test('todos los canales se ven con lo que les impide salir, y ninguno se omite al confirmar', async () => {
  const { ctx, make, output, seenIn, confirm, connect, item, instagram } = await scene();
  const id = await make();
  lifecycle.editPublication(ctx, id, 'squai', 'instagram', { first_comment: 'Más en el perfil' });
  lifecycle.editPublication(ctx, id, 'squai', 'linkedin', { first_comment: 'Más en la página' });
  assert.deepEqual((await output(id)).destinations.map(({ comment }) => comment), ['sin-comprobar', 'sin-comprobar'], 'lo que no se sabe se dice');
  connect('linkedin', { scopes: ['w_organization_social'] });
  connect('instagram', { scopes: ['instagram_basic', 'instagram_content_publish'] });
  const shown = await output(id);
  const problem = 'La cuenta no dio permiso para escribir el primer comentario: hay que reconectarla o quitarlo.';
  assert.deepEqual(shown.destinations.map(({ network, comment, problems }) => [network, comment, problems]), [['instagram', 'sin-permiso', [problem]], ['linkedin', 'permitido', undefined]]);
  assert.equal(shown.blocked, `Squai en Instagram: ${problem}`);
  await confirm(id, shown.seen, AT, 409);
  assert.throws(() => lifecycle.edit(ctx, id, { status: 'aprobada', scheduled_at: AT }), /no dio permiso/, 'la otra forma de aprobar responde lo mismo');
  assert.deepEqual([item(id).status, instagram.published.length], ['revision', 0]);
  // Quitar el canal es decisión de la persona, y pide mirar de nuevo el conjunto.
  lifecycle.deactivateChannel(ctx, id, 'squai', 'instagram');
  await confirm(id, shown.seen, AT, 409);
  assert.equal((await seenIn(id, 'linkedin')).problems, undefined);
  await confirm(id, (await output(id)).seen);
});

test('cada formato dice por dónde sale y con qué', async () => {
  const { ctx, connect, output, api } = await scene();
  connect('instagram');
  connect('linkedin');
  const seen = async (format: 'post' | 'reel' | 'motion' | 'story' | 'texto') => {
    const { id } = lifecycle.create(ctx, { title: format, format, profile_id: 'squai' }, BOTH.filter(({ network }) => formatFits(format, network)));
    const { destinations } = await output(id);
    const view = (await api('GET', `items/${id}`)) as ItemView;
    assert.equal(destinations.length, view.publications?.length, 'están todos');
    return destinations.map((destination) => [destination.network, destination.format, destination.document]);
  };
  const both = (format: string) => [['instagram', format, undefined], ['linkedin', format, undefined]];
  assert.deepEqual(await seen('post'), both('post'));
  assert.deepEqual(await seen('reel'), both('reel'));
  assert.deepEqual(await seen('motion'), both('motion'));
  assert.deepEqual(await seen('story'), [['instagram', 'story', undefined]]);
  assert.deepEqual(await seen('texto'), [['linkedin', 'texto', undefined]]);
});
