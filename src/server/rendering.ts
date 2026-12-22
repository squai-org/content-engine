import { readFileSync, rmSync } from 'node:fs';
import { cameraRules, timedCamera } from './camara.ts';
import { type Beat, buildEdit, CANVAS, type Word, captionRules, type TimedCameraMove, type CustomAnimation, type Edit, type EditPlan, SISTEMA_DE_VIDEO, type Slide, type Values, type ValueSchema, screenZone, videoZone } from './domain.ts';
import { type AssetReader, componentLibrary, type GraphicsData, graphicsData, graphicsRules, timedGraphics } from './graficos.ts';
import { type Files, readBackdrop } from './media.ts';
import { assembleCharacters } from './peeps.ts';
import {
  buildCompositionHtml,
  buildSlideHtml,
  type Composer,
  type CompositionJob,
  type CompositionData,
  CompositionErrors,
  compositionData,
  gsapPath,
  localGsap,
  type MediaTools,
  type Photos,
  type Renderer,
  withoutNetwork,
} from './render.ts';
import { templateMeta, type TemplateInfo } from './workspace.ts';
import { outputRate } from './video-output.ts';
import { animationPage, checkAnimation } from './animacion.ts';
import { selectionCaptions } from './seleccion.ts';

/**
 * Template rendering: turns a template plus content into láminas or a video. The template's own
 * meta (`engine`) is the only thing that decides the engine; the pieza's format plays no part here.
 */

export type Template = TemplateInfo & { html: string };

/**
 * Un video grabado ya planificado: sus subtítulos (`edit`), dónde empieza, sus gráficos listos para la biblioteca
 * de componentes, los acercamientos de la cámara y, al producir, su archivo.
 */
export type Footage = { duration: number; edit: Edit; start: number; graphics: GraphicsData; camera?: TimedCameraMove[]; path?: string };
/**
 * Un motion: los beats de su guion, la composición del animador y la palabra de CTA del cierre. Un motion con
 * voz en off lleva su archivo y sus palabras: la música baja bajo ellas y, si la pieza lleva subtítulos, sus
 * bloques siguen esos mismos tiempos.
 */
export type AnimatedReel = {
  beats: Beat[];
  motion?: CompositionData['motion'];
  graphics?: GraphicsData;
  composition: string;
  animation?: CustomAnimation;
  cta_word: string;
  voice?: { path: string; edit: Edit };
};
/**
 * Lo que se renderiza: láminas (plantilla nativa), un motion (con la biblioteca de componentes o, si es anterior, dentro del marco) o un video
 * grabado (plantilla de video). `backdrop`: el asset de la foto de fondo que subió la persona;
 * sustituye a la foto de cada lámina.
 */
export type Content = { service: string; mix?: import('./sounds.ts').AudioMix } & ({ slides: Slide[]; backdrop?: string } | AnimatedReel | { footage: Footage });

export type Engines = {
  videoSelection?: () => import('./seleccion.ts').VideoSelection;
  renderer: Renderer;
  compose: Composer;
  photos: Photos;
  media: Pick<MediaTools, 'frameRate'>;
  /**
   * El perfil dueño: sus tokens, su sistema de video (con las skills que fija, en la vista previa) y el catálogo de
   * íconos, personajes y fuentes del workspace.
   */
  workspace: { tokens(): string; values(schema: ValueSchema): Values; videoAsset: AssetReader; resources: { embed(html: string): string } };
};
export type RenderOptions = { signal?: AbortSignal; onStep?: (name: string, detail: string) => void };
/** Lo que deja un render: los assets de la versión y, en un motion, el frame clave de cada beat (rutas). */
export type Rendered = { assets: string[]; frames: string[] };

type Plan =
  | { engine: 'nativo'; pages: string[] }
  | { engine: 'hyperframes'; data: CompositionData; composition?: string; footage?: string; voice?: string };

const isVideo = (template: Omit<TemplateInfo, 'name'>) => template.engine === 'hyperframes';

/** `images`: la foto de cada lámina ya resuelta (data URI al renderizar, la URL tal cual en la vista previa). */
function plan(engines: Engines, template: Template, content: Content, images: string[] = []): Plan {
  if (isVideo(template)) {
    if ('slides' in content) throw new Error(`La plantilla de video ${template.name} anima un guion, no láminas.`);
    if ('beats' in content) {
      return {
        engine: 'hyperframes',
        data: {
          ...compositionData(content.service, content.beats, content.cta_word),
          ...(content.motion && { motion: content.motion }),
          ...(content.graphics ? { plan: content.graphics } : {}),
          ...(content.voice ? { edit: content.voice.edit } : {}),
        },
        ...(content.graphics ? {} : { composition: assembleCharacters(content.composition) }),
        ...(content.voice ? { voice: content.voice.path } : {}),
      };
    }
    const { duration, edit, start, path, graphics, camera } = content.footage;
    return {
      engine: 'hyperframes',
      data: { service: content.service, duration, beats: [], footage: { src: '', start }, edit, plan: graphics, ...(camera?.length ? { camera } : {}) },
      footage: path,
    };
  }
  if (!('slides' in content)) throw new Error(`La plantilla ${template.name} pinta láminas: el guion y el video grabado necesitan una de video.`);
  const tokens = engines.workspace.tokens();
  const html = engines.workspace.resources.embed(template.html);
  const total = content.slides.length;
  return {
    engine: 'nativo',
    pages: content.slides.map((slide, index) =>
      buildSlideHtml(html, tokens, slide, index, total, { service: content.service, image: images[index] ?? '' }),
    ),
  };
}

function summary(template: Template, content: Content, planned: Plan): [string, string] {
  if (planned.engine === 'nativo') return ['Renderizando láminas', `${planned.pages.length} · ${template.name}`];
  const seconds = Math.round(planned.data.duration);
  if (!('footage' in content)) {
    return ['Renderizando video', `${'beats' in content ? content.beats.length : 0} beats · ${seconds} s · ${template.name}`];
  }
  const { edit } = content.footage;
  return [
    'Renderizando video',
    [`${seconds} s`, `${edit.captions.length} subtítulos`, `${content.footage.graphics.elements.length} gráficos`,
      content.footage.camera?.length ? `${content.footage.camera.length} acercamientos` : '', template.name].filter(Boolean).join(' · '),
  ];
}

/**
 * La foto de cada lámina incrustada, cuando la plantilla lleva foto de fondo; el resto de plantillas no
 * la usan. La subida por la persona se lee del archivo; la de Pexels se descarga.
 */
function embeddedPhotos(engines: Engines, template: Template, content: Content, files: Files): Promise<string[]> {
  if (!template.photo || !('slides' in content)) return Promise.resolve([]);
  const { backdrop, slides } = content;
  if (backdrop) {
    const uploaded = readBackdrop(files.path(backdrop));
    return Promise.resolve(slides.map(() => uploaded));
  }
  return Promise.all(slides.map((slide) => (slide.photo ? engines.photos(slide.photo) : '')));
}

export async function videoJob(
  engines: Engines, template: Template, content: Content, files: Files, signal?: AbortSignal,
  planned = plan(engines, template, content),
): Promise<CompositionJob> {
  if (planned.engine !== 'hyperframes') throw new Error('El boceto necesita una composición de video.');
  const animation = 'beats' in content ? content.animation : undefined;
  if (animation) {
    if (!animation.accepted) throw new Error('La animación no está aprobada.');
    const zone = screenZone(engines.workspace.values(SISTEMA_DE_VIDEO));
    const { plan } = planned.data;
    checkAnimation(animation, planned.data.beats, plan
      ? { ...zone, safe: plan.safe, buttons: plan.buttons ?? zone.buttons, captions: plan.captions }
      : zone);
  }
  return {
    fps: outputRate(planned.footage ? await engines.media.frameRate(planned.footage, signal) : undefined),
    template: engines.workspace.resources.embed(template.html),
    tokens: engines.workspace.tokens(),
    data: planned.data,
    mix: content.mix,
    ...(planned.composition !== undefined ? { composition: planned.composition } : {}),
    ...(animation && { animation }),
    width: template.width,
    height: template.height,
    path: files.path(files.video),
    frames: files.frames(planned.data.beats.length).map(files.path),
    ...(planned.footage ? { footage: planned.footage } : {}),
    ...(planned.voice ? { voice: planned.voice } : {}),
    signal,
  };
}

/**
 * Renders `content` with `template` into `files`; returns the assets written and the key frames. Si el
 * render de video encuentra errores técnicos, lanza `CompositionErrors` con ellos.
 */
export async function render(
  engines: Engines,
  template: Template,
  content: Content,
  files: Files,
  { signal, onStep }: RenderOptions = {},
): Promise<Rendered> {
  signal?.throwIfAborted();
  const planned = plan(engines, template, content, await embeddedPhotos(engines, template, content, files));
  onStep?.(...summary(template, content, planned));
  let assets: string[];
  let frames: string[] = [];
  if (planned.engine === 'hyperframes') {
    assets = [files.video];
    const verified = await engines.compose(await videoJob(engines, template, content, files, signal, planned));
    signal?.throwIfAborted();
    if ('errors' in verified) throw new CompositionErrors(verified.errors);
    frames = verified.frames;
  } else {
    assets = files.images(planned.pages.length);
    await engines.renderer(
      planned.pages.map((html, index) => ({
        html,
        width: template.width,
        height: template.height,
        path: files.path(assets[index]),
      })),
    );
  }
  signal?.throwIfAborted();
  return { assets, frames };
}

const player = (animation = false) => `
(() => {
  const timeline = (window.__timelines || {}).main;
  if (!timeline) return;
  const report = () => parent.postMessage({ player: { time: timeline.time(), playing: !timeline.paused() } }, "*");
  timeline.eventCallback("onUpdate", report);
  timeline.eventCallback("onComplete", () => { timeline.pause(); ${animation ? 'timeline.seek(0);' : ''} report(); });
  addEventListener("message", (event) => {
    const command = event.data && event.data.player;
    if (!command) return;
    if (command.seek !== undefined) timeline.pause().seek(command.seek);
    if (command.play) { if (timeline.progress() >= 1) timeline.seek(0); timeline.play(); }
    if (command.pause) timeline.pause();
    report();
  });
  timeline.play(0);
})();`;

export function previewAnimation(animation: CustomAnimation) {
  return {
    hash: animation.hash,
    html: animationPage(animation, player(true)),
  };
}

/** Los segundos que muestra la vista previa de un componente: sus entradas caben de sobra. */
const COMPONENT_PREVIEW_SECONDS = 4;

/**
 * La vista previa aislada de un componente de Biblioteca: su subcomposición sola sobre el lienzo de 1080×1920, con
 * los tokens del perfil, GSAP y los recursos de `recursos/` en línea, sin red. Su timeline corre con el reproductor.
 */
export function previewComponent(code: string, workspace: { tokens(): string; videoAsset: AssetReader }) {
  const inner = /<template>([\s\S]*)<\/template>/i.exec(code)?.[1] ?? code;
  const body = inner.replace(/recursos\/((?:icons|peeps|fonts)\/[a-z0-9][a-z0-9_.-]*\.(?:svg|woff2))/gi, (whole, path: string) => {
    const bytes = workspace.videoAsset(path);
    const mime = path.endsWith('.svg') ? 'image/svg+xml' : 'font/woff2';
    return bytes ? `data:${mime};base64,${bytes.toString('base64')}` : whole;
  });
  const gsap = readFileSync(gsapPath(), 'utf8');
  const start = `
(() => {
  const key = Object.keys(window.__timelines).find((name) => name !== 'main');
  const main = gsap.timeline({ paused: true });
  if (key) main.add(window.__timelines[key].paused(false), 0);
  main.set({}, {}, ${COMPONENT_PREVIEW_SECONDS});
  window.__timelines.main = main;
})();`;
  const html = withoutNetwork(`<!doctype html><html><head><meta charset="utf-8"><style>${workspace.tokens()}
html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:#fff}</style>
<script>${gsap}</script><script>window.__timelines = {};</script></head>
<body><div style="position:relative;width:1080px;height:1920px;overflow:hidden">${body}</div>
<script>${start}</script><script>${player(true)}</script></body></html>`, true);
  return { html, duration: COMPONENT_PREVIEW_SECONDS };
}

const SAMPLE_WORDS =
  'Así se ve un video grabado con subtítulos. Cada palabra se enciende cuando se dice. Encima van gráficos, íconos y personajes.';

/** La muestra del reel grabado: palabras de ejemplo, sus subtítulos y gráficos de la biblioteca de la plantilla. */
function sampleFootage(engines: Engines, template: Template, service: string): Footage {
  const words = SAMPLE_WORDS.split(' ').map((text, index) => ({
    text,
    start: 0.2 + index * 0.42,
    end: 0.2 + index * 0.42 + 0.38,
  }));
  const transcript = { duration: 0.2 + words.length * 0.42 + 3, words };
  const library = componentLibrary(template.html);
  const plan: EditPlan = { trim: { start: 0, end: transcript.duration }, fixes: [], graphics: library.sample };
  const selection = engines.videoSelection?.();
  const values = selection?.values ?? engines.workspace.values(SISTEMA_DE_VIDEO);
  const captions = selection ? selectionCaptions(selection) : captionRules(values);
  const graficos = selection?.on('graficos') ?? true;
  const zone = videoZone(values, { subtitulos: Boolean(captions), graficos });
  const rules = graficos ? graphicsRules(values, service, zone) : null;
  const graphics = graphicsData(library, rules, zone, timedGraphics(transcript, plan, library), engines.workspace.videoAsset);
  // Con cámara, la muestra se acerca de a poco al centro de la frase del medio, como lo haría un reel.
  const camera = selection?.on('camara')
    ? timedCamera(transcript, { ...plan, camera: [{ from: 8, to: 15, focus: { x: CANVAS.width / 2, y: 760 }, scale: cameraRules(values).maxScale, transition: 'suave' }] }, cameraRules(values))
    : [];
  return { ...buildEdit(transcript, plan, captions), start: 0, graphics, camera };
}

const SAMPLE_SLIDES: Slide[] = [
  {
    kicker: 'Guía',
    title: 'Un título con la [[frase clave]] resaltada',
    body: 'Línea de apoyo que explica la idea.',
    note: '(anotación breve y humana)',
    source: 'Fuente del dato, 2026',
  },
  {
    kicker: 'Paso 1',
    title: 'Primera idea, [[una sola]] por lámina',
    body: 'El apoyo desarrolla el título en dos o tres líneas, sin repetirlo.',
    note: 'Una nota al margen.',
    source: 'Fuente del dato, 2026',
  },
  {
    kicker: 'Paso 2',
    title: 'Segunda idea con [[énfasis]]',
    body: 'Texto de apoyo de ejemplo para medir cuánto cabe en la lámina.',
    note: 'Otra nota corta.',
    source: '',
  },
  {
    kicker: 'Paso 3',
    title: 'Tercera idea, [[directa]]',
    body: 'El contenido real lo escribe el agente al producir la pieza.',
    note: '',
    source: 'Fuente del dato, 2026',
  },
  {
    kicker: 'Paso 4',
    title: 'Cuarta idea para [[cerrar]] el argumento',
    body: 'Apoyo breve.',
    note: 'Última nota.',
    source: '',
  },
  {
    kicker: 'Cierre',
    title: 'El cierre con la [[llamada a la acción]]',
    body: 'Una línea que dice qué hacer ahora.',
    note: '',
    source: 'Fuentes del carrusel',
  },
];

const SAMPLE_PHOTO_SLIDE: Slide = {
  kicker: '',
  title: 'El problema no es el equipo, es el [[proceso]]',
  body: 'Ordenarlo primero hace que todo lo demás fluya.',
  note: '(una nota a mano)',
  photo: 'https://images.pexels.com/photos/3184465/pexels-photo-3184465.jpeg?auto=compress&cs=tinysrgb&w=1600',
  align: 'right',
  position: 'center',
};

/**
 * El guion de muestra de un motion: un concepto completo de 41,7 s, con los segundos de cada beat ya
 * escritos, como los dejó el servidor, porque la composición de muestra está cortada a esos tiempos.
 */
const SAMPLE_GUION: Beat[] = [
  { role: 'gancho', text: 'Un agente no es [[chat]]', visual: 'La frase entera desde el primer frame.', characters: ['sofi: sorpresa'], cta: '', seconds: 5.3 },
  { role: 'tension', text: 'Le pides algo y solo responde texto', visual: 'Fondo oscuro, burbuja de chat que se apila.', characters: ['sofi: preocupacion'], cta: '', seconds: 6.7 },
  { role: 'definicion', text: 'Un agente [[decide]] el siguiente paso', visual: 'La burbuja se convierte en una tarjeta.', characters: [], cta: '', seconds: 5 },
  { role: 'mecanismo', text: 'Mira, elige herramienta, actúa y revisa', visual: 'Un ciclo de cuatro chips que se encienden.', characters: [], cta: '', seconds: 6 },
  { role: 'ejemplo', text: 'Ordena tu bandeja y agenda reuniones', visual: 'Tarjetas de correo que se clasifican solas.', characters: [], cta: '', seconds: 5 },
  { role: 'remate', text: 'No conversa contigo: [[trabaja]] por ti', visual: 'Vuelve la composición del gancho.', characters: ['sofi: alegria'], cta: '', seconds: 6 },
  { role: 'cierre', text: 'Aprende a crear el tuyo', visual: 'Color del servicio y logo.', characters: [], cta: 'Escribe AGENTE por mensaje', seconds: 7.7 },
];

/** La composición del reel de ejemplo para el guion de muestra: lo que el animador escribe dentro del marco. */
const SAMPLE_COMPOSITION = readFileSync(new URL('./reel-sample.html', import.meta.url), 'utf8');

/** Sample content for a template: a recorded video or the sample reel when it animates, otherwise sample láminas. */
function sampleContent(engines: Engines, template: Template, service: string, slides: Slide[]): Content {
  if (!isVideo(template)) return { service, slides };
  return template.footage
    ? { service, footage: sampleFootage(engines, template, service) }
    : { service, beats: SAMPLE_GUION, composition: SAMPLE_COMPOSITION, cta_word: 'AGENTE' };
}

function fromHtml(html: string): Template | null {
  const meta = templateMeta(html);
  return meta ? { name: '', ...meta, html } : null;
}

export type Preview = Omit<TemplateInfo, 'name'> & { duration?: number; slides: string[] };

/** HTML of `html` filled with sample content, one page per lámina or a single playable video page. */
export function preview(engines: Engines, html: string, service: string): Preview | null {
  const template = fromHtml(html);
  if (!template) return null;
  const { name: _name, html: _html, ...meta } = template;
  const multiple = meta.formats.includes('carrusel') || meta.formats.includes('reel');
  const slides = template.photo ? [SAMPLE_PHOTO_SLIDE] : multiple ? SAMPLE_SLIDES : SAMPLE_SLIDES.slice(0, 1);
  const content = sampleContent(engines, template, service, slides);
  const planned = plan(engines, template, content, slides.map((slide) => slide.photo ?? ''));
  if (planned.engine === 'nativo') return { ...meta, slides: planned.pages };
  const page = localGsap(
    buildCompositionHtml(engines.workspace.resources.embed(html), engines.workspace.tokens(), planned.data, planned.composition),
    `<script>${readFileSync(gsapPath(), 'utf8')}</script>`,
  ).replace(/<\/body>/i, () => `<script>${player()}</script></body>`);
  return { ...meta, duration: planned.data.duration, slides: [page] };
}

/** The template when it is a reel template that renders as video, the only kind with a video sample. */
export function sampleTemplate(html: string): Template | null {
  const template = fromHtml(html);
  return template?.formats.includes('reel') && isVideo(template) ? template : null;
}

/** La muestra solo guarda su video: los frames clave son para el pase visual de una pieza, no para la vista Plantillas. */
export async function renderSample(engines: Engines, template: Template, service: string, files: Files): Promise<string[]> {
  const { assets, frames } = await render(engines, template, sampleContent(engines, template, service, []), files);
  for (const frame of frames) rmSync(frame, { force: true });
  return assets;
}
