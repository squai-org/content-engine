import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildEdit, captionRules, type CaptionRules, normalizePlan, SISTEMA_DE_VIDEO, type Word } from '../src/server/domain.ts';
import { profileFiles } from '../src/server/initial-files.ts';
import { readValues } from '../src/server/valores.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { setup } from './support.ts';

const SYSTEM_PATH = 'tests/fixtures/workspace/bases/sistema-de-video.md';
const SYSTEM = readFileSync(SYSTEM_PATH, 'utf8');
/** Las reglas de líneas del sistema de video de ejemplo, con `change` aplicado al documento. */
const rules = (change: (text: string) => string = (text) => text): CaptionRules =>
  captionRules(readValues(SISTEMA_DE_VIDEO, SYSTEM_PATH, change(SYSTEM)));

/** Palabras de prueba dichas una tras otra: 0,3 s cada una y 0,05 s entre palabras; `pauses`, el silencio antes de la palabra N. */
function spoken(text: string, pauses: Record<number, number> = {}): Word[] {
  let clock = 0;
  return text.split(' ').map((word, index) => {
    clock += pauses[index] ?? 0.05;
    const start = Math.round(clock * 100) / 100;
    clock += 0.3;
    return { text: word, start, end: Math.round(clock * 100) / 100 };
  });
}

function edited(text: string, pauses: Record<number, number> = {}, own = rules()) {
  const transcript = { duration: 60, words: spoken(text, pauses) };
  return buildEdit(transcript, normalizePlan({}, transcript), own).edit;
}

/** El texto de cada bloque de subtítulos. */
function lines(text: string, pauses: Record<number, number> = {}, own = rules()): string[] {
  const edit = edited(text, pauses, own);
  return edit.captions.map((caption) => caption.words.map((index) => edit.words[index].text).join(' '));
}

test('subtítulos: hasta 3 palabras o 20 caracteres por bloque, corte en la puntuación y en las pausas', () => {
  assert.deepEqual(lines('Hoy te cuento cómo los agentes de inteligencia artificial deciden solos, sin que nadie los mire.'), [
    'Hoy te cuento',
    'cómo los agentes',
    'de inteligencia',
    'artificial deciden',
    'solos,',
    'sin que nadie',
    'los mire.',
  ]);
  // Una pausa de más de 0,35 s corta aunque el bloque tenga espacio.
  assert.deepEqual(lines('uno dos tres', { 1: 0.4 }), ['uno', 'dos tres']);
  assert.deepEqual(lines('uno dos tres', { 1: 0.3 }), ['uno dos tres']);
});

test('subtítulos: un bloque no termina en conector mientras tenga menos de 24 caracteres y nunca pasa de 26', () => {
  assert.deepEqual(lines('tus agentes de confianza hoy'), ['tus agentes de confianza', 'hoy']);
  assert.deepEqual(lines('automatizaciones de procesos'), ['automatizaciones de', 'procesos']);
  const long = lines('el equipo de la empresa de los datos de la red de la casa y de la vida en el mar');
  assert.ok(long.every((line) => line.length <= 26), long.join(' | '));
});

test('subtítulos: cambio directo si el siguiente bloque empieza en menos de 0,5 s y sin palabra resaltada', () => {
  const direct = edited('uno dos tres cuatro');
  assert.equal(direct.captions.length, 2);
  assert.equal(direct.captions[0].end, direct.captions[1].start);
  const paused = edited('uno dos tres cuatro', { 3: 0.6 });
  assert.equal(paused.captions[0].end, paused.words[2].end);
  assert.ok(paused.captions[0].end < paused.captions[1].start);
  assert.ok(direct.words.every((word) => !('strong' in word)));
});

test('subtítulos: las reglas de líneas y los conectores son valores del sistema de video', () => {
  const two = rules((text) => text.replace(/^subtitulos\.palabras: .*$/m, 'subtitulos.palabras: 2'));
  assert.deepEqual(lines('uno dos tres cuatro', {}, two), ['uno dos', 'tres cuatro']);
  const without = rules((text) => text.replace(/^(subtitulos\.conectores: .*)$/m, (line) => line.replace(/ de,/, '')));
  assert.deepEqual(lines('tus agentes de confianza hoy', {}, without), ['tus agentes de', 'confianza hoy']);
  assert.throws(() => rules((text) => text.replace(/^subtitulos\.pausa_segundos: .*\r?\n/m, '')), /Falta el valor subtitulos\.pausa_segundos/);
});

test('la actualización 131 trae la zona segura de Reels y Stories, los valores de subtítulos, la skill y la plantilla con karaoke, y se revierte', () => {
  const { ctx } = setup(async () => null);
  const at = (path: string) => join(ctx.workspace.root, path);
  const video = at('bases/perfiles/squai/sistema-de-video.md');
  const components = at('bases/perfiles/squai/templates/componentes.html');
  const graphicsSkill = at('.claude/skills/graficos-sobre-video/SKILL.md');
  const manifest = at('contexto/manifiesto.md');
  // Antes: la zona de la story de #134 (con el margen de abajo cambiado por la persona), sin valores de subtítulos y la plantilla con resaltado.
  const previous = readFileSync(video, 'utf8')
    .replace(/^(zona_segura|subtitulos)\..*\r?\n/gm, '')
    .replace(/^---\r?\n/, '---\nstory.zona_segura.arriba: 250\nstory.zona_segura.abajo: 360\nstory.zona_segura.lados: 60\n');
  writeFileSync(video, previous);
  writeFileSync(components, '<div class="caption"><span class="strong"></span></div>');
  const before = {
    video: readFileSync(video, 'utf8'),
    components: readFileSync(components, 'utf8'),
    graphicsSkill: readFileSync(graphicsSkill, 'utf8'),
    manifest: readFileSync(manifest, 'utf8'),
  };
  assert.match(before.graphicsSkill, /`emphasis`/);

  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 131));
  const after = readFileSync(video, 'utf8');
  assert.doesNotMatch(after, /story\.zona_segura/);
  // Lo que la persona cambió se conserva; los valores iniciales de la story pasan a los de Reels y Stories.
  assert.match(after, /^zona_segura\.arriba: 250$/m);
  assert.match(after, /^zona_segura\.abajo: 360$/m);
  assert.match(after, /^zona_segura\.lados: 65$/m);
  assert.match(after, /^subtitulos\.franja: 1420 a 1500$/m);
  assert.match(after, /^subtitulos\.conectores: y, e, o, a, al, de,/m);
  const values = ctx.workspace.profile('squai').values(SISTEMA_DE_VIDEO);
  assert.equal(captionRules(values).maxChars, 26);
  assert.match(readFileSync(at('.claude/skills/subtitulos-animados/SKILL.md'), 'utf8'), /corriges las palabras y no tocas los tiempos/i);
  const skill = readFileSync(graphicsSkill, 'utf8');
  assert.doesNotMatch(skill, /emphasis|resaltado de los subtítulos/);
  assert.match(skill, /subtitulos-animados/);
  assert.ok(readFileSync(manifest, 'utf8').split(/\r?\n/).filter((line) => line.startsWith('- reel-grabado:')).every((line) => line.endsWith(', subtitulos-animados')));
  const template = readFileSync(components, 'utf8');
  assert.doesNotMatch(template, /strong/);
  assert.match(template, /class="word"/);

  revertWorkspaceUpdate(ctx, 131);
  assert.equal(readFileSync(video, 'utf8'), before.video);
  assert.equal(readFileSync(components, 'utf8'), before.components);
  assert.equal(readFileSync(graphicsSkill, 'utf8'), before.graphicsSkill);
  assert.equal(readFileSync(manifest, 'utf8'), before.manifest);
});

test('un perfil nuevo nace con la zona segura y las reglas de líneas de los subtítulos', () => {
  const text = profileFiles('nuevo')['bases/perfiles/nuevo/sistema-de-video.md'];
  const values = readValues(SISTEMA_DE_VIDEO, 'sistema-de-video.md', text);
  assert.deepEqual(captionRules(values).connectors.slice(0, 3), ['y', 'e', 'o']);
  assert.equal(values.number('zona_segura.lados'), 65);
  assert.doesNotMatch(text, /story\.zona_segura/);
});
