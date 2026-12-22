import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, chromium, type Page } from 'playwright-core';
import type { GraphicsData } from './graficos.ts';
import type { VideoInfo } from './video-output.ts';
import { cameraScript } from './camara.ts';
import { motionScript, type MotionStyle } from './motion.ts';
import { type Beat, type CustomAnimation, type Edit, type Face, FONT_HOSTS, type FrameInstant, type Slide, slidePosition, type TimedCameraMove, type VideoZone } from './domain.ts';

export type RenderJob = { html: string; width: number; height: number; path: string };
export type Renderer = (jobs: RenderJob[]) => Promise<void>;
/** Baja la foto de una lámina y la devuelve como data URI, lista para incrustar en el HTML. */
export type Photos = (url: string) => Promise<string>;

/** Un beat del guion en el video, con el segundo en que empieza: el corte que respeta la composición. */
export type TimedBeat = Beat & { start: number };
/**
 * Los datos del video. Un reel animado lleva sus beats cronometrados y la palabra de CTA, que el
 * marco pone en la escena de cierre; un reel grabado, su video, sus subtítulos (`edit`) y su plan de gráficos
 * (`plan`), que dibuja la biblioteca de componentes, sin beats.
 */
export type CompositionData = {
  service: string;
  duration: number;
  beats: TimedBeat[];
  cta_word?: string;
  footage?: { src: string; start: number };
  edit?: Edit;
  plan?: GraphicsData;
  motion?: MotionStyle;
  /** Los acercamientos de la cámara sobre el video grabado; sin ellos, el encuadre original. */
  camera?: TimedCameraMove[];
};
/**
 * `template` es la plantilla de video: el marco en un reel animado. `composition`, lo que el animador
 * escribió para ese reel, que el marco recibe en su lugar. `frames`, dónde va el frame clave de cada beat.
 */
export type CompositionJob = {
  /** Solo capturas de la composición, sin codificar video ni mezclar audio. */
  scenes?: import('./domain.ts').Scene[];
  /** Imagen de una versión anterior para cambiar solo la mezcla, sin pasar por HyperFrames. */
  picture?: string;
  mix?: import('./sounds.ts').AudioMix;
  fps: string;
  template: string;
  /** Los tokens del perfil dueño de la plantilla: sus colores y fuentes. */
  tokens: string;
  data: CompositionData;
  composition?: string;
  animation?: CustomAnimation;
  width: number;
  height: number;
  path: string;
  frames: string[];
  footage?: string;
  /** La voz en off de un motion: se mezcla como la voz del video, bajo la que baja la música. */
  voice?: string;
  signal?: AbortSignal;
};
export type { Face, FrameInstant };
/** El frame de un instante, a 1080×1920 y marcado (cuadrícula, zona segura, franja de subtítulos), con sus caras. */
export type MarkedFrame = FrameInstant & { path: string; faces: Face[] };
/** El pasa-altos (Hz), el volumen integrado (LUFS) y el pico (dBFS) de la voz: los de la mezcla del perfil. */
export type VoiceLevels = { highpass: number; lufs: number; peakDb: number };
export type MediaTools = {
  frameRate: (path: string, signal?: AbortSignal) => Promise<string>;
  inspectVideo: (path: string) => Promise<VideoInfo>;
  normalize: (source: string, target: string, signal?: AbortSignal) => Promise<number>;
  /**
   * Deja la voz en off en `target` (AAC) con el pasa-altos y el volumen de `levels` y una reducción de ruido leve;
   * devuelve su duración.
   */
  normalizeVoice: (source: string, target: string, levels: VoiceLevels, signal?: AbortSignal) => Promise<number>;
  transcribe: (path: string, signal?: AbortSignal) => Promise<{ text: string; start: number; end: number }[]>;
  /** La medición del audio de un video, en texto: el nivel por tramos cortos, para que el productor la compruebe. */
  listen: (path: string, signal?: AbortSignal) => Promise<string>;
  /** Extrae y marca un frame del video por instante, en `folder`, en el mismo orden, con la zona segura y la franja de `zone`. */
  frames: (video: string, instants: FrameInstant[], folder: string, zone: VideoZone, signal?: AbortSignal) => Promise<MarkedFrame[]>;
};
/**
 * Lo que verificó el render: un frame clave por beat (las rutas de `job.frames`, vacío en un reel grabado)
 * o los errores técnicos que lo impidieron (error de JavaScript, timeline sin registrar, duración distinta).
 */
export type Verification = { frames: string[]; faces?: Face[][] } | { errors: string[] };
export type Composer = (job: CompositionJob) => Promise<Verification>;

/** El render de un reel encontró errores técnicos en la composición: el animador los puede corregir. */
export class CompositionErrors extends Error {
  readonly errors: string[];
  constructor(errors: string[]) {
    super(errors.join(' '));
    this.errors = errors;
  }
}

const FONT_WAIT_MS = 8000;
/** Lo que puede diferir la duración del timeline de la del guion sin contar como error (redondeo de los beats). */
const DURATION_TOLERANCE = 0.05;

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char]).replace(/\n/g, '<br>');
}

function rich(text: string): string {
  return escapeHtml(text).replace(/\[\[(.+?)\]\]/g, '<mark>$1</mark>');
}

export function buildSlideHtml(
  template: string,
  tokens: string,
  slide: Slide,
  index: number,
  total: number,
  context: Record<string, string> = {},
): string {
  const values: Record<string, string> = {
    tokens,
    kicker: escapeHtml(slide.kicker),
    title: rich(slide.title),
    body: rich(slide.body),
    note: escapeHtml(slide.note ?? ''),
    source: escapeHtml(slide.source ?? ''),
    index: String(index + 1),
    total: String(total),
    position: slidePosition(index, total),
    // El diseño que eligió el productor, si la plantilla lo dibuja; si no, la lámina muestra el de su lugar.
    design: slide.design && /^[\w-]+$/.test(slide.design) && template.includes(`data-lamina="${slide.design}"`) ? slide.design : '',
    service: '',
    seconds: '4',
    lang: 'es',
    align: slide.align ?? 'center',
    image_position: slide.position ?? 'center',
    image: '',
  };
  // Los campos propios que declara una plantilla visual: vacíos si la lámina no los trae, nunca el marcador.
  for (const field of /<meta name="campos" content="([^"]*)"/.exec(template)?.[1].split(',') ?? []) {
    if (!Object.hasOwn(values, field)) values[field] = rich(slide.fields?.[field] ?? '');
  }
  for (const [key, value] of Object.entries(context)) values[key] = escapeHtml(value);
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

/**
 * La story de foto: la foto de la persona a 1080×1920 (cubre el lienzo, centrada) y, con `slide`, su texto en
 * el rectángulo que eligió el productor, sobre un panel que asegura el contraste. Sin `slide`, solo la foto: la
 * que se mira para detectar los rostros y ubicar el texto.
 */
export function storyPhotoHtml(photo: string, tokens: string, slide?: Slide): string {
  const box = slide?.box;
  const dark = slide?.tone !== 'oscuro';
  const text = slide && box
    ? `<div class="texto" style="left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px">${
        [
          slide.kicker ? `<p class="kicker">${escapeHtml(slide.kicker)}</p>` : '',
          `<h1>${rich(slide.title)}</h1>`,
          slide.body ? `<p class="body">${rich(slide.body)}</p>` : '',
        ].join('')
      }</div>`
    : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
${tokens}
html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:#000}
.foto{position:absolute;inset:0;width:1080px;height:1920px;object-fit:cover;object-position:center}
.texto{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;gap:18px;padding:36px 40px;border-radius:28px;
font-family:var(--fuente,sans-serif);color:${dark ? '#fff' : '#111'};background:${dark ? 'rgba(0,0,0,0.58)' : 'rgba(255,255,255,0.82)'}}
.texto h1{margin:0;font-size:64px;line-height:1.08;font-weight:800}
.texto mark{background:none;color:var(--acento,${dark ? '#ffd84d' : '#1f4fff'})}
.texto .kicker{margin:0;font-size:30px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;opacity:0.85}
.texto .body{margin:0;font-size:38px;line-height:1.25}
</style></head><body><img class="foto" src="${photo}" alt="">${text}</body></html>`;
}

export function compositionData(service: string, beats: Beat[], ctaWord: string): CompositionData {
  let start = 0;
  const timed = beats.map((beat) => {
    const scene = { ...beat, start };
    start = Math.round((start + beat.seconds) * 10) / 10;
    return scene;
  });
  return { service, duration: start, beats: timed, cta_word: ctaWord };
}

const GSAP_TAG = /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/gsap@[^"]*"><\/script>/;

export function gsapPath(): string {
  return createRequire(import.meta.url).resolve('gsap/dist/gsap.min.js');
}

export function localGsap(html: string, replacement: string): string {
  return html.replace(GSAP_TAG, () => replacement);
}

/**
 * El render de un reel animado corre una composición escrita por un agente: el navegador solo puede
 * pedir a la red las fuentes de Google. Todo lo demás es local o en línea.
 */
const NETWORK_POLICY = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com data:',
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  // default-src no cubre los formularios: sin esto la composición podría enviar uno fuera.
  "form-action 'none'",
].join('; ');

export function withoutNetwork(html: string, offline = false): string {
  const policy = offline
    ? "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'"
    : NETWORK_POLICY;
  return html.replace(/<head[^>]*>/i, (head) => `${head}<meta http-equiv="Content-Security-Policy" content="${policy}">`);
}

/**
 * La plantilla de video con sus datos; en el marco, también con la composición en su lugar. Con video grabado y
 * acercamientos, también el script de la cámara: vista previa, boceto y render encuadran igual.
 */
export function buildCompositionHtml(template: string, tokens: string, data: CompositionData, composition = ''): string {
  // Las fuentes del plan van en su lugar de la plantilla, como reglas @font-face; no se repiten en los datos.
  if (data.plan && !data.footage) template = template.replace(/<video\b[^>]*id="footage"[^>]*><\/video>/i, '');
  const { fonts = '', ...plan } = data.plan ?? {};
  const values: Record<string, string> = {
    tokens,
    composition,
    fonts: fonts.replace(/<\//g, '<\\/'),
    data: JSON.stringify(data.plan ? { ...data, plan } : data).replace(/</g, '\\u003c'),
    duration: String(data.duration),
    footage: data.footage?.src ?? '',
    media_start: String(data.footage?.start ?? 0),
  };
  const page = template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
  const script = data.footage ? cameraScript(data.camera ?? []) : motionScript(data);
  return script ? page.replace(/<\/body>/i, () => `<script>${script}</script></body>`) : page;
}

/** `waitUntil`: el reel no espera a que la red quede quieta; sus fuentes tienen el mismo tope que el resto. */
async function load(page: Page, html: string, waitUntil: 'networkidle' | 'domcontentloaded' = 'networkidle'): Promise<void> {
  await page.setContent(html, { waitUntil });
  await page.evaluate(
    (limit) =>
      Promise.race([
        document.fonts.ready.then(() => undefined),
        new Promise<void>((done) => setTimeout(done, limit)),
      ]),
    FONT_WAIT_MS,
  );
}

/** Los procesos que reproducen propuestas reciben solo las variables necesarias para arrancar. */
export function renderEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|LANG|LC_ALL|LD_LIBRARY_PATH)$/i.test(name)));
}

export async function withBrowser<T>(
  executablePath: string | undefined,
  work: (browser: Browser) => Promise<T>,
  budgetMs?: number,
): Promise<T> {
  const start = Date.now();
  const browser = await chromium.launch({
    executablePath,
    ...(budgetMs !== undefined && { timeout: Math.max(1, budgetMs), env: renderEnvironment(), args: ['--js-flags=--max-old-space-size=192'] }),
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    if (budgetMs === undefined) return await work(browser);
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('La animación agotó el tiempo de validación.')), Math.max(0, budgetMs - (Date.now() - start)));
    });
    return await Promise.race([work(browser), deadline]);
  } finally {
    clearTimeout(timer);
    await browser.close();
  }
}

/** Ojos, nariz y boca (los que ningún rectángulo puede tapar) van en rojo; las orejas, en azul. */
function faceMarks(faces: Face[]): string {
  return faces
    .map(({ box, points }) =>
      [
        `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="none" stroke="#00e05a" stroke-width="5"/>`,
        ...points.map(
          (point, index) =>
            `<circle cx="${point.x}" cy="${point.y}" r="11" fill="${index < 4 ? '#ff1f1f' : '#1f8bff'}" stroke="#fff" stroke-width="3"/>`,
        ),
      ].join('\n'),
    )
    .join('\n');
}

/**
 * La página de un frame marcado: la imagen a 1080×1920 con la zona segura sombreada, la franja de
 * subtítulos, la caja y los puntos de cada cara y una cuadrícula cada 100 px rotulada encima, para
 * que el agente dé coordenadas.
 */
export function markedFrameHtml(image: string, zone: VideoZone, faces: Face[] = []): string {
  const { left, right, top, bottom } = zone.safe;
  const band = zone.captions;
  const grid: string[] = [];
  for (let x = 100; x < 1080; x += 100) {
    grid.push(`<line x1="${x}" y1="0" x2="${x}" y2="1920"/>`, `<text x="${x + 4}" y="22">${x}</text>`);
  }
  for (let y = 100; y < 1920; y += 100) {
    grid.push(`<line x1="0" y1="${y}" x2="1080" y2="${y}"/>`, `<text x="4" y="${y - 6}">${y}</text>`);
  }
  const shade = 'fill="rgba(255,0,80,0.4)"';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:#000}
img,svg{position:absolute;inset:0;width:1080px;height:1920px}
svg line{stroke:rgba(255,255,255,0.55);stroke-width:2}
svg text{fill:#fff;font:bold 22px sans-serif;paint-order:stroke;stroke:#000;stroke-width:4px}
</style></head><body><img src="${image}"><svg viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">
<rect x="0" y="0" width="1080" height="${top}" ${shade}/>
<rect x="0" y="${bottom}" width="1080" height="${1920 - bottom}" ${shade}/>
<rect x="0" y="${top}" width="${left}" height="${bottom - top}" ${shade}/>
<rect x="${right}" y="${top}" width="${1080 - right}" height="${bottom - top}" ${shade}/>
<rect x="${zone.buttons.left}" y="${zone.buttons.top}" width="${1080 - zone.buttons.left}" height="${1920 - zone.buttons.top}" ${shade}/>
${band ? `<rect x="${left}" y="${band.top}" width="${right - left}" height="${band.bottom - band.top}" fill="rgba(255,200,0,0.3)" stroke="#ffc800" stroke-width="4" stroke-dasharray="16 10"/>
<text x="${left + 12}" y="${band.top + 34}">SUBTÍTULOS</text>` : ''}
${faceMarks(faces)}
${grid.join('\n')}
</svg></body></html>`;
}

/** El origen ficticio desde donde la página de detección carga MediaPipe; todo se sirve del disco. */
const DETECTOR_ORIGIN = 'http://rostros.local';

/**
 * Lo que sirve la página de detección de rostros: MediaPipe Tasks Vision y su WASM, instalados desde
 * npm, y el modelo BlazeFace short-range, guardado en `assets/mediapipe`. Nada sale a la red.
 */
function detectorFiles(): Record<string, { path: string; type: string }> {
  const vision = dirname(createRequire(import.meta.url).resolve('@mediapipe/tasks-vision'));
  const model = fileURLToPath(new URL('../../assets/mediapipe/blaze_face_short_range.tflite', import.meta.url));
  return {
    '/': { path: '', type: 'text/html' },
    '/vision_bundle.mjs': { path: join(vision, 'vision_bundle.mjs'), type: 'text/javascript' },
    '/wasm/vision_wasm_internal.js': { path: join(vision, 'wasm', 'vision_wasm_internal.js'), type: 'text/javascript' },
    '/wasm/vision_wasm_internal.wasm': { path: join(vision, 'wasm', 'vision_wasm_internal.wasm'), type: 'application/wasm' },
    '/blaze_face_short_range.tflite': { path: model, type: 'application/octet-stream' },
  };
}

/** Abre en `page` el detector de rostros de MediaPipe (BlazeFace short-range, en CPU, sin red). */
async function openFaceDetector(page: Page): Promise<void> {
  const files = detectorFiles();
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const file = url.origin === DETECTOR_ORIGIN ? files[url.pathname] : undefined;
    if (!file) return route.abort();
    return route.fulfill({
      body: file.path ? readFileSync(file.path) : '<!doctype html><html><body></body></html>',
      contentType: file.type,
    });
  });
  await page.goto(`${DETECTOR_ORIGIN}/`);
  await page.evaluate(async () => {
    const { FaceDetector, FilesetResolver } = await import(`${location.origin}/vision_bundle.mjs`);
    const fileset = await FilesetResolver.forVisionTasks(`${location.origin}/wasm`);
    (window as unknown as { detector: unknown }).detector = await FaceDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${location.origin}/blaze_face_short_range.tflite`, delegate: 'CPU' },
      runningMode: 'IMAGE',
    });
  });
}

/**
 * Las caras de una imagen (data URL) en px de la imagen: caja y 6 puntos (ojos, nariz, boca, orejas).
 * Corre en la página que abrió `openFaceDetector`.
 */
function detectFaces(page: Page, image: string): Promise<Face[]> {
  return page.evaluate(async (source) => {
    type Detection = {
      boundingBox?: { originX: number; originY: number; width: number; height: number };
      keypoints: { x: number; y: number }[];
    };
    const detector = (window as unknown as { detector: { detect: (image: HTMLImageElement) => { detections: Detection[] } } })
      .detector;
    const img = new Image();
    img.src = source;
    await img.decode();
    const { naturalWidth: width, naturalHeight: height } = img;
    return detector.detect(img).detections.flatMap(({ boundingBox: box, keypoints }) =>
      box
        ? [
            {
              box: { x: Math.round(box.originX), y: Math.round(box.originY), w: Math.round(box.width), h: Math.round(box.height) },
              points: keypoints.map((point) => ({ x: Math.round(point.x * width), y: Math.round(point.y * height) })),
            },
          ]
        : [],
    );
  }, image);
}

/**
 * Detecta las caras de cada frame (`source`, imagen del video a 1080×1920) con MediaPipe, lo marca y
 * lo guarda como JPG en `path`. Devuelve las caras de cada frame, en el mismo orden.
 */
export function markFrames(executablePath: string | undefined, frames: { source: string; path: string }[], zone: VideoZone): Promise<Face[][]> {
  return withBrowser(executablePath, async (browser) => {
    const detecting = await browser.newPage();
    await openFaceDetector(detecting);
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
    const found: Face[][] = [];
    for (const frame of frames) {
      const image = `data:image/png;base64,${readFileSync(frame.source).toString('base64')}`;
      const faces = await detectFaces(detecting, image);
      await page.setContent(markedFrameHtml(image, zone, faces), { waitUntil: 'load' });
      mkdirSync(dirname(frame.path), { recursive: true });
      await page.screenshot({ path: frame.path, type: 'jpeg', quality: 85 });
      found.push(faces);
    }
    return found;
  });
}

type Timelines = { __timelines?: Record<string, { duration?: () => number; paused?: () => boolean; seek: (time: number) => void } | undefined> };

/** Muestrea en ambos sentidos. La misma posición del reloj debe producir los mismos píxeles. */
export async function sampleAnimation(page: Page, { artifact, hash }: CustomAnimation, start: number) {
  const { duration, timeline } = artifact;
  const layers = timeline.map(({ from, to, w, h }) => ({ from, to, w, h }));
  let middle: Buffer | undefined;
  let first: Buffer | undefined;
  for (const fraction of [0, 0.5, 0.99, 1, 0.5, 0]) {
    const valid = await page.evaluate(async ({ hash, at, end, layers, fraction }) => {
      const clock = (window as unknown as Timelines).__timelines?.main;
      if (!clock?.seek || !clock.paused?.() || !clock.duration || clock.duration() + 0.0001 < end) return false;
      const images = [...document.querySelectorAll<HTMLImageElement>('img[data-animation]')];
      await Promise.all(images.map(image => image.decode()));
      clock.seek(at);
      return images.length === layers.length && images.every((image, i) => {
        const { from, to, w, h } = layers[i];
        const rect = image.getBoundingClientRect();
        if (image.dataset.animation !== hash) return false;
        const style = getComputedStyle(image);
        if (fraction === 1) return style.visibility === 'hidden';
        // Una traslación fraccionaria también redondea los bordes de la caja en Chromium.
        const inside = (v: number, a: number, b = a) => v >= Math.min(a, b) - 0.01 && v <= Math.max(a, b) + 0.01;
        const last = fraction === 0 ? from : to;
        return style.visibility === 'visible' && style.opacity === '1' && inside(rect.width, w) && inside(rect.height, h)
          && inside(rect.x, from.x, last.x) && inside(rect.y, from.y, last.y);
      });
    }, { hash, at: start + duration * fraction, end: start + duration, layers, fraction });
    if (!valid) throw new Error('Falta el reloj o una capa no aparece en la zona prevista del fotograma de muestra.');
    if (fraction === 1) continue;
    const frame = await page.screenshot();
    if (fraction === 0) {
      if (first && !frame.equals(first)) throw new Error('El reloj no reproduce el primer fotograma de muestra.');
      first = frame;
    }
    if (fraction === 0.99 && first?.equals(frame)) throw new Error('No se detecta movimiento en los fotogramas de muestra.');
    if (fraction === 0.5) {
      if (middle && !frame.equals(middle)) throw new Error('El reloj no reproduce el mismo fotograma de muestra.');
      middle = frame;
    }
  }
}

/**
 * Verifica en el navegador la página de un reel animado (el marco con su composición y GSAP incrustado)
 * antes de renderizar el video: sin errores de JavaScript, con el timeline `main` registrado y con la
 * duración del guion. Si cumple, deja en `job.frames` el frame clave de cada beat (su punto medio) y los
 * devuelve; si no, devuelve los errores técnicos tal cual. La red la cierra la página (`withoutNetwork`)
 * y, por si la política fallara, aquí el navegador además corta toda petición salvo las de las fuentes.
 */
export function verifyComposition(
  executablePath: string | undefined,
  html: string,
  job: Pick<CompositionJob, 'data' | 'width' | 'height' | 'frames' | 'scenes' | 'animation'>,
  background?: (at: number) => Promise<string>,
): Promise<Verification> {
  return withBrowser(executablePath, async (browser) => {
    const page = await browser.newPage({ viewport: { width: job.width, height: job.height }, deviceScaleFactor: 1,
      ...(job.animation && { offline: true, serviceWorkers: 'block' }) });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`Error de JavaScript en la página: ${error.message}`));
    await page.route('**', (route) => {
      const { protocol, hostname } = new URL(route.request().url());
      return !job.animation && protocol === 'https:' && FONT_HOSTS.has(hostname) ? route.continue() : route.abort();
    });
    await load(page, html, 'domcontentloaded');
    const duration = await page.evaluate(() => {
      const timeline = (window as unknown as Timelines).__timelines?.main;
      return typeof timeline?.duration === 'function' ? timeline.duration() : null;
    });
    if (duration === null) errors.push('El timeline main no está registrado en window.__timelines.');
    else if (!Number.isFinite(duration) || Math.abs(duration - job.data.duration) > DURATION_TOLERANCE) {
      errors.push(`El timeline dura ${Math.round(duration * 100) / 100} s; el guion dura ${job.data.duration} s.`);
    }
    if (errors.length) return { errors };
    if (job.animation) await sampleAnimation(page, job.animation, job.data.beats[job.animation.artifact.beat - 1].start);
    const detecting = job.scenes && job.data.footage ? await browser.newPage() : null;
    if (detecting) await openFaceDetector(detecting);
    const faces: Face[][] = [];
    const instants = job.scenes?.map(scene => scene.at) ?? job.data.beats.map(beat => beat.start + beat.seconds / 2);
    for (const [index, at] of instants.entries()) {
      const scene = job.scenes?.[index];
      if (scene && background) {
        const safe = job.data.plan?.safe;
        if (!safe) throw new Error('Falta la zona segura del boceto.');
        await page.evaluate(async ({ src, safe, number }) => {
          document.getElementById('scene-guide')?.remove();
          if (src) {
            const image = new Image();
            image.src = src;
            await image.decode();
            image.id = 'footage';
            const previous = document.getElementById('footage');
            if (previous) previous.replaceWith(image);
            else (document.getElementById('root') ?? document.body).prepend(image);
          }
          const guide = document.createElement('div');
          guide.id = 'scene-guide';
          guide.style.cssText = `position:fixed;z-index:2147483647;left:${safe.left}px;top:${safe.top}px;width:${safe.right-safe.left}px;height:${safe.bottom-safe.top}px;outline:4px dashed #00ffdb;box-shadow:0 0 0 5px #0008`;
          const badge = document.createElement('span');
          badge.style.cssText = 'position:absolute;bottom:100%;left:0;background:#101820;color:white;font:bold 42px sans-serif;padding:10px 24px';
          badge.textContent = String(number);
          guide.append(badge);
          document.body.append(guide);
        }, { src: await background(at), safe, number: scene.number });
      }
      await page
        .evaluate((time) => {
          // seek devuelve el timeline: no se devuelve a Node, que intentaría serializarlo.
          (window as unknown as Timelines).__timelines?.main?.seek(time);
        }, at)
        .catch((error: Error) => errors.push(`Error de JavaScript en la página: ${error.message}`));
      mkdirSync(dirname(job.frames[index]), { recursive: true });
      const jpg = await page.screenshot({ path: job.frames[index], type: 'jpeg', quality: 85 });
      if (detecting) faces.push(await detectFaces(detecting, 'data:image/jpeg;base64,' + jpg.toString('base64')));
    }
    return errors.length ? { errors } : { frames: job.frames, ...(detecting && { faces }) };
  }, job.animation?.artifact.limits.validationMs);
}

export function chromiumRenderer(executablePath: string | undefined): Renderer {
  return (jobs) =>
    withBrowser(executablePath, async (browser) => {
      for (const job of jobs) {
        mkdirSync(dirname(job.path), { recursive: true });
        const page = await browser.newPage({
          viewport: { width: job.width, height: job.height },
          deviceScaleFactor: 1,
        });
        await load(page, job.html);
        await page.screenshot({ path: job.path, type: 'jpeg', quality: 92 });
        await page.close();
      }
    });
}
