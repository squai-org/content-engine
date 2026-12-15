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

/** Transcripción de Whisper con duraciones desiguales: «Laura» corta, «y» con silencio después, «Sebastián» larga. */
const whisper = {
  duration: 10,
  words: [
    { text: 'Hola', start: 0.2, end: 0.6 },
    { text: 'laura', start: 0.86, end: 1.22 },
    { text: 'e', start: 1.22, end: 2.3 },
    { text: 'sebastian', start: 2.3, end: 3.02 },
    { text: 'bienvenidos', start: 3.4, end: 4.1 },
  ],
};
const plan = (fixes: { from: number; to: number; text: string }[], start = 0, end = 10) =>
  normalizePlan({ trim: { start, end }, fixes }, whisper);
const timed = (fixes: { from: number; to: number; text: string }[], start?: number, end?: number) =>
  buildEdit(whisper, plan(fixes, start, end), rules()).edit.words.map((word) => [word.text, word.start, word.end]);

test('subtítulos: corregir palabras cambia solo el texto y conserva los tiempos de Whisper de cada una', () => {
  assert.deepEqual(timed([{ from: 1, to: 3, text: 'Laura y Sebastián' }]), [
    ['Hola', 0.2, 0.6],
    ['Laura', 0.86, 1.22],
    ['y', 1.22, 2.3],
    ['Sebastián', 2.3, 3.02],
    ['bienvenidos', 3.4, 4.1],
  ]);
});

test('subtítulos: si la corrección cambia la cantidad de palabras, las nuevas se reparten dentro del tramo original sin dejar huecos', () => {
  const more = timed([{ from: 1, to: 2, text: 'Laura, y también' }]);
  assert.deepEqual(more.map(([text]) => text), ['Hola', 'Laura,', 'y', 'también', 'sebastian', 'bienvenidos']);
  const span = more.slice(1, 4);
  assert.equal(span[0][1], 0.86);
  assert.equal(span[2][2], 2.3);
  assert.equal(span[0][2], span[1][1]);
  assert.equal(span[1][2], span[2][1]);
  assert.ok(span.every(([, start, end]) => (end as number) > (start as number)));

  const fewer = timed([{ from: 1, to: 3, text: 'Laura' }]);
  assert.deepEqual(fewer[1], ['Laura', 0.86, 3.02]);
});

test('subtítulos: en el borde de un corte se conserva la palabra que queda dentro en su mayor parte y se descarta la que casi quedó fuera', () => {
  // «laura» (0,86–1,22) y «e» (1,22–2,3): el corte empieza a 1,1 y deja 0,12 s de «laura» de 0,36 (menos de la mitad).
  assert.deepEqual(timed([], 1.1, 10).slice(0, 2), [['e', 0.12, 1.2], ['sebastian', 1.2, 1.92]]);
  // Empieza a 0,9: queda 0,32 s de «laura» de 0,36 s: se conserva y arranca en 0.
  assert.deepEqual(timed([], 0.9, 10)[0], ['laura', 0, 0.32]);
  // El corte termina a 3,0: «sebastian» (2,3–3,02) sigue entera y no pasa del final del corte.
  const cut = timed([], 0, 3.0);
  assert.deepEqual(cut[cut.length - 1], ['sebastian', 2.3, 3.0]);
  // Termina a 3,9: de «bienvenidos» (3,4–4,1) entran 0,5 s de 0,7: se conserva y termina en el final del corte.
  const tail = timed([], 0.4, 3.9);
  assert.deepEqual(tail[tail.length - 1], ['bienvenidos', 3.0, 3.5]);
  // Termina a 3,6: solo entran 0,2 s de «bienvenidos»: se descarta.
  assert.equal(timed([], 0.4, 3.6).some(([text]) => text === 'bienvenidos'), false);
});
