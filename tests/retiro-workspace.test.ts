import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { videoComponents } from '../src/server/initial-files.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { createWorkspace, parseManifest } from '../src/server/workspace.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { PRODUCTOR_AFTER, PRODUCTOR_BEFORE } from '../src/server/workspace-updates/151-retiro-del-motor.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, produceNew, reelProposal, setup } from './support.ts';

const RETIRED = 151;
const before = WORKSPACE_UPDATES.filter(({ number }) => number < RETIRED);
const VIDEO = 'bases/perfiles/squai/sistema-de-video.md';
const DESIGN = 'bases/perfiles/squai/DESIGN.md';
const RETIRED_SKILLS = ['video-reel', 'graficos-sobre-video', 'subtitulos-animados', 'diseno-sonoro', 'animador-reel'];
const RETIRED_KEYS = /^(guion|graficos|musica|subtitulos)\./m;

const ANIMADOR = `---
name: animador
description: Compone el motion con la biblioteca del perfil.
tools: Read, Glob, Grep, Skill
model: claude-opus-5-5
maxTurns: 30
effort: high
---

Escribe el plan de gráficos del motion en segundos del guion con la biblioteca del perfil. Sigue la skill animador-reel. Incluye el cierre. Devuelve solo la respuesta pedida, sin escribir archivos.
`;

/** Un workspace vacío, como el de una instalación nueva, con las actualizaciones que ya tenía desplegadas. */
function installed() {
  const { ctx } = setup(async () => ({}), {}, { updates: [] });
  const workspace = createWorkspace(join(ctx.config.dataDir, 'nuevo'));
  const env = { ...ctx, workspace };
  applyWorkspaceUpdates(env, before);
  const path = (file: string) => join(workspace.root, file);
  return {
    ctx: env,
    read: (file: string) => (existsSync(path(file)) ? readFileSync(path(file), 'utf8') : null),
    write(file: string, content: string) {
      mkdirSync(dirname(path(file)), { recursive: true });
      writeFileSync(path(file), content);
    },
  };
}

test('una instalación con las copias de fábrica queda sin las instrucciones del motor anterior', () => {
  const { ctx, read, write } = installed();
  assert.match(read(VIDEO) as string, RETIRED_KEYS, 'antes las traía');
  // El animador y el productor como los creaba la versión anterior.
  write('.claude/agents/animador.md', ANIMADOR);
  write('.claude/agents/productor.md', (read('.claude/agents/productor.md') as string).replace(PRODUCTOR_AFTER, PRODUCTOR_BEFORE));
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);

  for (const skill of RETIRED_SKILLS) assert.equal(read(`.claude/skills/${skill}/SKILL.md`), null, skill);
  for (const agent of ['animador', 'editor-skills']) assert.equal(read(`.claude/agents/${agent}.md`), null, agent);
  const catalog = readdirSync(join(ctx.workspace.root, 'catalogo'), { recursive: true, withFileTypes: true });
  assert.deepEqual(catalog.filter((entry) => entry.isFile()).map((entry) => entry.name), []);
  assert.doesNotMatch(read('.claude/agents/productor.md') as string, /guion en beats|plan de edición/);

  const manifest = parseManifest(read('contexto/manifiesto.md') as string);
  assert.equal(manifest.animador, undefined);
  assert.deepEqual(Object.keys(manifest.revisor), ['todos', 'texto'], 'el revisor solo corrige piezas estáticas');
  for (const names of Object.values(manifest).flatMap((keys) => Object.values(keys))) {
    for (const skill of RETIRED_SKILLS) assert.ok(!names.includes(skill), skill);
  }
  assert.ok(manifest.productor.reel.includes('DESIGN.md'));

  const video = read(VIDEO) as string;
  assert.doesNotMatch(video, RETIRED_KEYS);
  assert.doesNotMatch(video, /música elegida/);
  assert.match(video, /^duracion\.motion: 30 a 45$/m);
  assert.match(video, /^mezcla\.lufs: -14$/m);

  // Cierre, sonido y música siguen siendo opciones de marca, ahora editables en DESIGN.md.
  const design = read(DESIGN) as string;
  for (const title of ['Cierre', 'Efectos de sonido', 'Música']) assert.match(design, new RegExp(`^## ${title}$`, 'm'));
  assert.doesNotMatch(design, /Valores que el perfil había cambiado/);
  for (const skill of ['composicion-hyperframes', 'audio-de-la-pieza']) assert.match(read(`.claude/skills/${skill}/SKILL.md`) as string, /sin música o\s+sin efectos/, skill);
});

test('volver a arrancar no recrea lo retirado, y un perfil nuevo nace sin las reglas del motor anterior', () => {
  const { ctx, read } = installed();
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
  const workspace = createWorkspace(ctx.workspace.root);
  assert.equal(read('.claude/agents/animador.md'), null);
  assert.equal(read('.claude/skills/animador-reel/SKILL.md'), null);
  workspace.createProfile('ana');
  assert.doesNotMatch(read('bases/perfiles/ana/sistema-de-video.md') as string, RETIRED_KEYS);
  assert.doesNotMatch(read('bases/perfiles/ana/sistema-de-video.md') as string, /música elegida/);
  assert.match(read('bases/perfiles/ana/sistema-de-video.md') as string, /^duracion\.motion: 30 a 45$/m);
  assert.match(read('bases/perfiles/ana/DESIGN.md') as string, /^## Cierre$/m);
});

test('lo que el perfil personalizó se conserva: valores y preferencias en DESIGN.md, skills propias en Skills', () => {
  const { ctx, read, write } = installed();
  write(VIDEO, (read(VIDEO) as string).replace(/^subtitulos\.palabras:.*$/m, 'subtitulos.palabras: 5'));
  write('.claude/skills/subtitulos-animados/SKILL.md', '---\nname: subtitulos-animados\n---\n\nSubtítulos a mi manera.\n');
  write('catalogo/mi-rotulo/SKILL.md', '---\nname: mi-rotulo\nversion: 2\ncategoria: graficos\ndescription: Rótulo propio\ncapacidades: graficos-de-biblioteca\nformatos: motion\n---\n\nUn rótulo a la izquierda.\n');
  write('catalogo/squai-musica/SKILL.md', (read('catalogo/squai-musica/SKILL.md') as string).replace(/Elige una cama[^\n]*/, 'Solo guitarra acústica.'));
  const { formats, networks } = ctx.store.getSkillPreferences('squai');
  ctx.store.setSkillPreferences('squai', {
    formats: { ...formats, reel: { ...formats.reel, sonido: 'desactivado' }, motion: { ...formats.motion, graficos: 'fijo:mi-rotulo' } },
    networks: { ...networks, linkedin: { reel: { musica: 'desactivado' } } },
  });
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);

  const design = read(DESIGN) as string;
  assert.match(design, /## Valores que el perfil había cambiado\n[^#]*`subtitulos\.palabras`: 5/);
  assert.doesNotMatch(design, /`subtitulos\.franja`/, 'lo que seguía de fábrica no se traslada');
  assert.match(design, /## Efectos de sonido\n[^#]*Reel: sin efectos de sonido\./);
  assert.match(design, /## Música\n[^#]*Solo guitarra acústica\.[^#]*Reel en LinkedIn: sin música\./);
  assert.match(design, /Un rótulo a la izquierda\./);

  // La copia propia sigue en el disco, pero ya no llega sola a ningún agente.
  assert.match(read('.claude/skills/subtitulos-animados/SKILL.md') as string, /a mi manera/);
  assert.doesNotMatch(read('contexto/manifiesto.md') as string, /subtitulos-animados/);
  // Una skill propia del catálogo pasa a ser una skill más de Biblioteca, sin los campos del motor.
  assert.equal(read('.claude/skills/mi-rotulo/SKILL.md'), '---\nname: mi-rotulo\ndescription: Rótulo propio\n---\n\nUn rótulo a la izquierda.\n');
});

test('una entrada propia del catálogo pasa a Skills con todos sus archivos, y revertir la devuelve entera', () => {
  const { ctx, read, write } = installed();
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x01]);
  const root = ctx.workspace.root;
  write('catalogo/mi-rotulo/SKILL.md', '---\nname: mi-rotulo\ndescription: Rótulo propio\n---\n\nUsa componente.html.\n');
  write('catalogo/mi-rotulo/componente.html', '<div class="rotulo"></div>');
  write('catalogo/mi-rotulo/ejemplos/ejemplo.png', '');
  writeFileSync(join(root, 'catalogo/mi-rotulo/ejemplos/ejemplo.png'), png);
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
  assert.equal(read('.claude/skills/mi-rotulo/componente.html'), '<div class="rotulo"></div>');
  assert.deepEqual(readFileSync(join(root, '.claude/skills/mi-rotulo/ejemplos/ejemplo.png')), png);
  assert.equal(read('catalogo/mi-rotulo/componente.html'), null);
  revertWorkspaceUpdate(ctx, RETIRED);
  assert.equal(read('catalogo/mi-rotulo/componente.html'), '<div class="rotulo"></div>');
  assert.deepEqual(readFileSync(join(root, 'catalogo/mi-rotulo/ejemplos/ejemplo.png')), png);
  assert.equal(read('.claude/skills/mi-rotulo/componente.html'), null);
  assert.equal(read('.claude/skills/mi-rotulo/ejemplos/ejemplo.png'), null);
});

test('una skill de Biblioteca con el mismo nombre no se pisa: la del catálogo queda donde estaba', () => {
  const { ctx, read, write } = installed();
  write('.claude/skills/mi-rotulo/SKILL.md', 'La que ya existía.');
  const own = '---\nname: mi-rotulo\ndescription: Otro\n---\n\nTexto.\n';
  write('catalogo/mi-rotulo/SKILL.md', own);
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
  assert.equal(read('.claude/skills/mi-rotulo/SKILL.md'), 'La que ya existía.');
  assert.equal(read('catalogo/mi-rotulo/SKILL.md'), own);
});

test('revertir la actualización devuelve cada archivo como estaba', () => {
  const { ctx, read, write } = installed();
  write('catalogo/mi-rotulo/SKILL.md', '---\nname: mi-rotulo\ndescription: Rótulo propio\n---\n\nTexto.\n');
  const files = [VIDEO, DESIGN, 'contexto/manifiesto.md', '.claude/agents/productor.md', '.claude/agents/animador.md',
    '.claude/skills/animador-reel/SKILL.md', 'catalogo/squai-cierre/SKILL.md', 'catalogo/squai-cierre/ejemplo.png', 'catalogo/mi-rotulo/SKILL.md'];
  const was = files.map(read);
  // Sola: las que llegan después pueden cambiar estos archivos, y revertir esta no las deshace.
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === RETIRED));
  assert.notDeepEqual(files.map(read), was);
  revertWorkspaceUpdate(ctx, RETIRED);
  assert.deepEqual(files.map(read), was);
  assert.equal(read('.claude/skills/mi-rotulo/SKILL.md'), null);
});

test('con la antigua copia de fábrica de los componentes y con una propia, el video se compone con las skills', async () => {
  for (const own of [false, true]) {
    const { ctx, folderRenders, rendered } = setup(async () => structuredClone(reelProposal), {}, { updates: [] });
    applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number < 143));
    const path = join(ctx.workspace.root, 'bases/perfiles/squai/templates/componentes.html');
    writeFileSync(path, own ? '<html>mi plantilla de video</html>' : videoComponents('squai'));
    applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES);
    activate(ctx);
    assert.equal(existsSync(path), own, 'la copia de fábrica se retira y la propia se conserva');
    const { id } = await produceNew(ctx, lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion', service: 'One' }).id);
    const item = ctx.store.getItem(id);
    assert.equal(item?.status, 'revision', item?.error ?? '');
    assert.equal(item?.spec?.template, '');
    assert.equal(folderRenders.length, 1);
    assert.equal(rendered.length, 0);
    if (own) assert.equal(readFileSync(path, 'utf8'), '<html>mi plantilla de video</html>');
  }
});
