/**
 * Ensayo de pasar V2 a la raíz y de volver atrás (#230), con dos instalaciones en carpetas temporales, dos perfiles y redes
 * simuladas: V1 en la raíz con sus datos, y V2 en `/v2`, que se promueve con los suyos. Los scripts del servidor y Caddy
 * quedan fuera. Se ejecuta solo: `node --test tests/ensayo-del-corte.test.ts`.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { Conversation, LibraryEntry } from '../src/server/domain.ts';
import { migrateAll } from '../src/server/editorial.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { copies, login, proposal, setup, slide } from './support.ts';

const ROOT = 'https://ce.test';
const V2 = `${ROOT}/v2`;
const DUE = '2027-01-05T15:00:00.000Z';

/** Cada archivo de una carpeta con su huella. */
const files = (root: string, dir = ''): Record<string, string> =>
  Object.fromEntries(readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name);
    return statSync(join(root, path)).isDirectory() ? Object.entries(files(root, path)) : [[path, createHash('sha256').update(readFileSync(join(root, path))).digest('hex')]];
  }));

/** Arranca la app sobre una carpeta de datos, como lo hace el servidor. `sent` es lo que recibió la red, de quien sea. */
function start(dataDir: string, url: string, at: string, sent: string[], secret = 'secreto') {
  const { ctx, clock, instagram } = setup(async (input) => (input.agent === 'coordinador'
    ? { respuesta: 'Listo.', piezas: [] }
    : { ...structuredClone(proposal), slides: [slide], copies: copies(`Texto de ${input.profile}.`, `${input.profile}/instagram`) }), { PUBLIC_URL: url, SESSION_SECRET: secret }, { dataDir });
  clock.set(at);
  const { store } = ctx;
  const publish = instagram.publish;
  instagram.publish = async (channel, publication, sending) => {
    const done = await publish(channel, publication, sending);
    sent.push(`${channel.profile_id}: ${publication.caption}`);
    return done;
  };
  migrateAll(ctx);
  lifecycle.recover(ctx);
  const app = createApp(ctx);
  const call = async (method: string, path: string, cookie: string, body?: unknown) => app.request(path, {
    method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { ctx, store, app, call, instagram, clock, stop: () => store.close() };
}
type App = ReturnType<typeof start>;

const drain = async ({ ctx }: App) => {
  while (await ctx.queue.work());
};

/** Una pieza de un perfil, producida y con fecha. */
async function piece(app: App, profile_id: string, title: string, scheduled_at: string | null) {
  const { id } = lifecycle.create(app.ctx, { title, format: 'post', profile_id });
  lifecycle.requestRun(app.ctx, 'produce', id);
  await drain(app);
  if (app.store.getItem(id)?.status === 'preproduccion') lifecycle.approve(app.ctx, id);
  await drain(app);
  assert.equal(app.store.getItem(id)?.status, 'revision', app.store.getItem(id)?.error ?? '');
  if (scheduled_at) lifecycle.edit(app.ctx, id, { status: 'aprobada', scheduled_at });
  return id;
}

/** V1 y V2 con datos de dos perfiles. Lo de cada una es solo suyo. */
async function installed() {
  const base = mkdtempSync(join(tmpdir(), 'ce-corte-'));
  const [v1, v2] = ['v1', 'v2'].map((name) => join(base, name));
  for (const dir of [v1, v2]) mkdirSync(dir);
  const sent: string[] = [];
  const ids: Record<string, string> = {};
  for (const [dir, url, name] of [[v1, ROOT, 'V1'], [v2, V2, 'V2']]) {
    const app = start(dir, url, '2027-01-04T12:00:00Z', sent, name);
    for (const { id } of app.store.listHooks()) app.store.updateHook(id, { enabled: false });
    app.store.createProfile({ id: 'acme', name: 'Acme', type: 'empresa' });
    app.ctx.workspace.createProfile('acme');
    for (const profile of ['squai', 'acme']) {
      app.store.saveChannel(profile, 'instagram', { accountId: `ig-${profile}`, username: profile, avatar: '', token: `tok-${name}`, expiresAt: null });
      app.ctx.workspace.files(profile, true).write('servicios', 'taller.md', `# Taller de ${profile} en ${name}\n`, 'chat');
    }
    if (name === 'V2') {
      for (const profile of ['squai', 'acme']) {
        ids[`${profile}-publicada`] = await piece(app, profile, `Publicada de ${profile}`, '2027-01-04T12:30:00.000Z');
        ids[`${profile}-programada`] = await piece(app, profile, `Programada de ${profile}`, DUE);
        ids[`${profile}-revision`] = await piece(app, profile, `En revisión de ${profile}`, null);
      }
      app.clock.set('2027-01-04T12:31:00Z');
      await lifecycle.publishDue(app.ctx);
    } else ids.v1 = await piece(app, 'squai', 'Solo de V1', null);
    app.stop();
  }
  sent.length = 0;
  return { base, v1, v2, sent, ids };
}

/** Lo que una persona reconocería de sus datos. */
const seen = ({ store }: App) => ({
  perfiles: store.listProfiles(),
  piezas: store.listItems().map(({ id, title, status, scheduled_at, spec }) => ({ id, title, status, scheduled_at, spec })),
  salidas: store.listItems().flatMap(({ id }) => store.listPublications(id).map(({ profile_id, status, copy, permalink }) => [id, profile_id, status, copy, permalink])),
});

test('V2 pasa a la raíz con sus datos, publica una vez y vuelve a /v2 sin perder ni repetir nada', async () => {
  const { v1, v2, sent, ids } = await installed();
  const v1Files = files(v1);

  let app = start(v2, V2, '2027-01-04T13:00:00Z', sent, 'V2');
  const before = seen(app);
  const old = await login(app.app);
  assert.match(old, /^ce_session_v2=/);
  const { id: thread } = (await (await app.call('POST', '/api/profiles/acme/conversations', old, { key: crypto.randomUUID(), text: 'Guarda este hilo', refs: [], attachments: [] })).json()) as Conversation;
  await app.ctx.queue.work('chat');
  app.stop();
  const workspace = files(join(v2, 'workspace'));

  // La misma carpeta, en la raíz.
  app = start(v2, ROOT, '2027-01-04T14:00:00Z', sent, 'V2');
  assert.deepEqual(files(join(v2, 'workspace')), workspace, 'cambiar de dirección no toca los archivos');
  assert.deepEqual(seen(app), before);
  assert.equal(app.store.getItem(ids.v1), null, 'lo que solo tenía V1 no se importa');
  for (const profile of ['squai', 'acme']) assert.match(app.ctx.workspace.files(profile).read('servicios', 'taller.md') ?? '', /en V2/);
  assert.equal((await app.call('GET', '/api/profiles', old)).status, 401, 'la sesión de /v2 no sirve en la raíz');
  const cookie = await login(app.app);
  assert.match(cookie, /^ce_session=/);
  assert.equal(((await (await app.call('GET', `/api/profiles/acme/conversations/${thread}`, cookie)).json()) as { messages: unknown[] }).messages.length, 2, 'el hilo sigue');
  assert.deepEqual(await (await app.app.request('/api/health')).json(), {
    ok: true, busy: false, base: '/', commit: 'testsha',
  }, 'la salud de la raíz');
  const back = await app.call('GET', '/api/connections/instagram/callback?error=denied', cookie);
  assert.match(back.headers.get('location') ?? '', /^\/\?conexion=error/, 'la vuelta de una red cae en la raíz');
  const [image] = app.store.getItem(ids['acme-revision'])?.assets ?? [];
  assert.equal((await app.app.request(`/media/${image}`, { headers: { cookie } })).status, 200, 'sus imágenes se ven');
  const library = (await (await app.call('GET', '/api/library?scope=acme', cookie)).json()) as LibraryEntry[];
  assert.ok(!JSON.stringify(library).includes('/v2/'), 'ninguna dirección de la Biblioteca apunta a la de antes');

  app.clock.set('2027-01-05T15:00:30Z');
  await lifecycle.publishDue(app.ctx);
  await lifecycle.publishDue(app.ctx);
  assert.deepEqual(sent.toSorted(), ['acme: Texto de acme.', 'squai: Texto de squai.']);
  const after = seen(app);
  app.stop();

  // De vuelta a /v2, con lo que pasó en la raíz.
  app = start(v2, V2, '2027-01-05T16:00:00Z', sent, 'V2');
  await lifecycle.publishDue(app.ctx);
  assert.equal(sent.length, 2, 'volver no repite un envío');
  assert.deepEqual(seen(app), after);
  assert.equal((await app.call('GET', '/api/profiles', old)).status, 200, 'la sesión de /v2 vuelve a servir');
  app.stop();
  assert.deepEqual(files(v1), v1Files, 'V1 queda como estaba');

  // Nada guardado depende de la dirección en que corrió: ni en la base, salvo los registros, ni en los archivos.
  const db = new DatabaseSync(join(v2, 'content.db'), { readOnly: true });
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(({ name }) => name).filter((name) => name !== 'logs');
  const tied = (text: string) => text.includes(V2) || /["'(]\/v2\//.test(text);
  assert.deepEqual(tables.filter((table) => tied(JSON.stringify(db.prepare(`SELECT * FROM "${table}"`).all()))), []);
  db.close();
  assert.deepEqual(Object.keys(files(join(v2, 'workspace'))).filter((path) => tied(readFileSync(join(v2, 'workspace', path), 'utf8'))), []);
});

test('un corte a mitad de un envío queda por comprobar y no se repite al arrancar en la raíz', async () => {
  const { v2, sent, ids } = await installed();
  let app = start(v2, V2, '2027-01-05T15:00:10Z', sent, 'V2');
  app.instagram.cut = { squai: 'salio' };
  await lifecycle.publishDue(app.ctx);
  assert.equal(app.store.listPublications(ids['squai-programada'])[0].status, 'por-comprobar');
  app.stop();
  const before = sent.length;

  app = start(v2, ROOT, '2027-01-05T15:00:40Z', sent, 'V2');
  await lifecycle.publishDue(app.ctx);
  assert.equal(sent.length, before);
  assert.equal(app.store.listPublications(ids['squai-programada'])[0].status, 'por-comprobar', 'espera a saber, no lo repite');
  app.stop();
});

test('un respaldo repetiría lo que salió después: se ve antes de arrancarlo y se le anota', async () => {
  const { base, v2, sent, ids } = await installed();
  const backup = join(base, 'respaldo');
  cpSync(v2, backup, { recursive: true });
  let app = start(v2, ROOT, '2027-01-05T15:00:30Z', sent, 'V2');
  await lifecycle.publishDue(app.ctx);
  app.stop();
  assert.equal(sent.length, 2);

  const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/conciliar.ts', join(v2, 'content.db'), join(backup, 'content.db'), ...args], { encoding: 'utf8' });
  const untouched = files(backup);
  const report = run();
  assert.equal(report.status, 1, report.stderr);
  assert.match(report.stdout, /Salieron o pudieron salir, y la otra no lo sabe: 2\n[^]*Programada de (squai|acme) · (squai|acme)\/instagram · publicada/);
  assert.deepEqual(files(backup)['content.db'], untouched['content.db'], 'mirar no cambia nada');
  const noted = run('--anotar');
  assert.equal(noted.status, 0, noted.stdout + noted.stderr);

  app = start(backup, V2, '2027-01-05T16:00:00Z', sent, 'V2');
  await lifecycle.publishDue(app.ctx);
  assert.equal(sent.length, 2, 'el respaldo no los envía otra vez');
  for (const profile of ['squai', 'acme']) {
    const id = ids[`${profile}-programada`];
    assert.equal(app.store.getItem(id)?.status, 'publicada');
    assert.equal(app.store.listPublications(id)[0].permalink, 'https://instagram.com/p/x');
    assert.equal(app.store.getItem(ids[`${profile}-revision`])?.status, 'revision', 'lo demás sigue como en el respaldo');
  }
  app.stop();
});

test('el respaldo diario de V2 lleva todo lo que no se puede volver a crear', { skip: process.platform === 'win32' }, () => {
  // Lo que cada módulo guarda bajo la carpeta de datos, salvo lo que se rehace o está a medias.
  const REBUILT = ['cache', 'bocetos', 'cargas', 'trabajo'];
  const source = readdirSync('src/server', { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.ts')).map((path) => readFileSync(join('src/server', path), 'utf8')).join('\n');
  const kept = [...new Set([...source.matchAll(/dataDir(?: as string)?, '([a-z]+)'/g)].map(([, name]) => name))].filter((name) => !REBUILT.includes(name));
  assert.ok(kept.includes('adjuntos') && kept.includes('montajes'), kept.join(', '));

  // El script del repositorio, con sus rutas en una carpeta temporal y un sqlite3 que solo copia.
  const base = mkdtempSync(join(tmpdir(), 'ce-respaldo-'));
  const [data, dest, bin] = ['data', 'dest', 'bin'].map((name) => join(base, name));
  for (const name of [...kept, 'marca', 'montajes/trabajo']) {
    mkdirSync(join(data, name), { recursive: true });
    writeFileSync(join(data, name, 'algo.txt'), name);
  }
  writeFileSync(join(data, 'content.db'), 'base');
  for (const dir of [dest, bin]) mkdirSync(dir);
  writeFileSync(join(bin, 'sqlite3'), '#!/bin/bash\ncase "$3" in .backup*) cp "$2" "$(cut -d"\'" -f2 <<< "$3")";; *) echo ok;; esac\n', { mode: 0o755 });
  writeFileSync(join(bin, 'flock'), '#!/bin/bash\n', { mode: 0o755 });
  const script = readFileSync('deploy/v2/backup.sh', 'utf8').replace(/^dest=.*$/m, `dest=${dest}`).replace(/^data=.*$/m, `data=${data}`).replace('/run/content-engine-v2-deploy.lock', join(base, 'lock'));
  execFileSync('bash', ['-c', script], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  const [archive] = readdirSync(dest).filter((name) => name.endsWith('.tar.gz'));
  const saved = execFileSync('tar', ['-tzf', join(dest, archive)], { encoding: 'utf8' }).split('\n');
  assert.deepEqual([...kept.map((name) => `${name}/algo.txt`), 'content.db'].filter((path) => !saved.includes(path)), []);
  assert.ok(!saved.includes('montajes/trabajo/algo.txt'), 'lo que está a medias no se guarda');
});
