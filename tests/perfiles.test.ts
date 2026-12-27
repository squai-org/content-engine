import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { createStore } from '../src/server/db.ts';
import type { Taxonomy } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { createContext } from '../src/server/wiring.ts';
import { login, proposal, setup } from './support.ts';

const SQUAI = 'bases/perfiles/squai';

/** Todos los archivos del workspace (ruta con '/') y su contenido. */
function snapshot(root: string, dir = ''): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(join(root, dir))) {
    const path = dir ? `${dir}/${entry}` : entry;
    if (statSync(join(root, path)).isDirectory()) Object.assign(files, snapshot(root, path));
    else files[path] = readFileSync(join(root, path), 'utf8');
  }
  return files;
}

/** Un historial de dos versiones como lo dejaba la versión anterior en `.versiones/<ruta>.json`. */
function withHistory(root: string, file: string): void {
  const current = readFileSync(join(root, file), 'utf8');
  const history = [
    { id: 1, at: '2026-11-01T10:00:00.000Z', origin: 'inicial', size: 5, content: 'antes' },
    { id: 2, at: '2026-11-02T10:00:00.000Z', origin: 'archivos', size: Buffer.byteLength(current), content: current },
  ];
  const path = join(root, '.versiones', `${file}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(history));
}

/** El workspace de ejemplo tal como lo dejaba la versión anterior: todo en la raíz, con historial y research. */
function oldWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'ce-perfil-'));
  cpSync(resolve('tests/fixtures/workspace'), root, { recursive: true });
  mkdirSync(join(root, 'research'), { recursive: true });
  writeFileSync(join(root, 'research/2026-11-23.md'), '# Research semanal\n\nSemana del 2026-11-23 al 2026-11-29.\n');
  for (const file of ['bases/voz-y-tono.md', 'bases/servicios/grow.md', 'templates/editorial.html', '.claude/skills/carrusel-squai/SKILL.md', 'research/2026-11-23.md']) {
    withHistory(root, file);
  }
  return root;
}

test('un workspace existente se migra al perfil squai al arrancar: conserva contenido e historial y correr dos veces no cambia nada', () => {
  const root = oldWorkspace();
  const before = snapshot(root);

  const workspace = createWorkspace(root);
  const after = snapshot(root);

  // Lo de Squai vive ahora en la carpeta del perfil, con el mismo contenido.
  const moved: [string, string][] = [
    ['bases/voz-y-tono.md', `${SQUAI}/voz-y-tono.md`],
    ['bases/estrategia.md', `${SQUAI}/estrategia.md`],
    ['bases/servicios/grow.md', `${SQUAI}/servicios/grow.md`],
    ['templates/editorial.html', `${SQUAI}/templates/editorial.html`],
    ['templates/tokens.css', `${SQUAI}/templates/tokens.css`],
    ['research/2026-11-23.md', `${SQUAI}/research/2026-11-23.md`],
    ['.claude/skills/carrusel-squai/SKILL.md', `${SQUAI}/skills/carrusel-squai/SKILL.md`],
    ['.claude/skills/post-foto-squai/references/image-search.md', `${SQUAI}/skills/post-foto-squai/references/image-search.md`],
  ];
  for (const [from, to] of moved) {
    assert.equal(after[to], before[from], to);
    assert.equal(after[from], undefined, from);
  }
  for (const dir of ['templates', 'research', 'bases/servicios', '.claude/skills/carrusel-squai']) {
    assert.ok(!existsSync(join(root, dir)), dir);
  }
  // Lo compartido queda en la raíz: agentes, skills genéricas de formato y manifiesto; nacen las reglas de Instagram.
  for (const file of ['.claude/agents/productor.md', '.claude/skills/copy-instagram/SKILL.md', '.claude/skills/video-reel/SKILL.md', 'contexto/manifiesto.md']) {
    assert.equal(after[file], before[file], file);
  }
  assert.match(after['redes/instagram.md'], /Instagram/);
  // La skill del template apunta a sus referencias en su nueva carpeta.
  assert.match(after[`${SQUAI}/skills/post-foto-squai/SKILL.md`], new RegExp(`${SQUAI}/skills/post-foto-squai/references/template-rules\\.md`));
  assert.doesNotMatch(after[`${SQUAI}/skills/post-foto-squai/SKILL.md`], /\.claude\/skills\/post-foto-squai/);

  // Archivos muestra lo mismo que antes, con el historial de cada archivo movido.
  assert.deepEqual(workspace.profile('squai').list('bases'), ['DESIGN.md', 'estrategia.md', 'ficha.md', 'icp.md', 'personajes.md', 'research.md', 'sistema-de-diseno.md', 'sistema-de-video.md', 'voz-y-tono.md']);
  assert.deepEqual(workspace.profile('squai').list('servicios'), ['grow.md', 'learn.md', 'one.md']);
  assert.ok(workspace.profile('squai').list('templates').includes('editorial.html'));
  assert.ok(workspace.profile('squai').list('skills').includes('carrusel-squai'));
  assert.ok(workspace.profile('squai').list('skills').includes('copy-instagram'));
  assert.deepEqual(workspace.profile('squai').list('redes'), ['instagram.md']);
  for (const [kind, name] of [['bases', 'voz-y-tono.md'], ['servicios', 'grow.md'], ['templates', 'editorial.html'], ['skills', 'carrusel-squai'], ['research', '2026-11-23.md']] as const) {
    const versions = workspace.profile('squai').versions(kind, name);
    assert.deepEqual(versions.map((entry) => [entry.id, entry.origin]), [[2, 'archivos'], [1, 'inicial']], `${kind}/${name}`);
    assert.equal(workspace.profile('squai').version(kind, name, 1)?.content, 'antes');
  }

  createWorkspace(root);
  assert.deepEqual(snapshot(root), after);
});

test('la migración no pisa ni borra lo que ya existe en el perfil con otro contenido', () => {
  const root = oldWorkspace();
  mkdirSync(join(root, SQUAI), { recursive: true });
  writeFileSync(join(root, SQUAI, 'icp.md'), '# ICP del perfil\n');
  const old = readFileSync(join(root, 'bases/icp.md'), 'utf8');

  createWorkspace(root);
  assert.equal(readFileSync(join(root, SQUAI, 'icp.md'), 'utf8'), '# ICP del perfil\n');
  assert.equal(readFileSync(join(root, 'bases/icp.md'), 'utf8'), old);
});

test('un workspace nuevo nace con el perfil squai y solo los archivos mínimos', () => {
  const root = mkdtempSync(join(tmpdir(), 'ce-nuevo-'));
  const workspace = createWorkspace(root);
  const files = Object.keys(snapshot(root)).filter((file) => !file.startsWith('.versiones/')).sort();
  assert.deepEqual(files, [
    '.claude/agents/bibliotecario.md',
    '.claude/agents/coordinador.md',
    '.claude/agents/critico.md',
    '.claude/agents/evaluador.md',
    '.claude/agents/explorador.md',
    '.claude/agents/memoria.md',
    '.claude/agents/planner.md',
    '.claude/agents/productor.md',
    '.claude/agents/revisor.md',
    `${SQUAI}/DESIGN.md`,
    `${SQUAI}/estrategia.md`,
    `${SQUAI}/ficha.md`,
    `${SQUAI}/icp.md`,
    `${SQUAI}/personajes.md`,
    `${SQUAI}/research.md`,
    `${SQUAI}/sistema-de-diseno.md`,
    `${SQUAI}/sistema-de-video.md`,
    `${SQUAI}/voz-y-tono.md`,
    'contexto/manifiesto.md',
    'redes/instagram.md',
  ]);
  assert.deepEqual(workspace.profile('squai').templatesFor({ format: 'motion' }).map((template) => template.name), []);
});

test('nace la tabla de perfiles con squai, de tipo empresa', () => {
  const { ctx } = setup(async () => proposal);
  assert.deepEqual(ctx.store.listProfiles(), [{ id: 'squai', name: 'Squai', type: 'empresa', avatar: '', active: false }]);
});

test('una base con la columna avatar en perfiles la pierde al arrancar: la foto sale del canal', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'ce-')), 'content.db');
  const old = new DatabaseSync(path);
  old.exec("CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT '')");
  old.exec("INSERT INTO profiles (id, name, type, avatar) VALUES ('squai', 'Squai', 'empresa', 'https://viejo/foto.jpg')");
  old.close();
  const store = createStore(path);
  assert.deepEqual(store.listProfiles(), [{ id: 'squai', name: 'Squai', type: 'empresa', avatar: '', active: false }]);
  store.close();
  const columns = (new DatabaseSync(path).prepare('PRAGMA table_info(profiles)').all() as { name: string }[]).map((column) => column.name);
  assert.deepEqual(columns, ['id', 'name', 'type']);
});

test('arrancar sin marcas de palabra no modifica la taxonomía ni exige palabra a sus CTA', () => {
  const { ctx } = setup(async () => proposal);
  const root = ctx.workspace.root;
  const dir = join(root, 'bases/perfiles/acme');
  mkdirSync(dir, { recursive: true });
  const saved = { pillars: ['Logística'], ctas: ['Cotizar', 'Consultar'] };
  writeFileSync(join(dir, 'taxonomia.json'), JSON.stringify(saved));
  const before = snapshot(root);
  const workspace = createWorkspace(root);
  assert.deepEqual(workspace.storedTaxonomy('acme'), saved);
  assert.equal(workspace.requiresCtaWord({ profile_id: 'acme', cta: 'Cotizar' }), false);
  assert.deepEqual(snapshot(root), before);
});

test('la taxonomía guardada pasa al perfil squai al arrancar, una sola vez', async () => {
  const { ctx } = setup(async () => proposal);
  const saved = { pillars: ['Anti-humo'], services: ['One'], funnel: ['TOFU'], ctas: ['Lista de espera'] };
  // La versión anterior guardaba la taxonomía en la base y no tenía archivo.
  rmSync(join(ctx.workspace.root, SQUAI, 'taxonomia.json'));
  ctx.store.setSetting('taxonomy', saved);
  const { queue: _, ...parts } = ctx;

  const restarted = createContext(parts);
  const app = createApp(restarted);
  const headers = { cookie: await login(app) };
  const status = async () => ((await (await app.request('/api/profiles/squai/taxonomy', { headers })).json()) as Taxonomy);
  assert.deepEqual((await status()).pillars, ['Anti-humo']);
  assert.deepEqual((await status()).services, ['One']);
  assert.ok((await status()).hooks.length > 0);
  assert.ok(existsSync(join(ctx.workspace.root, SQUAI, 'taxonomia.json')));
  // Ya migrada, la taxonomía de antes no queda copiada en la base.
  assert.equal(restarted.store.getSetting('taxonomy', null), null);

  await app.request('/api/profiles/squai/taxonomy', { method: 'PUT', headers, body: JSON.stringify({ ...saved, pillars: ['Nuevo'] }) });
  createContext(parts);
  assert.deepEqual((await status()).pillars, ['Nuevo']);
});

test('productor y revisor reciben del perfil squai las mismas bases, fichas, skills y templates que antes', async () => {
  const inputs: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => {
    inputs.push(input);
    return input.agent === 'revisor' ? { ...proposal, learning: '' } : proposal;
  });
  const item = lifecycle.create(ctx, { title: 'Carrusel', format: 'carrusel', service: 'Grow' });
  await ctx.queue.work();
  lifecycle.edit(ctx, item.id, { status: 'ajustes', annotations: [{ target: 'copy', text: 'Más corto.' }] });
  await ctx.queue.work();

  const [productor, revisor] = inputs;
  assert.deepEqual([productor.agent, revisor.agent], ['productor', 'revisor']);
  const voz = readFileSync(join(ctx.workspace.root, SQUAI, 'voz-y-tono.md'), 'utf8').split(/\r?\n/)[2];
  const grow = readFileSync(join(ctx.workspace.root, SQUAI, 'servicios/grow.md'), 'utf8').split(/\r?\n/)[2];
  for (const input of [productor, revisor]) {
    assert.ok(input.prompt.includes(voz), `${input.agent}: voz y tono`);
    assert.ok(input.prompt.includes(grow), `${input.agent}: ficha de Grow`);
    assert.match(input.prompt, /<skill nombre="carrusel-squai">/, input.agent);
    // La skill del template que el agente precargaba desde su frontmatter llega ahora desde el perfil.
    assert.match(input.prompt, /<skill nombre="post-foto-squai">/, input.agent);
    assert.match(input.prompt, /Templates disponibles[^\n]*carrusel-squai\.html/, input.agent);
  }
});
