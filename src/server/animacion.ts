import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  type AnimationArtifact, type AnimationLayer, type Beat, type CustomAnimation, type SkillChoice, type Spec,
  type VideoZone, boxViolations, CANVAS, SISTEMA_DE_VIDEO, screenZone, videoZone,
} from './domain.ts';
import { gsapPath, sampleAnimation, withBrowser } from './render.ts';
import { selectionOf } from './seleccion.ts';
import type { Workspace } from './workspace.ts';

type Profile = ReturnType<Workspace['profile']>;
type Draft = { reason: string; beat: number; duration: number; timeline: AnimationLayer[] };
const LIMITS = { layers: 4, bytes: 256 * 1024, seconds: 8, validationMs: 30_000, renderMs: 600_000 };
const EASES = ['none', 'sine.inOut', 'power2.in', 'power2.out'];
const point = { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'], additionalProperties: false };
const fields = {
  html: { type: 'string' }, css: { type: 'string' }, icon: { type: 'string' }, w: { type: 'integer' }, h: { type: 'integer' },
  from: point, to: point, ease: { type: 'string', enum: EASES },
};
export const animationSchema = {
  anyOf: [{ type: 'null' }, {
    type: 'object', additionalProperties: false, required: ['reason', 'beat', 'duration', 'timeline'],
    properties: {
      reason: { type: 'string' }, beat: { type: 'integer' }, duration: { type: 'number' },
      timeline: { type: 'array', items: { type: 'object', properties: fields, required: Object.keys(fields), additionalProperties: false } },
    },
  }],
};

export function animationAllowed(skills: SkillChoice[] | null): boolean {
  if (!skills) return true;
  return skills.some(s => s.category === 'animaciones' && s.mode === 'automatico' && !s.problem)
    && skills.some(s => s.category === 'composicion' && s.mode !== 'desactivado' && !s.problem);
}

/** El motion anterior al catálogo no lleva subtítulos. Con selección manda la franja de la opción elegida. */
export function animationZone(profile: Profile, skills: SkillChoice[] | null): VideoZone {
  const values = profile.values(SISTEMA_DE_VIDEO);
  if (!skills) return screenZone(values);
  const selection = selectionOf(skills, values);
  return videoZone(selection.values, { subtitulos: !!selection.captions, graficos: false });
}

export function animationBrief(profile: Profile, options: string[], skills: SkillChoice[] | null): string {
  const { safe, buttons, captions } = animationZone(profile, skills);
  return [
    'En animation devuelve null salvo que no basten las animaciones del catálogo (' + (options.join(', ') || 'sin opciones') + ').',
    'Solo entonces explica en reason por qué y propón una animación adicional para un beat (desde 1).',
    'Desde el inicio de ese beat, duration en segundos dentro del beat (máximo ' + LIMITS.seconds + ').',
    'timeline de GSAP con hasta ' + LIMITS.layers + ' capas simultáneas fromTo, x/y de esquina superior izquierda, w/h en px.',
    'html solo texto con <b>, <i> o <br>. css solo color y background-color #RRGGBB, font-size y border-radius en px. Sin JavaScript.',
    'icon vacío o un ícono del perfil: ' + profile.videoCatalog().icons.join(', '),
    'Respeta la zona segura y evita los botones y la franja de subtítulos si la hay: ' + JSON.stringify({ safe, buttons, captions }),
  ].join(' ');
}

function checkDuration({ beat, duration }: Pick<Draft, 'beat' | 'duration'>, beats: Beat[]) {
  if (!Number.isInteger(beat) || !beats[beat - 1]) throw new Error('El beat de la animación no existe en el guion.');
  if (!Number.isFinite(duration) || !Number.isFinite(beats[beat - 1].seconds) || duration < 0.1 || duration > Math.min(beats[beat - 1].seconds, LIMITS.seconds)) {
    throw new Error('La duración de la animación debe caber en el beat ' + beat + ' y no superar ' + LIMITS.seconds + ' s.');
  }
}

/** Con curvas monótonas y traslación sin escala, esta caja contiene todo el recorrido, incluso entre muestras. */
function checkLayer(layer: AnimationLayer, zone: VideoZone) {
  if (!layer || typeof layer !== 'object') throw new Error('La capa de la animación no es válida.');
  const { html, css, icon, w, h, from, to, ease } = layer;
  if (!from || !to || !EASES.includes(ease) || ![from.x, from.y, to.x, to.y].every(Number.isFinite)
    || Object.keys(layer).some(k => !Object.hasOwn(fields, k)) || [from, to].some(p => Object.keys(p).some(k => k !== 'x' && k !== 'y'))) {
    throw new Error('Usa solo el reloj GSAP fromTo con posiciones numéricas y una curva admitida.');
  }
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > CANVAS.width || h > CANVAS.height) {
    throw new Error('Las dimensiones de la capa no caben en el lienzo.');
  }
  if (typeof html !== 'string' || html.length > 512 || /</.test(html.replace(/<\/?[bi]>|<br>/g, '')) ||
    typeof icon !== 'string' || (!html.replace(/<[^>]*>/g, '').trim() && !icon)) {
    throw new Error('La capa necesita texto con solo b, i y br, o un ícono del perfil.');
  }
  if (typeof css !== 'string' || css.length > 256 || css.split(';').some(rule =>
    rule.trim() && !/^(?:(?:background-)?color:\s*#[\da-fA-F]{6}|(?:font-size|border-radius):\s*[1-9]\d{0,2}px)$/.test(rule.trim()))) {
    throw new Error('CSS no admitido. Usa color, background-color, font-size o border-radius, sin animaciones CSS.');
  }
  const box = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: w + Math.abs(to.x - from.x), h: h + Math.abs(to.y - from.y) };
  const element = 'animación personalizada';
  const problems = boxViolations([{ element, kind: 'animation', text: '', from: 0, to: 1, min: { w, h } }],
    new Map([[element, box]]), { ...zone, bounce: 1, float: 0 });
  if (problems.length) throw new Error(problems.join(' '));
}

const digest = (artifact: AnimationArtifact) => createHash('sha256').update(JSON.stringify(artifact)).digest('hex');

export function checkAnimation(animation: CustomAnimation, beats: Beat[], zone: VideoZone) {
  const { artifact, hash } = animation;
  if (digest(artifact) !== hash) throw new Error('La huella de la animación cambió. Vuelve a preproducir.');
  checkDuration(artifact, beats);
  for (const { png, ...layer } of artifact.timeline) checkLayer(layer, zone);
}

/** Solo la página desechable ve el HTML de Claude y los archivos del perfil. El reproductor recibe píxeles. */
export async function prepareAnimation(
  input: unknown, beats: Beat[], profile: Profile, executablePath?: string, skills: SkillChoice[] | null = null,
): Promise<Spec['animation']> {
  if (input == null) return;
  try {
    const draft = input as Draft;
    const { reason, beat, duration, timeline } = draft;
    if (!Array.isArray(timeline) || !timeline.length) throw new Error('Falta el reloj GSAP. Declara timeline con al menos una capa.');
    if (timeline.length > LIMITS.layers || Buffer.byteLength(JSON.stringify(input)) > LIMITS.bytes) throw new Error('La animación excede el límite de capas o bytes.');
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw new Error('Falta el motivo de la animación o es demasiado largo.');
    if (Object.keys(draft).some(k => !['reason', 'beat', 'duration', 'timeline'].includes(k))) throw new Error('Solo se admite el reloj del plan, sin código adicional.');
    checkDuration(draft, beats);
    const zone = animationZone(profile, skills);
    timeline.forEach(layer => checkLayer(layer, zone));
    if (timeline.every(({ from, to }) => from.x === to.x && from.y === to.y)) throw new Error('El reloj no mueve ninguna capa.');
    const resources = [...new Set(timeline.map(layer => layer.icon).filter(Boolean))];
    const icons = profile.videoCatalog().icons;
    const images = new Map<string, string>();
    for (const name of resources) {
      const svg = icons.includes(name) && profile.videoAsset('icons/' + name + '.svg');
      if (!svg || svg.length > LIMITS.bytes) throw new Error('Ícono ausente o demasiado grande para este perfil: ' + name);
      images.set(name, '<img style="max-width:100%;max-height:100%" src="data:image/svg+xml;base64,' + svg.toString('base64') + '">');
    }
    return await withBrowser(executablePath, async browser => {
      const page = await browser.newPage({ offline: true, javaScriptEnabled: false, serviceWorkers: 'block' });
      await page.route('**', route => route.abort());
      const artifact: AnimationArtifact = { beat, duration, timeline: [], resources, limits: LIMITS };
      for (const layer of timeline) {
        await page.setViewportSize({ width: layer.w, height: layer.h });
        await page.setContent('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
          '<body style="margin:0;display:flex;align-items:center;justify-content:center;height:100vh;font:48px sans-serif;' + layer.css + '">' +
          (images.get(layer.icon) ?? '') + '<div>' + layer.html + '</div></body>');
        const fits = await page.evaluate(() => [...document.body.children].every(node => {
          const rect = node.getBoundingClientRect();
          return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
            && (!(node instanceof HTMLImageElement) || node.naturalWidth > 0);
        }));
        if (!fits) throw new Error('La capa desborda sus dimensiones o su ícono no se pudo dibujar.');
        const png = (await page.screenshot({ type: 'png', omitBackground: true })).toString('base64');
        artifact.timeline.push({ ...layer, png });
        if (Buffer.byteLength(JSON.stringify(artifact)) > LIMITS.bytes) throw new Error('El artefacto supera el límite de bytes.');
      }
      const animation = { reason, artifact, hash: digest(artifact), accepted: false };
      const preview = await browser.newPage({ viewport: CANVAS, offline: true, serviceWorkers: 'block' });
      await preview.route('**', route => route.abort());
      await preview.setContent(animationPage(animation));
      await sampleAnimation(preview, animation, 0);
      return animation;
    }, LIMITS.validationMs);
  } catch (error) {
    return { problem: (error as Error).message };
  }
}

/** El mismo fragmento se añade al timeline main de la vista previa y al de la biblioteca de componentes. */
export function animationScript({ artifact, hash }: CustomAnimation, start: number): string {
  if (digest(artifact) !== hash) throw new Error('La huella de la animación cambió.');
  const layers = artifact.timeline.map(({ png, from, to, ease }) => ({ png, from, to, ease }));
  return `(() => {
    const main = window.__timelines.main;
    const start = ${start}, duration = ${artifact.duration};
    for (const layer of ${JSON.stringify(layers).replace(/</g, '\\u003c')}) {
      const image = document.createElement("img");
      image.dataset.animation = "${hash}";
      image.style.cssText = "position:absolute;top:0;left:0;visibility:hidden;pointer-events:none";
      image.src = "data:image/png;base64," + layer.png;
      document.getElementById("root").append(image);
      // seek(0) no dispara un set inicial. La visibilidad no debe depender del sentido de la búsqueda.
      if (start === 0) image.style.visibility = "visible";
      else main.set(image, {visibility:"visible"}, start);
      main.fromTo(image, layer.from, {...layer.to, duration, ease:layer.ease, force3D:false}, start);
      main.set(image, {visibility:"hidden"}, start + duration);
    }
  })();`;
}

export function animationPage(animation: CustomAnimation, player = ''): string {
  const scripts = [
    readFileSync(gsapPath(), 'utf8').replace(/\r\n/g, '\n'),
    'window.__timelines = {main: gsap.timeline({paused:true})};',
    animationScript(animation, 0),
    player,
  ].filter(Boolean);
  const allowed = scripts.map(script => `'sha256-${createHash('sha256').update(script).digest('base64')}'`).join(' ');
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${allowed}; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
    <body style="margin:0;overflow:hidden"><div id="root"></div>${scripts.map(script => `<script>${script}</script>`).join('')}</body>`;
}
