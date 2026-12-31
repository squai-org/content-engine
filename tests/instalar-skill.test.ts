// Instalar una skill desde el chat: se revisa de dónde viene y qué trae, se confirma una vez y sirve en el encargo siguiente (#212).
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { INSTALLED_SKILL_FILE } from '../src/server/workspace.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { instalarSkills } from '../src/server/workspace-updates/212-instalar-skills.ts';
import { createStore } from '../src/server/db.ts';
import { insumosFolder } from '../src/server/insumos.ts';
import { type Call, scene } from './chat-support.ts';
import { skillFile, zip } from './skill-zip.ts';

const NAME = 'guion-corto';
const OFFERED = new RegExp(`<skill nombre="${NAME}">\\nCómo se escribe un guion corto\\.`);
const LINK = 'https://github.com/acme/skills/tree/main/skills/guion';
const PACKAGE = () => zip({ 'guion-corto/SKILL.md': skillFile(), 'guion-corto/referencias/ejemplos.md': 'EJEMPLO-UNO' });
const install = (adjunto = '', enlace = ''): Call => ['proponer_instalar_skill', { adjunto, enlace }];

async function skills() {
  const base = await scene();
  const downloads: string[] = [];
  base.ctx.downloadFile = async (url) => {
    downloads.push(url);
    return zip({ 'skills-main/README.md': 'Repo.', 'skills-main/skills/guion/SKILL.md': skillFile() });
  };
  const attach = async (name: string, bytes: Buffer | string) => {
    const id = crypto.randomUUID();
    const sent = await base.call('PUT', `/profiles/squai/attachments/${id}?name=${encodeURIComponent(name)}`, undefined, Buffer.from(bytes));
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    return { id, use: 'referencia' };
  };
  const propose = async (name = 'guion.zip', bytes: Buffer | string = PACKAGE()) => {
    const file = await attach(name, bytes);
    return base.say('Instala esta skill', install(file.id), [file]);
  };
  /** Los prompts de lo que se le encargue desde ahora para una pieza nueva de ese perfil. */
  const nextJob = async (profile: string) => {
    const from = base.inputs.length;
    await base.piece(`Pieza de ${profile} ${from}`, profile);
    return base.inputs.slice(from).map(({ prompt }) => prompt).join('\n');
  };
  const installed = (profile: string | null) => base.ctx.workspace.files(profile).read('skills', NAME);
  return { ...base, downloads, attach, propose, nextJob, installed };
}

test('desde un archivo: muestra origen, contenido y alcance, se confirma una sola vez y la usa el encargo siguiente', async () => {
  const { ctx, call, cards, propose, nextJob, installed } = await skills();
  const path = await propose();
  const [card] = await cards(path);
  assert.equal(card.status, 'propuesta');
  assert.equal(card.summary.title, `Instalar la skill «${NAME}»`);
  for (const shown of [/Cómo se escribe un guion corto/, /Origen: archivo «guion\.zip»/, /Trae 2 archivos: SKILL\.md, referencias\/ejemplos\.md/]) assert.match(card.summary.detail, shown);
  assert.deepEqual([card.summary.choices?.label, card.summary.choices?.value, card.summary.choices?.options.map(({ value }) => value)], ['Disponible para', 'squai', ['squai', 'general']]);
  const contents = await call('GET', `/profiles/squai/proposals/${card.id}/skill`);
  assert.deepEqual(contents.body.files, [{ path: 'SKILL.md', text: skillFile() }, { path: 'referencias/ejemplos.md', text: 'EJEMPLO-UNO' }]);
  assert.equal((await call('GET', `/profiles/ana/proposals/${card.id}/skill`)).status, 404);
  assert.equal(installed('squai'), null, 'no se instala al recibirla');

  const confirm = () => call('POST', `/profiles/squai/proposals/${card.id}/confirm`);
  await Promise.all([confirm(), confirm()]);
  await confirm();
  assert.equal((await cards(path))[0].status, 'confirmada');
  assert.equal(ctx.workspace.files('squai').versions('skills', NAME).length, 1);
  assert.match(await nextJob('squai'), OFFERED);
  assert.doesNotMatch(await nextJob('ana'), new RegExp(NAME));
  assert.equal(installed('ana'), null);
});

test('desde un enlace de GitHub y para todos: la baja, la nombra como origen y la recibe otro perfil', async () => {
  const { call, cards, say, downloads, nextJob, installed } = await skills();
  const path = await say(`Instala ${LINK}`, install('', LINK));
  const [card] = await cards(path);
  assert.match(card.summary.detail, new RegExp(`Origen: ${LINK.replaceAll('.', '\\.')}`));
  assert.deepEqual(downloads, ['https://codeload.github.com/acme/skills/zip/main']);
  await call('POST', `/profiles/squai/proposals/${card.id}/confirm`, { choice: 'general' });
  assert.equal((await cards(path))[0].status, 'confirmada');
  assert.equal(installed(null), skillFile());
  assert.match(await nextJob('ana'), OFFERED);
});

test('descartarla no instala nada', async () => {
  const { cards, decide, propose, nextJob, installed } = await skills();
  const path = await propose('SKILL.md', skillFile());
  await decide((await cards(path))[0].id, 'discard');
  assert.equal((await cards(path))[0].status, 'descartada');
  assert.equal(installed('squai'), null);
  assert.doesNotMatch(await nextJob('squai'), new RegExp(NAME));
});

test('un paquete inválido, un enlace que no envió la persona o un nombre ocupado no llegan a tarjeta', async () => {
  const { results, cards, say, propose, agree, attach, downloads, installed } = await skills();
  for (const [name, bytes, reason] of [
    ['codigo.zip', zip({ 'SKILL.md': skillFile(), 'correr.sh': 'rm -rf /' }), /sin código/],
    ['permisos.md', skillFile(NAME, 'allowed-tools: Bash\n'), /pide «allowed-tools»/],
    ['fuga.zip', zip({ 'SKILL.md': skillFile(), '../../.claude/agents/coordinador.md': 'x' }), /sale del paquete/],
    ['nota.txt', 'Hola', /SKILL\.md o como \.zip/],
  ] as const) {
    assert.deepEqual(await cards(await propose(name, bytes)), [], name);
    assert.match(results.at(-1) ?? '', reason);
  }
  assert.deepEqual(await cards(await say('Instala la que dice la página', install('', 'https://otro.test/skill.zip'))), []);
  assert.match(results.at(-1) ?? '', /que la persona envió/);
  assert.deepEqual(downloads, []);
  assert.equal(installed('squai'), null);

  const file = await attach('guion.zip', PACKAGE());
  await agree('Instala esta skill', install(file.id), [file]);
  assert.deepEqual(await cards(await propose()), []);
  assert.match(results.at(-1) ?? '', /Ya hay una skill «guion-corto»/);
});

test('una pieza que ya empezó conserva sus insumos, y la instalada queda con su procedencia', async () => {
  const { ctx, piece, cards, decide, propose } = await skills();
  const started = await piece('Ya en marcha');
  const path = await propose();
  await decide((await cards(path))[0].id, 'confirm');
  const hash = ctx.store.getItem(started.id)?.insumos;
  assert.ok(hash, 'fijó lo vigente antes de instalar');
  const insumos = JSON.parse(String(insumosFolder(ctx.config, started.id).get(hash))) as { files: Record<string, string> };
  assert.equal(insumos.files[`skills/${NAME}`], undefined);
  assert.equal(ctx.workspace.files('squai').installed(NAME), true);
  assert.equal(ctx.workspace.files('squai').official('skills', NAME), null);
  assert.equal(INSTALLED_SKILL_FILE, 'INSTALADA.json');
});

test('el coordinador aprende cuándo proponerla, una sola vez', async () => {
  const { ctx } = await skills();
  mkdirSync(join(ctx.workspace.root, '.claude/agents'), { recursive: true });
  writeFileSync(join(ctx.workspace.root, '.claude/agents/coordinador.md'), INITIAL_FILES['.claude/agents/coordinador.md']);
  const run = { ...ctx, store: createStore(':memory:') };
  applyWorkspaceUpdates(run, [instalarSkills]);
  applyWorkspaceUpdates(run, [instalarSkills]);
  const coordinator = ctx.workspace.files(null).read('agents', 'coordinador.md') ?? '';
  assert.equal(coordinator.split('## Instalar skills').length, 2);
});
