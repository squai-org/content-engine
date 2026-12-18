import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { DAY_MS, type Item, type ItemView } from '../src/server/domain.ts';
import { perfilDePieza } from '../src/server/insumos.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, proposal, reach, setup } from './support.ts';

/** Cada archivo bajo `root` con la huella de sus bytes, por ruta relativa. */
function tree(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(root, path).split('\\').join('/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  if (existsSync(root)) walk(root);
  return files;
}

/** Lo que queda en disco de la pieza, fuera del workspace: cualquier ruta que la nombre. */
const leftovers = (dataDir: string, id: string) =>
  Object.keys(tree(dataDir)).filter((path) => !path.startsWith('workspace/') && path.includes(id));

/** Una pieza publicada con todo lo que deja su vida: versiones viejas, material, boceto e insumos con copias comunes. */
async function published() {
  const world = setup(async () => structuredClone(proposal));
  const { ctx, clock, instagram } = world;
  instagram.connected = true;
  const item = await reach(ctx, 'aprobada');
  const write = (path: string, bytes = 'x') => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  };
  const media = join(ctx.config.dataDir, 'media', item.id);
  for (const asset of item.assets) write(join(ctx.config.dataDir, 'media', asset), `final ${asset}`);
  write(join(media, 'v0-1.jpg'));
  write(join(media, 'material-original.mov'));
  write(join(ctx.config.dataDir, 'bocetos', item.id, 'hoja.json'));
  // La pieza usó un ícono común: queda copiado en sus insumos.
  assert.ok(perfilDePieza(ctx, item).videoAsset('icons/star.svg'));
  assert.ok(existsSync(join(ctx.config.dataDir, 'insumos', item.id, 'compartidos', 'assets/video/icons/star.svg')));
  const base = tree(ctx.workspace.root);
  clock.advance(DAY_MS + 60000);
  await lifecycle.publishDue(ctx);
  const done = ctx.store.getItem(item.id) as Item;
  assert.equal(done.status, 'publicada');
  return { ...world, item: done, base };
}

test('una pieza publicada se limpia a los 3 días y no antes: queda solo el archivo publicado y la base intacta', async () => {
  const { ctx, clock, item, base } = await published();
  assert.equal(item.finished_at, ctx.now().toISOString(), 'publicada en todos sus canales, terminó');

  clock.advance(3 * DAY_MS - 60000);
  assert.deepEqual(lifecycle.purgeFinished(ctx), [], 'antes de 3 días no se borra nada');
  assert.ok(existsSync(join(ctx.config.dataDir, 'insumos', item.id)));

  clock.advance(2 * 60000);
  assert.deepEqual(lifecycle.purgeFinished(ctx), [item.id]);
  assert.deepEqual(
    leftovers(ctx.config.dataDir, item.id).sort(),
    item.assets.map((asset) => `media/${asset}`).sort(),
    'de la pieza solo queda el archivo que usan sus publicaciones',
  );
  for (const asset of item.assets) assert.equal(readFileSync(join(ctx.config.dataDir, 'media', asset), 'utf8'), `final ${asset}`);
  assert.deepEqual(tree(ctx.workspace.root), base, 'los archivos de la base no se borran ni se tocan');
  assert.equal(ctx.store.listPublications(item.id)[0].permalink, 'https://instagram.com/p/x', 'el enlace de la publicación sigue');

  // Repetirla no cambia nada.
  assert.deepEqual(lifecycle.purgeFinished(ctx), []);
  assert.equal(ctx.store.listEvents(item.id).filter((event) => event.kind === 'limpieza').length, 1);
});

test('una pieza limpia no se reproduce: la API lo dice y la vista explica por qué', async () => {
  const { ctx, clock, item } = await published();
  clock.advance(3 * DAY_MS + 60000);
  lifecycle.purgeFinished(ctx);
  const app = createApp(ctx);
  const cookie = await login(app);
  const response = await app.request(`/api/items/${item.id}/versions/1/reproduce`, { method: 'POST', headers: { cookie } });
  assert.equal(response.status, 409);
  assert.match(((await response.json()) as { error: string }).error, /se borraron sus insumos: sus versiones ya no se reproducen/);
  const view = (await (await app.request(`/api/items/${item.id}`, { headers: { cookie } })).json()) as ItemView;
  assert.ok(view.cleaned_at);
  assert.deepEqual(view.versions, []);
  assert.equal(view.perfil_actual, false);
});

test('una pieza que no terminó conserva sus insumos aunque pasen los días', async () => {
  const { ctx, clock, instagram } = setup(async () => structuredClone(proposal));
  instagram.connected = true;
  const pending = await reach(ctx, 'revision');
  const failing = await reach(ctx, 'aprobada');
  clock.advance(DAY_MS + 60000);
  instagram.failure = 'Instagram: token vencido';
  await lifecycle.publishDue(ctx);
  assert.equal(ctx.store.getItem(failing.id)?.status, 'error');

  clock.advance(30 * DAY_MS);
  assert.deepEqual(lifecycle.purgeFinished(ctx), []);
  for (const item of [pending, failing]) {
    assert.ok(existsSync(join(ctx.config.dataDir, 'insumos', item.id)), 'sin terminar, sus insumos siguen');
    assert.equal(ctx.store.getItem(item.id)?.cleaned_at, null);
  }
  // Y se sigue reproduciendo.
  lifecycle.reproduceVersion(ctx, pending.id, 1);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(pending.id)?.iteration, 2);
});

test('borrar una pieza borra enseguida sus insumos, medios y su boceto pendiente', async () => {
  const { ctx, item } = await published();
  assert.ok(existsSync(join(ctx.config.dataDir, 'bocetos', item.id)));
  await lifecycle.remove(ctx, item.id);
  assert.equal(existsSync(join(ctx.config.dataDir, 'bocetos', item.id)), false);
  assert.deepEqual(leftovers(ctx.config.dataDir, item.id), []);
});
