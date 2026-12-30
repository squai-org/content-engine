import { readFileSync } from 'node:fs';
import type { Slide } from './domain.ts';
import { type Files, readBackdrop } from './media.ts';
import {
  buildSlideHtml,
  gsapPath,
  type Photos,
  type Renderer,
  withoutNetwork,
} from './render.ts';
import { type AssetReader, templateMeta, type TemplateInfo } from './workspace.ts';

/**
 * Template rendering: turns a static template plus content into láminas. Los videos no pasan por aquí: se componen en
 * carpeta (composicion.ts).
 */

export type Template = TemplateInfo & { html: string };

/**
 * Lo que se renderiza: las láminas de una plantilla estática. `backdrop`: el asset de la foto de fondo que subió la
 * persona; sustituye a la foto de cada lámina.
 */
export type Content = { service: string; slides: Slide[]; backdrop?: string };

export type Engines = {
  renderer: Renderer;
  photos: Photos;
  /** El workspace del perfil dueño: sus tokens y sus recursos en línea. */
  workspace: TemplateFiles;
};

type TemplateFiles = { tokens(): string; resources: { embed(html: string): string } };
export type RenderOptions = { signal?: AbortSignal; onStep?: (name: string, detail: string) => void };
/** Los assets de la versión que deja un render. */
export type Rendered = { assets: string[] };

const isVideo = (template: Omit<TemplateInfo, 'name'>) => template.engine === 'hyperframes';

/** El HTML de cada lámina. `images`: su foto ya resuelta (data URI al renderizar, la URL tal cual en la vista previa). */
function pagesOf(workspace: TemplateFiles, template: Template, content: Content, images: string[] = []): string[] {
  if (isVideo(template)) throw new Error(`La plantilla de video ${template.name} es del motor anterior: los videos se componen con las skills del perfil.`);
  const tokens = workspace.tokens();
  const html = workspace.resources.embed(template.html);
  const total = content.slides.length;
  return content.slides.map((slide, index) =>
    buildSlideHtml(html, tokens, slide, index, total, { service: content.service, image: images[index] ?? '' }),
  );
}

/**
 * Las fotos de una plantilla con foto, en data URI: la que subió la persona, igual en todas las láminas,
 * o la de cada lámina descargada. El render de láminas sigue sin red.
 */
function embeddedPhotos(engines: Engines, template: Template, { backdrop, slides }: Content, files: Files): Promise<string[]> {
  if (!template.photo) return Promise.resolve([]);
  if (backdrop) {
    const uploaded = readBackdrop(files.path(backdrop));
    return Promise.resolve(slides.map(() => uploaded));
  }
  return Promise.all(slides.map((slide) => (slide.photo ? engines.photos(slide.photo) : '')));
}

/** Las láminas de una versión hecha con plantilla, como páginas completas: de ellas parte su siguiente corrección. */
export const templatePages = async (engines: Engines, template: Template, content: Content, files: Files): Promise<string[]> =>
  pagesOf(engines.workspace, template, content, await embeddedPhotos(engines, template, content, files));

/** Pinta `content` con la plantilla en `files`; devuelve los assets escritos. */
export async function render(
  engines: Engines,
  template: Template,
  content: Content,
  files: Files,
  { signal, onStep }: RenderOptions = {},
): Promise<Rendered> {
  signal?.throwIfAborted();
  const pages = await templatePages(engines, template, content, files);
  onStep?.('Renderizando láminas', `${pages.length} · ${template.name}`);
  const assets = files.images(pages.length);
  await engines.renderer(
    pages.map((html, index) => ({ html, width: template.width, height: template.height, path: files.path(assets[index]) })),
  );
  signal?.throwIfAborted();
  return { assets };
}

const PLAYER = `
(() => {
  const timeline = (window.__timelines || {}).main;
  if (!timeline) return;
  const report = () => parent.postMessage({ player: { time: timeline.time(), playing: !timeline.paused() } }, "*");
  timeline.eventCallback("onUpdate", report);
  timeline.eventCallback("onComplete", () => { timeline.pause(); timeline.seek(0); report(); });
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

/** Los segundos que muestra la vista previa de un componente: sus entradas caben de sobra. */
const COMPONENT_PREVIEW_SECONDS = 4;

/**
 * La vista previa aislada de un componente de Biblioteca: su subcomposición sola sobre el lienzo de 1080×1920, con
 * los tokens del perfil, GSAP y los recursos de `recursos/` en línea, sin red. Su timeline corre con el reproductor.
 */
export function previewComponent(code: string, workspace: { tokens(): string; videoAsset: AssetReader; resources: { embed(html: string): string } }) {
  const inner = workspace.resources.embed(/<template>([\s\S]*)<\/template>/i.exec(code)?.[1] ?? code);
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
<script>${start}</script><script>${PLAYER}</script></body></html>`, true);
  return { html, duration: COMPONENT_PREVIEW_SECONDS };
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

export const SAMPLE_PHOTO = 'https://images.pexels.com/photos/3184465/pexels-photo-3184465.jpeg?auto=compress&cs=tinysrgb&w=1600';
const SAMPLE_PHOTO_SLIDE: Slide = {
  kicker: '',
  title: 'El problema no es el equipo, es el [[proceso]]',
  body: 'Ordenarlo primero hace que todo lo demás fluya.',
  note: '(una nota a mano)',
  photo: SAMPLE_PHOTO,
  align: 'right',
  position: 'center',
};

function fromHtml(html: string): Template | null {
  const meta = templateMeta(html);
  return meta ? { name: '', ...meta, html } : null;
}

export type Preview = Omit<TemplateInfo, 'name'> & { slides: string[] };

/** El HTML de la plantilla con contenido de muestra, una página por lámina. Una de video del motor anterior no tiene láminas. */
export function preview(workspace: TemplateFiles, html: string, service: string): Preview | null {
  const template = fromHtml(html);
  if (!template) return null;
  const { name: _name, html: _html, ...meta } = template;
  if (isVideo(template)) return { ...meta, slides: [] };
  const multiple = meta.formats.includes('carrusel') || meta.formats.includes('reel');
  const slides = template.photo ? [SAMPLE_PHOTO_SLIDE] : multiple ? SAMPLE_SLIDES : SAMPLE_SLIDES.slice(0, 1);
  return { ...meta, slides: pagesOf(workspace, template, { service, slides }, slides.map((slide) => slide.photo ?? '')) };
}

