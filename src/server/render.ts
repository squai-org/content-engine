import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, chromium, type Page } from 'playwright-core';
import { NOT_COMPOSITION } from './composicion.ts';
import type { Size, SlidesRenderer } from './laminas.ts';
import type { VideoInfo } from './video-output.ts';
import { type Face, type FrameInstant, type Slide, slidePosition, type VideoFacts, type VideoZone } from './domain.ts';

export type RenderJob = { html: string; width: number; height: number; path: string };
export type Renderer = (jobs: RenderJob[]) => Promise<void>;
/** Baja la foto de una lámina y la devuelve como data URI, lista para incrustar en el HTML. */
export type Photos = (url: string) => Promise<string>;

export type { Face, FrameInstant };
/** El frame de un instante, a 1080×1920 y marcado (cuadrícula, zona segura, franja de subtítulos), con sus caras. */
export type MarkedFrame = FrameInstant & { path: string; faces: Face[] };
/** El pasa-altos (Hz), el volumen integrado (LUFS) y el pico (dBFS) de la voz: los de la mezcla del perfil. */
export type VoiceLevels = { highpass: number; lufs: number; peakDb: number };
export type MediaTools = {
  /** Si una imagen se puede abrir en el navegador que la va a dibujar. */
  opensImage: (path: string) => Promise<boolean>;
  /** Las medidas de una imagen como se ve, con su orientación; null si no se puede abrir. */
  imageSize: (path: string) => Promise<{ width: number; height: number } | null>;
  /** Guarda en `target` la misma imagen como JPG, con sus medidas y sobre blanco si era transparente. */
  toJpeg: (source: string, target: string) => Promise<void>;
  /** Cuánto dura un video, en segundos. */
  /** Las medidas de un video terminado, como llegó. Falla si no se puede abrir. */
  videoFacts: (path: string) => Promise<VideoFacts & { seconds: number }>;
  /** Deja en `target` un tramo del video, o todo, en H.264 y AAC: con su proporción, hasta 1920 px de ancho y sin pasar de `maxBytes`. */
  adaptVideo: (source: string, target: string, cut: { from: number; seconds: number; maxBytes: number }, signal?: AbortSignal) => Promise<void>;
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
  /** Unos fotogramas repartidos por el video, como imágenes en `folder`: para mirarlo de un vistazo. */
  glance: (video: string, folder: string) => Promise<string[]>;
  seconds: (video: string, signal?: AbortSignal) => Promise<number>;
  /** Deja en `target` la imagen del segundo `at`, sin marcas. */
  still: (video: string, at: number, target: string, signal?: AbortSignal) => Promise<void>;
  /** Extrae y marca un frame del video por instante, en `folder`, en el mismo orden, con la zona segura y la franja de `zone`. */
  frames: (video: string, instants: FrameInstant[], folder: string, zone: VideoZone, signal?: AbortSignal) => Promise<MarkedFrame[]>;
};
const FONT_WAIT_MS = 8000;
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

export function gsapPath(): string {
  return createRequire(import.meta.url).resolve('gsap/dist/gsap.min.js');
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
  args: string[] = [],
): Promise<T> {
  const start = Date.now();
  const browser = await chromium.launch({
    executablePath,
    args,
    ...(budgetMs !== undefined && { timeout: Math.max(1, budgetMs), env: renderEnvironment(), args: ['--js-flags=--max-old-space-size=192', ...args] }),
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

/** Si el navegador abre esa imagen entera: la firma de sus primeros bytes no dice que el resto esté bien. */
export const decodesImage = (page: Page, data: string, mime: string): Promise<boolean> =>
  page.evaluate(async ({ data, mime }) => {
    try {
      const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
      (await createImageBitmap(new Blob([bytes], { type: mime }))).close();
      return true;
    } catch {
      return false;
    }
  }, { data, mime });

/** Las medidas de la imagen como se ve, o null si no se puede abrir. */
export const measureImage = (page: Page, data: string, mime: string): Promise<{ width: number; height: number } | null> =>
  page.evaluate(async ({ data, mime }) => {
    try {
      const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
      const { width, height } = await createImageBitmap(new Blob([bytes], { type: mime }));
      return { width, height };
    } catch {
      return null;
    }
  }, { data, mime });

/** La misma imagen como JPG, en base64. Lo transparente queda blanco: un JPG no lo guarda. */
export const encodeJpeg = (page: Page, data: string, mime: string): Promise<string> =>
  page.evaluate(async ({ data, mime }) => {
    const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: mime }));
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(image, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1] ?? '';
  }, { data, mime });

/** Si el navegador carga esa fuente. */
export const loadsFont = (page: Page, data: string): Promise<boolean> =>
  page.evaluate(async (data) => {
    try {
      await new FontFace('Prueba', Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))).load();
      return true;
    } catch {
      return false;
    }
  }, data);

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

/** Deja páginas completas como quedan después de correr su código, que ya no va en ellas. */
export type PageSettler = (pages: string[], size: Size) => Promise<string[]>;

/** Las plantillas de antes ajustaban títulos y colores con un script: en la carpeta, donde no corre ninguno, van ya resueltos. */
export function pageSettler(executablePath: string | undefined): PageSettler {
  return (pages, { width, height }) =>
    withBrowser(executablePath, async (browser) => {
      const settled: string[] = [];
      for (const html of pages) {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
        await load(page, html);
        settled.push(await page.evaluate(() => {
          for (const script of document.querySelectorAll('script')) script.remove();
          return `<!doctype html>\n${document.documentElement.outerHTML}`;
        }));
        await page.close();
      }
      return settled;
    });
}

/** El origen ficticio desde donde se abren las láminas de una carpeta: detrás no hay ningún servidor. */
const SLIDES_ORIGIN = 'http://pieza.local';
const SLIDE_TIMEOUT_MS = 20_000;
/** Ningún nombre ni dirección resuelve: lo único que llega a la página es lo que se sirve de la carpeta. */
const NO_NETWORK = ['--host-resolver-rules=MAP * ~NOTFOUND'];
const SLIDE_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
};

/** Lo que se sirve a la página que pide `url`, o por qué no: solo archivos de la carpeta, sin seguir enlaces que salgan de ella. */
export function slideFileAt(dir: string, url: string): { path: string; type: string } | { problem: string } {
  const asked = new URL(url);
  if (asked.origin !== SLIDES_ORIGIN) return { problem: `pide ${asked.host || asked.protocol} y al dibujar no hay red` };
  let name: string;
  try {
    name = decodeURIComponent(asked.pathname).slice(1);
  } catch {
    return { problem: `pide ${asked.pathname}, que no es una ruta válida` };
  }
  const path = join(dir, name);
  const type = SLIDE_TYPES[extname(path).toLowerCase()];
  if (!existsSync(path) || !statSync(path).isFile()) return { problem: `pide ${name}, que no está en la carpeta` };
  if (NOT_COMPOSITION.some((kept) => name === kept || name.startsWith(`${kept}/`))) return { problem: `pide ${name}, que no se entrega: cópialo a otra parte de la carpeta` };
  if (!realpathSync(path).startsWith(realpathSync(dir) + sep) || !type) return { problem: `pide ${name}, que no se puede usar en una lámina` };
  return { path, type };
}

/**
 * Dibuja las láminas de una carpeta como páginas, no como una animación. Corren sin red ni scripts: las escribió un agente
 * y una imagen quieta no necesita ejecutar nada.
 */
export function slidesRenderer(executablePath: string | undefined): SlidesRenderer {
  return ({ dir, entries, outputs, width, height, signal }) =>
    withBrowser(executablePath, async (browser) => {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, javaScriptEnabled: false, offline: true, serviceWorkers: 'block' });
      const problems = new Set<string>();
      const texts: string[] = [];
      for (const [index, entry] of entries.entries()) {
        signal?.throwIfAborted();
        const page = await context.newPage();
        await page.route('**/*', (route) => {
          const url = route.request().url();
          if (url === `${SLIDES_ORIGIN}/favicon.ico`) return route.abort();
          const file = slideFileAt(dir, url);
          if ('path' in file) return route.fulfill({ body: readFileSync(file.path), contentType: file.type });
          problems.add(`${entry} ${file.problem}.`);
          return route.abort();
        });
        try {
          await page.goto(`${SLIDES_ORIGIN}/${entry}`, { waitUntil: 'load', timeout: SLIDE_TIMEOUT_MS });
          mkdirSync(dirname(outputs[index]), { recursive: true });
          await page.screenshot({ path: outputs[index], type: 'jpeg', quality: 92, timeout: SLIDE_TIMEOUT_MS });
          texts.push(await page.evaluate(() => [document.body?.innerText ?? '', ...[...document.querySelectorAll('svg text')].map((node) => node.textContent ?? '')].join(' ')));
        } catch (error) {
          signal?.throwIfAborted();
          texts.push('');
          problems.add(`${entry} no se pudo dibujar: ${(error instanceof Error ? error.message : String(error)).split('\n')[0]}`);
        } finally {
          await page.close();
        }
      }
      return { problems: [...problems], texts };
    }, undefined, NO_NETWORK);
}
