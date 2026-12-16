/**
 * Render real de los estilos de subtítulos (#134): HyperFrames y FFmpeg, como en producción, sin agentes.
 *
 * Arma la edición de cada caso con el mismo camino del servidor (catálogo de la actualización 140 → selección →
 * reglas de líneas → `buildEdit` → franja y gráficos con `videoZone`), renderiza el MP4 y saca los fotogramas del
 * inicio, antes y después del primer cambio de bloque y del final. Cada caso lleva un gráfico pegado a la franja
 * para ver colisiones. Casos: reel karaoke, reel editorial, story sin subtítulos y motion con voz editorial.
 *
 * Correr: node --test verification/subtitulos.render.ts
 * Variables: SALIDA (carpeta de los fotogramas; por defecto una temporal), EJEMPLOS=1 (reescribe los ejemplos del
 * catálogo de la actualización 140 con fotogramas de este render).
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ENGINE_CAPABILITIES } from '../src/server/capacidades.ts';
import { catalog } from '../src/server/catalogo.ts';
import { loadConfig } from '../src/server/config.ts';
import { buildEdit, SISTEMA_DE_VIDEO, type SkillFormat, type SkillPreferences, videoZone, type Word } from '../src/server/domain.ts';
import { mediaTools, videoComposer } from '../src/server/engines.ts';
import { componentLibrary, graphicsData, graphicsRules } from '../src/server/graficos.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import type { CompositionData } from '../src/server/render.ts';
import { resolveSkills, selectionCaptions, selectionOf } from '../src/server/seleccion.ts';
import { readValues } from '../src/server/valores.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { setup } from '../tests/support.ts';

const VIDEO = INITIAL_FILES['bases/perfiles/squai/templates/componentes.html'];
const VALUES = readValues(SISTEMA_DE_VIDEO, 'sistema-de-video.md', readFileSync('tests/fixtures/workspace/bases/sistema-de-video.md', 'utf8'));
const OUT = process.env.SALIDA ?? mkdtempSync(join(tmpdir(), 'subtitulos-'));
mkdirSync(OUT, { recursive: true });
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args]);

const TEXT = 'Así se ve un video con subtítulos. Cada palabra llega cuando se dice, sin chocar con los gráficos de arriba.';
const words: Word[] = TEXT.split(' ').map((text, index) => ({ text, start: 0.5 + index * 0.4, end: 0.5 + index * 0.4 + 0.34 }));
const DURATION = 9;

function options() {
  const { ctx } = setup(async () => null);
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 140));
  return catalog([ctx.workspace.catalog], ENGINE_CAPABILITIES);
}

type Case = { name: string; format: SkillFormat; mode: SkillPreferences['subtitulos'] };
const CASES: Case[] = [
  { name: 'reel-karaoke', format: 'reel', mode: 'fijo:subtitulos-karaoke' },
  { name: 'reel-editorial', format: 'reel', mode: 'fijo:subtitulos-editorial' },
  { name: 'story-sin-subtitulos', format: 'story', mode: 'desactivado' },
  { name: 'motion-voz-editorial', format: 'motion', mode: 'fijo:subtitulos-editorial' },
];

test('render real de los estilos de subtítulos, con fotogramas al inicio, en el cambio de bloque y al final', { timeout: 900_000 }, async () => {
  const config = loadConfig({ ADMIN_PASSWORD: 'x', SESSION_SECRET: 'x', DATA_DIR: join(OUT, 'datos'), COMMIT_SHA: 'verificacion' });
  const compose = videoComposer(config);
  const footage = join(OUT, 'material.mp4');
  const voice = join(OUT, 'voz.wav');
  // Un material vertical con degradado y tono continuo: lo que importa es lo que se dibuja encima.
  ffmpeg('-f', 'lavfi', '-i', `gradients=s=1080x1920:c0=0x2f3e5c:c1=0xb98b62:d=${DURATION}:speed=0.02`, '-f', 'lavfi', '-i', `sine=f=220:d=${DURATION}`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-shortest', footage);
  ffmpeg('-f', 'lavfi', '-i', `sine=f=180:d=${DURATION}`, voice);
  const catalogOptions = options();
  const report: string[] = [];
  for (const { name, format, mode } of CASES) {
    const choices = resolveSkills({ format, options: catalogOptions, levels: { piece: { subtitulos: mode }, networks: {}, profile: {} }, proposals: {} });
    assert.deepEqual(choices.filter((choice) => choice.problem), [], name);
    const selection = selectionOf(choices, VALUES);
    const captions = selectionCaptions(selection);
    const { edit } = buildEdit({ duration: DURATION, words }, { trim: { start: 0, end: DURATION }, fixes: [], graphics: [] }, captions);
    const zone = videoZone(selection.values, { subtitulos: Boolean(captions), graficos: true });
    const top = zone.captions?.top ?? 1420;
    const tag = { kind: 'tag', text: 'Gráfico arriba', x: 540, y: top - 120, from: 0, to: DURATION, box: { x: 240, y: top - 190, w: 600, h: 180 } };
    const plan = graphicsData(componentLibrary(VIDEO), graphicsRules(selection.values, 'Grow', zone), zone, [tag], () => null);
    const motion = format === 'motion';
    const data: CompositionData = motion
      ? { service: 'Grow', duration: DURATION, beats: [{ role: 'gancho', text: TEXT, visual: '', characters: [], cta: '', start: 0, seconds: DURATION }], plan, edit }
      : { service: 'Grow', duration: DURATION, beats: [], footage: { src: '', start: 0 }, edit, plan };
    const path = join(OUT, `${name}.mp4`);
    const verdict = await compose({
      fps: '30', template: VIDEO, tokens: '', data, width: 1080, height: 1920, path, frames: [],
      ...(motion ? { voice } : { footage }),
    });
    assert.ok(!('errors' in verdict), JSON.stringify(verdict));
    const info = await mediaTools(config).inspectVideo(path);
    assert.equal(info.width, 1080);
    assert.equal(info.height, 1920);
    const [first, second] = edit.captions;
    const last = edit.captions.at(-1);
    const moments = first && second && last
      ? { inicio: first.start + 0.45, 'antes-del-cambio': second.start - 0.1, 'despues-del-cambio': second.start + 0.45, final: last.end - 0.15 }
      : { inicio: 1, medio: DURATION / 2, final: DURATION - 0.5 };
    const frames = Object.entries(moments).map(([moment, at]) => {
      const frame = join(OUT, `${name}-${moment}.png`);
      ffmpeg('-ss', at.toFixed(2), '-i', path, '-frames:v', '1', frame);
      return frame;
    });
    // Una hoja por caso: los fotogramas en fila, a un tercio de tamaño.
    const sheet = join(OUT, `${name}-hoja.png`);
    ffmpeg(...frames.flatMap((frame) => ['-i', frame]), '-filter_complex',
      `${frames.map((_, index) => `[${index}]scale=360:640[f${index}]`).join(';')};${frames.map((_, index) => `[f${index}]`).join('')}hstack=inputs=${frames.length}`, sheet);
    report.push(`${name}: estilo ${edit.style ?? 'sin subtítulos'}, ${edit.captions.length} bloques, franja ${JSON.stringify(zone.captions)}, ${sheet}`);
    if (process.env.EJEMPLOS === '1' && name.startsWith('reel-')) {
      const example = new URL(`../src/server/workspace-updates/assets/140-subtitulos-${name.slice('reel-'.length)}.png`, import.meta.url);
      ffmpeg('-i', frames[2], '-vf', 'scale=360:640', example.pathname.replace(/^\/([A-Za-z]:)/, '$1'));
    }
  }
  console.log(['Fotogramas en ' + OUT, ...report].join('\n'));
});
