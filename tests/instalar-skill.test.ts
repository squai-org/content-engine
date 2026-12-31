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
import { install, LINK, NAME, packed, skills } from './skill-support.ts';
import { skillFile, zip } from './skill-zip.ts';

const OFFERED = new RegExp(`<skill nombre="${NAME}(?:-instalada)?">\\nCómo se escribe un guion corto\\.`);

test('desde un archivo: muestra origen, contenido y alcance, se confirma una sola vez y la usa el encargo siguiente', async () => {
  const { ctx, call, cards, propose, nextJob, installed } = await skills();
  const path = await propose();
  const [card] = await cards(path);
  assert.equal(card.status, 'propuesta');
  assert.equal(card.summary.title, `Instalar la skill «${NAME}»`);
  for (const shown of [/Cómo se escribe un guion corto/, /Origen: archivo «guion\.zip»/, /Trae 2 archivos: SKILL\.md, referencias\/ejemplos\.md/]) assert.match(card.summary.detail, shown);
  assert.deepEqual([card.summary.choices?.label, card.summary.choices?.value, card.summary.choices?.options.map(({ value }) => value)], ['Disponible para', 'squai', ['squai', '*']]);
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
  await call('POST', `/profiles/squai/proposals/${card.id}/confirm`, { choice: '*' });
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
  const { ctx, results, cards, say, propose, agree, attach, downloads, installed } = await skills();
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

  const file = await attach('guion.zip', packed());
  await agree('Instala esta skill', install(file.id), [file]);
  assert.deepEqual(await cards(await propose()), []);
  assert.match(results.at(-1) ?? '', /igual a la versión 1 de «guion-corto»/);
  // Una que no se instaló desde el chat no se reemplaza con un paquete.
  mkdirSync(join(ctx.workspace.root, '.claude/skills/propia'), { recursive: true });
  writeFileSync(join(ctx.workspace.root, '.claude/skills/propia/SKILL.md'), skillFile('propia'));
  assert.deepEqual(await cards(await propose('otra.zip', zip({ 'SKILL.md': skillFile('propia') }))), []);
  assert.match(results.at(-1) ?? '', /Ya hay una skill «propia»/);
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
