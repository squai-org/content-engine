import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright-core';
import type { Beat, Edit, Slide } from './domain.ts';

export type RenderJob = { html: string; width: number; height: number; path: string };
export type Renderer = (jobs: RenderJob[]) => Promise<void>;
/** Baja la foto de una lámina y la devuelve como data URI, lista para incrustar en el HTML. */
export type Photos = (url: string) => Promise<string>;

/** Un beat del guion en el video, con el segundo en que empieza: el corte que respeta la composición. */
export type TimedBeat = Beat & { start: number };
/**
 * Los datos del video. Un reel animado lleva sus beats cronometrados y la palabra de CTA, que el
 * marco pone en la escena de cierre; un reel grabado, su video y su plan de edición, sin beats.
 */
export type CompositionData = {
  service: string;
  duration: number;
  beats: TimedBeat[];
  cta_word?: string;
  footage?: { src: string; start: number };
  edit?: Edit;
};
/**
 * `template` es la plantilla de video: el marco en un reel animado. `composition`, lo que el animador
 * escribió para ese reel, que el marco recibe en su lugar.
 */
export type CompositionJob = {
  template: string;
  data: CompositionData;
  composition?: string;
  width: number;
  height: number;
  path: string;
  footage?: string;
  signal?: AbortSignal;
};
export type MediaTools = {
  normalize: (source: string, target: string, signal?: AbortSignal) => Promise<number>;
  transcribe: (path: string, signal?: AbortSignal) => Promise<{ text: string; start: number; end: number }[]>;
};
export type Composer = (job: CompositionJob) => Promise<void>;

export const VIDEO_FPS = 30;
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

function position(index: number, total: number): string {
  if (total === 1) return 'single';
  if (index === 0) return 'first';
  return index === total - 1 ? 'last' : 'middle';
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
    position: position(index, total),
    service: '',
    seconds: '4',
    lang: 'es',
    align: slide.align ?? 'center',
    image_position: slide.position ?? 'center',
    image: '',
  };
  for (const [key, value] of Object.entries(context)) values[key] = escapeHtml(value);
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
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
].join('; ');

export function withoutNetwork(html: string): string {
  return html.replace(/<head[^>]*>/i, (head) => `${head}<meta http-equiv="Content-Security-Policy" content="${NETWORK_POLICY}">`);
}

/** La plantilla de video con sus datos; en el marco, también con la composición en su lugar. */
export function buildCompositionHtml(template: string, tokens: string, data: CompositionData, composition = ''): string {
  const values: Record<string, string> = {
    tokens,
    composition,
    data: JSON.stringify(data).replace(/</g, '\\u003c'),
    duration: String(data.duration),
    footage: data.footage?.src ?? '',
    media_start: String(data.footage?.start ?? 0),
  };
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

async function load(page: Page, html: string): Promise<void> {
  await page.setContent(html, { waitUntil: 'networkidle' });
  await page.evaluate(
    (limit) =>
      Promise.race([
        document.fonts.ready.then(() => undefined),
        new Promise<void>((done) => setTimeout(done, limit)),
      ]),
    FONT_WAIT_MS,
  );
}

async function withBrowser<T>(
  executablePath: string | undefined,
  work: (browser: Browser) => Promise<T>,
): Promise<T> {
  const browser = await chromium.launch({ executablePath });
  try {
    return await work(browser);
  } finally {
    await browser.close();
  }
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
