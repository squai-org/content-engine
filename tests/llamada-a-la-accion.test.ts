import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { createStore, restoreCtaWords } from '../src/server/db.ts';
import type { ItemView, Slide } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { createWorkspace, filesUnder } from '../src/server/workspace.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { fixtureWorkspace, linkedinAccount, login, offeredSkill, proposal, reach, setup, slide } from './support.ts';

const SKILL = 'llamada-a-la-accion';
const CTA = 246;
const skillPath = (profile: string) => `bases/perfiles/${profile}/skills/${SKILL}/SKILL.md`;
/** Una skill con lo que ese perfil pide en cada red; `nada` cuando la pieza no pide. */
const decides = (instagram: string, linkedin: string) => `---
name: ${SKILL}
description: Qué pide este perfil.
---

# Llamada a la acción

- instagram: ${instagram}
- linkedin: ${linkedin}
`;

/**
 * El agente falso cierra cada texto y la última lámina como dice la skill que le ofrecen, con las palabras de la skill.
 * Si no se la ofrecen, no pide nada.
 */
function closes(input: ExecutorInput) {
  const skill = offeredSkill(input, SKILL) ?? '';
  const asks = (network: string) => new RegExp(`^- ${network}: (.+)$`, 'm').exec(skill)?.[1].replace(/^nada$/, '') ?? '';
  const channels = [...input.prompt.matchAll(/<canal id="([^"]+)">/g)].map(([, id]) => id);
  const slides: Slide[] = [slide, slide, slide, { ...slide, title: asks('instagram') || 'La idea completa' }];
  return {
    ...structuredClone(proposal),
    slides,
    copies: channels.map((channel) => ({ channel, copy: ['Una idea completa.', asks(channel.split('/')[1])].filter(Boolean).join('\n\n'), first_comment: '' })),
    learning: '',
    learning_scope: 'global',
  };
}

/** Squai y Ana, cada una con Instagram y LinkedIn conectados y el workspace al día. */
async function world() {
  const inputs: ExecutorInput[] = [];
  const env = setup(async (input) => {
    inputs.push(input);
    return closes(input);
  });
  const { ctx } = env;
  profiles.create(ctx, { name: 'Ana', type: 'empresa', copyFrom: 'squai' });
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
  for (const id of ['squai', 'ana']) {
    ctx.store.saveChannel(id, 'instagram', { accountId: id, username: id, avatar: '', token: 'tok', expiresAt: null });
    ctx.store.saveChannel(id, 'linkedin', { ...linkedinAccount(ctx.now()), accountId: id });
  }
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await app.request(`/api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await response.json()) as T;
    assert.ok(response.ok, `${method} ${path} → ${JSON.stringify(data)}`);
    return data;
  };
  const saveSkill = (profile: string, content: string) => api('PUT', `files/skills/${SKILL}?profile=${profile}`, { content });
  /** Pide un carrusel por la API, lo produce la cola y lo devuelve como lo ve la persona. */
  const produce = async (profile_id: string, more: object = {}) => {
    const { id } = await api<ItemView>('POST', 'items', { profile_id, title: 'Qué delegar', format: 'carrusel', channels: ['instagram', 'linkedin'].map((network) => ({ profile_id, network })), ...more });
    await ctx.queue.work();
    const item = await api<ItemView>('GET', `items/${id}`);
    assert.equal(item.status, 'revision', item.error ?? '');
    return item;
  };
  return { ...env, inputs, api, saveSkill, produce };
}

const copiesOf = (item: ItemView) => Object.fromEntries((item.publications ?? []).map(({ profile_id, network, copy }) => [`${profile_id}/${network}`, copy]));

test('cada perfil cierra sus piezas como dice su skill, distinta en Instagram y en LinkedIn', async () => {
  const { inputs, saveSkill, produce } = await world();
  await saveSkill('squai', decides('Escríbenos por mensaje y te contamos.', 'Cuéntanos en qué paso se frenó tu equipo.'));
  await saveSkill('ana', decides('Guárdala para tu próxima obra.', 'Pide tu visita en ana.test/visitas.'));

  const squai = await produce('squai');
  assert.deepEqual(copiesOf(squai), {
    'squai/instagram': 'Una idea completa.\n\nEscríbenos por mensaje y te contamos.',
    'squai/linkedin': 'Una idea completa.\n\nCuéntanos en qué paso se frenó tu equipo.',
  });
  assert.equal(squai.spec?.slides.at(-1)?.title, 'Escríbenos por mensaje y te contamos.', 'también en la composición');
  const ana = await produce('ana');
  assert.deepEqual(copiesOf(ana), {
    'ana/instagram': 'Una idea completa.\n\nGuárdala para tu próxima obra.',
    'ana/linkedin': 'Una idea completa.\n\nPide tu visita en ana.test/visitas.',
  });
  assert.deepEqual(inputs.map(({ profile }) => profile), ['squai', 'ana'], 'un intento por pieza');

  // Dos piezas seguidas pueden pedir lo mismo con las mismas palabras.
  assert.deepEqual(copiesOf(await produce('squai')), copiesOf(squai));
  assert.equal(inputs.length, 3);
});

test('una pieza sin llamada a la acción se produce, se corrige y se aprueba sin que nadie se la pida', async () => {
  const { ctx, inputs, saveSkill, produce, api } = await world();
  await saveSkill('squai', decides('nada', 'nada'));
  const item = await produce('squai', { cta: 'Diagnóstico' });
  assert.deepEqual(copiesOf(item), { 'squai/instagram': 'Una idea completa.', 'squai/linkedin': 'Una idea completa.' });
  assert.equal(inputs.length, 1);

  await api('PATCH', `items/${item.id}`, { status: 'ajustes', annotations: [{ target: 'general', text: 'Más directo.' }] });
  await ctx.queue.work();
  assert.equal(inputs.length, 2, 'la corrección tampoco se devuelve');
  await api('PATCH', `items/${item.id}`, { status: 'aprobada', scheduled_at: new Date(ctx.now().getTime() + 86400000).toISOString() });
  const approved = await api<ItemView>('GET', `items/${item.id}`);
  assert.equal(approved.status, 'aprobada');
  assert.deepEqual(copiesOf(approved), copiesOf(item));
});

test('cambiar la skill de un perfil rige su siguiente pieza sin desplegar, y se puede volver a la versión anterior', async () => {
  const { saveSkill, produce, api } = await world();
  await saveSkill('squai', decides('Guárdala.', 'nada'));
  await saveSkill('ana', decides('nada', 'nada'));
  assert.match(copiesOf(await produce('squai'))['squai/instagram'], /Guárdala\.$/);

  await saveSkill('squai', decides('Escríbenos.', 'nada'));
  assert.match(copiesOf(await produce('squai'))['squai/instagram'], /Escríbenos\.$/);
  assert.equal(copiesOf(await produce('ana'))['ana/instagram'], 'Una idea completa.', 'el otro perfil no cambia');

  const [, before] = await api<{ id: number }[]>('GET', `files/skills/${SKILL}/versions?profile=squai`);
  await api('POST', `files/skills/${SKILL}/versions/${before.id}/restore?profile=squai`);
  assert.match(copiesOf(await produce('squai'))['squai/instagram'], /Guárdala\.$/);
});

test('el texto para la cuenta de otro perfil cierra con la skill de ese perfil y no recibe la llamada que eligió el dueño', async () => {
  const { ctx, inputs, saveSkill, produce } = await world();
  profiles.create(ctx, { name: 'José Rico', type: 'persona' });
  ctx.store.saveChannel('jose-rico', 'instagram', { accountId: 'jose', username: 'jose', avatar: '', token: 'tok', expiresAt: null });
  await saveSkill('squai', decides('Escríbenos por mensaje.', 'nada'));
  await saveSkill('jose-rico', decides('Cuéntame cómo lo haces tú.', 'nada'));
  const item = await produce('squai', { cta: 'Diagnóstico', channels: [{ profile_id: 'squai', network: 'instagram' }, { profile_id: 'jose-rico', network: 'instagram' }] });
  assert.deepEqual(copiesOf(item), {
    'squai/instagram': 'Una idea completa.\n\nEscríbenos por mensaje.',
    'jose-rico/instagram': 'Una idea completa.\n\nCuéntame cómo lo haces tú.',
  });
  const guest = inputs.find(({ profile }) => profile === 'jose-rico');
  assert.doesNotMatch(guest?.prompt ?? '', /Diagnóstico/);
});

test('un perfil nuevo nace con su skill, sin las decisiones del perfil del que copia el diseño', async () => {
  const { ctx, saveSkill, api } = await world();
  await saveSkill('squai', decides('SOLO DE SQUAI', 'nada'));
  profiles.create(ctx, { name: 'Lago', type: 'empresa', copyFrom: 'squai' });
  const { content } = await api<{ content: string }>('GET', `files/skills/${SKILL}?profile=lago`);
  assert.match(content, /## Lo que permite cada red/);
  assert.match(content, /## Lo que prefiere la marca/);
  assert.doesNotMatch(content, /SOLO DE SQUAI/);
});

/** Lo que nombra la palabra que se retiró, en cualquiera de sus formas. */
const WORD = /cta_word|palabra-de-cta|palabra de CTA|piezas_sin_repetir_palabra/i;

/** Un workspace con todo lo que traía la versión anterior, y otro perfil. */
function installed() {
  const { ctx } = setup(async () => null, {}, { updates: [] });
  profiles.create(ctx, { name: 'Ana', type: 'empresa' });
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number !== CTA));
  const { root } = ctx.workspace;
  const read = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null);
  const files = () => filesUnder(root, '.').map((path) => path.slice(2)).filter((path) => !path.startsWith('.versiones/'));
  const snapshot = () => Object.fromEntries(files().map((path) => [path, read(path)]));
  const update = () => applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === CTA));
  return { ctx, read, files, snapshot, update, write: (path: string, text: string) => writeFileSync(join(root, path), text) };
}

test('la actualización da la skill a cada perfil y quita la palabra de todo el workspace; revertirla lo deja como estaba', () => {
  const { ctx, read, files, snapshot, update } = installed();
  const before = snapshot();
  assert.ok(files().some((path) => WORD.test(read(path) ?? '')), 'antes la traía');
  update();

  assert.deepEqual(files().filter((path) => WORD.test(path) || WORD.test(read(path) ?? '')), []);
  for (const profile of ['squai', 'ana']) {
    for (const agent of ['planner', 'productor', 'revisor']) {
      const offered = ctx.workspace.profile(profile).agentContext(agent, 'post').skills.find(({ name }) => name === SKILL);
      assert.ok(offered?.own, `${agent} de ${profile}`);
      assert.match(offered.description, /cuándo no se pide nada/);
    }
  }
  // Lo que Squai ya tenía escrito sobre cómo cierra pasa a su skill, y no a la de otro perfil.
  assert.match(read(skillPath('squai')) ?? '', /Reservar mi cupo/);
  assert.doesNotMatch(read(skillPath('ana')) ?? '', /Reservar mi cupo/);
  assert.doesNotThrow(() => ctx.workspace.profile('squai').agentContext('productor', 'reel-grabado'));

  revertWorkspaceUpdate(ctx, CTA);
  assert.deepEqual(snapshot(), before);
});

/** Una instalación en disco, con la base y el workspace donde los busca el comando de la vuelta atrás. */
function onDisk() {
  const dataDir = mkdtempSync(join(tmpdir(), 'ce-atras-'));
  const { ctx: base } = setup(async () => null, {}, { updates: [] });
  const store = createStore(join(dataDir, 'content.db'));
  const ctx = { ...base, store, workspace: fixtureWorkspace(join(dataDir, 'workspace')) };
  const read = (path: string) => readFileSync(join(dataDir, 'workspace', path), 'utf8');
  /** Como `npm run cta:revert`, con la app detenida. */
  const revert = () => {
    store.close();
    return spawnSync(process.execPath, ['scripts/revert-cta.ts'], {
      encoding: 'utf8',
      env: { ...process.env, DATA_DIR: dataDir, ADMIN_PASSWORD: 'x', SESSION_SECRET: 'y'.repeat(32), PUBLIC_URL: 'https://ce.test' },
    });
  };
  return { ctx, read, revert };
}

test('volver a la versión anterior devuelve los documentos, y a un perfil creado después el valor que esa versión exige', () => {
  const { ctx, read, revert } = onDisk();
  const manifest = 'contexto/manifiesto.md';
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number !== CTA));
  const before = read(manifest);
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
  profiles.create(ctx, { name: 'Lago', type: 'empresa' });
  const design = 'bases/perfiles/lago/sistema-de-diseno.md';
  assert.doesNotMatch(read(design), WORD);

  const { status, stderr } = revert();
  assert.equal(status, 0, stderr);
  assert.equal(read(manifest), before);
  assert.match(read(design), /^cta\.piezas_sin_repetir_palabra: 10$/m);
});

test('la vuelta atrás se detiene si otra actualización escribió después en los mismos archivos', () => {
  const { ctx, read, revert } = onDisk();
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
  const manifest = read('contexto/manifiesto.md');
  const { status, stderr } = revert();
  assert.equal(status, 1);
  assert.match(stderr, /249.*respaldo/s);
  assert.equal(read('contexto/manifiesto.md'), manifest);
});

test('ningún documento de la app obliga a cerrar vendiendo: lo decide la skill, también en el perfil que copia el diseño', () => {
  const { ctx, read, files, update } = installed();
  update();
  profiles.create(ctx, { name: 'Lago', type: 'empresa', copyFrom: 'squai' });
  // La estrategia y los agentes son de la persona; el planner reparte la semana con la taxonomía hasta #235.
  const closing = files().filter((path) => /carrusel-squai\/SKILL\.md$|sistema-de-video\.md$|\/DESIGN\.md$|(?:video-reel|copy-instagram|diseno-pieza)\/SKILL\.md$/.test(path) && /cierre|[Úú]ltima tarjeta/.test(read(path) ?? ''));
  assert.ok(closing.some((path) => path.includes('/lago/')));
  for (const path of closing) {
    assert.doesNotMatch(read(path) ?? '', /cierre invita a la oferta|la de venta\. Antes|y la llamada a la acción, como invitación/, path);
  }
  for (const path of ['bases/perfiles/squai/skills/carrusel-squai/SKILL.md', 'bases/perfiles/lago/skills/carrusel-squai/SKILL.md', 'bases/perfiles/squai/sistema-de-video.md', 'bases/perfiles/squai/DESIGN.md', '.claude/skills/video-reel/SKILL.md']) {
    assert.match(read(path) ?? '', /`llamada-a-la-accion`/, path);
  }
});

test('la actualización conserva lo que la persona cambió', () => {
  const { read, update, write } = installed();
  const word = '.claude/skills/palabra-de-cta/SKILL.md';
  const closing = 'bases/perfiles/squai/componentes/cierre-one.html';
  const manifest = 'contexto/manifiesto.md';
  const network = 'redes/instagram.md';
  write(word, `${read(word)}\n- Regla propia.\n`);
  write(closing, (read(closing) ?? '').replace('squai.io', 'otra.firma'));
  write(manifest, (read(manifest) ?? '').replace('fichas-de-servicio, palabra-de-cta', 'mia, palabra-de-cta, fichas-de-servicio'));
  write(manifest, (read(manifest) ?? '').replace('## revisor', '##  Revisor'));
  write(network, `${read(network)}- Regla propia.\n`);
  const own = '---\nname: llamada-a-la-accion\ndescription: Mía.\n---\n\nLa mía.\n';
  const { ctx } = installed();
  ctx.workspace.files('squai', true).write('skills', SKILL, own, 'archivos');
  const kept = { closing: read(closing), word: read(word) };
  update();

  assert.equal(read(word), kept.word, 'queda en Biblioteca, sin que nadie la reciba');
  assert.equal(read(closing), kept.closing);
  assert.match(read(manifest) ?? '', /^- todos: mia, fichas-de-servicio$/m);
  assert.doesNotMatch(read(manifest) ?? '', /palabra-de-cta/);
  assert.equal((read(manifest) ?? '').match(/^- todos: llamada-a-la-accion$/gm)?.length, 3, 'también a un título con otros espacios');
  assert.match(read(network) ?? '', /- Regla propia\./);
  assert.doesNotMatch(read(network) ?? '', WORD);

  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === CTA));
  assert.equal(ctx.workspace.files('squai').read('skills', SKILL), own);
});

test('una instalación nueva nace sin la palabra y con la skill', () => {
  const { ctx } = setup(async () => null, {}, { updates: [] });
  const workspace = createWorkspace(join(ctx.config.dataDir, 'nuevo'));
  applyWorkspaceUpdates({ ...ctx, workspace }, WORKSPACE_UPDATES);
  const files = filesUnder(workspace.root, '.').filter((path) => !path.startsWith('./.versiones/'));
  assert.deepEqual(files.filter((path) => WORD.test(readFileSync(join(workspace.root, path), 'utf8'))), []);
  assert.ok(workspace.files('squai').read('skills', SKILL));
});

test('una pieza aprobada antes sigue con las instrucciones con que se aprobó, y sus ajustes terminan', async () => {
  const inputs: ExecutorInput[] = [];
  const env = setup(async (input) => {
    inputs.push(input);
    return closes(input);
  }, {}, { updates: WORKSPACE_UPDATES.map(({ number }) => number).filter((number) => number !== CTA) });
  const { ctx } = env;
  const item = await reach(ctx, 'revision', { title: 'Qué delegar', format: 'carrusel' });
  lifecycle.keepInputs(ctx, 'squai');
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
  assert.match(ctx.workspace.files('squai').read('manifiesto', 'manifiesto.md') ?? '', new RegExp(SKILL));

  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'general', text: 'Más directo.' }], status: 'ajustes' });
  await ctx.queue.work();
  const after = ctx.store.getItem(item.id);
  assert.equal(after?.status, 'revision', after?.error ?? '');
  assert.equal(after?.iteration, item.iteration + 1);
  assert.match(offeredSkill(inputs.at(-1)!, 'palabra-de-cta') ?? '', /palabra/, 'recibe la skill de entonces');
});

test('al actualizar, cada pieza conserva su texto y sus resultados y la palabra queda respaldada; se puede volver atrás', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ce-cta-'));
  const path = join(dir, 'content.db');
  /** La base como la dejó la versión anterior: con la columna, una pieza que lleva palabra y otra que no. */
  const seed = createStore(path);
  const [asked, plain] = ['Con palabra', 'Sin palabra'].map((title) => seed.createItem({ title, format: 'post' }));
  seed.updateItem(asked.id, { conversions: 7 });
  seed.updatePublication(asked.id, 'squai', 'instagram', { copy: 'Escribe AGENTE por mensaje.' });
  seed.close();
  restoreCtaWords(path);
  const words = () => {
    const db = new DatabaseSync(path);
    const rows = db.prepare('SELECT * FROM items ORDER BY title').all() as { cta_word?: string }[];
    db.close();
    return rows.map(({ cta_word }) => cta_word);
  };
  const old = new DatabaseSync(path);
  old.prepare('UPDATE items SET cta_word = ? WHERE id = ?').run('AGENTE', asked.id);
  old.close();

  // Abrir dos veces: la segunda no encuentra nada que retirar.
  for (const _ of [1, 2]) {
    const store = createStore(path);
    const item = store.getItem(asked.id);
    assert.equal(item?.conversions, 7);
    assert.ok(item && !('cta_word' in item));
    assert.equal(store.listPublications(asked.id)[0].copy, 'Escribe AGENTE por mensaje.');
    assert.equal(store.getItem(plain.id)?.title, 'Sin palabra');
    store.close();
  }
  assert.deepEqual(words(), [undefined, undefined]);

  assert.equal(restoreCtaWords(path), 1);
  assert.deepEqual(words(), ['AGENTE', '']);

  // Lo que se escriba en la versión anterior también se respalda al actualizar otra vez.
  const again = new DatabaseSync(path);
  again.prepare('UPDATE items SET cta_word = ? WHERE id = ?').run('MAPA', plain.id);
  again.close();
  createStore(path).close();
  assert.equal(restoreCtaWords(path), 2);
  assert.deepEqual(words(), ['AGENTE', 'MAPA']);

  // Y una palabra que se borró allí no reaparece.
  const cleared = new DatabaseSync(path);
  cleared.prepare("UPDATE items SET cta_word = '' WHERE id = ?").run(plain.id);
  cleared.close();
  createStore(path).close();
  assert.equal(restoreCtaWords(path), 1);
  assert.deepEqual(words(), ['AGENTE', '']);
});

test('la API ya no ofrece la palabra ni la acepta de un cliente anterior, y no toca lo demás', async () => {
  const { ctx, api, produce } = await world();
  const item = await produce('squai', { cta: 'Diagnóstico' });
  const edited = await api<ItemView>('PATCH', `items/${item.id}`, { cta: 'Una llamada escrita a mano', cta_word: 'GUIA' });
  assert.equal(edited.cta, 'Una llamada escrita a mano');
  assert.ok(!('cta_word' in edited));
  const taxonomy = await api<object>('PUT', 'profiles/squai/taxonomy', { ctas: ['Diagnóstico'], ctasWithWord: ['Diagnóstico'] });
  assert.deepEqual(taxonomy, { pillars: [], services: [], funnel: [], ctas: ['Diagnóstico'], hooks: [], situations: [] });

  // Un archivo de antes todavía trae las marcas, y el registro de la migración a la estrategia un pendiente sobre ellas.
  writeFileSync(join(ctx.workspace.root, 'bases/perfiles/squai/taxonomia.json'), JSON.stringify({ ctas: ['Diagnóstico'], ctasWithWord: ['Diagnóstico'] }));
  assert.ok(!('ctasWithWord' in (await api<object>('GET', 'profiles/squai/taxonomy'))));
  ctx.store.setSetting('editorial:squai', {
    state: 'hecho', at: '2026-12-01T00:00:00.000Z', original: { ctasWithWord: ['Diagnóstico'] }, kept: false, change: null,
    entries: ['ctas', 'ctasWithWord'].map((field) => ({ field, value: 'Diagnóstico', state: 'pendiente', reason: 'La estrategia ya trata este tema y no lo incluye.' })),
  });
  const { entries, original } = await api<{ entries: { field: string }[]; original: object }>('GET', 'profiles/squai/editorial');
  assert.deepEqual(entries.map(({ field }) => field), ['ctas']);
  assert.deepEqual(original, { ctasWithWord: ['Diagnóstico'] }, 'el original se conserva');
});
