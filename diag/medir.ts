/** Diagnóstico temporal: cuánto tarda cada menú en el teléfono. No se fusiona. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, copyFileSync } from 'node:fs';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { chromium, webkit, type Page } from 'playwright-core';
import { createApp } from '../src/server/app.ts';
import { videoStill } from '../src/server/video-frames.ts';
import { setup, slide } from '../tests/support.ts';

const engine = process.env.MOTOR === 'webkit' ? webkit : chromium;
const VARIANTS: Record<string, string> = {
  base: '',
  'sin-fondo-borroso': '.sq-fondo > i { filter: none !important; }',
  'sin-vidrio': '*, *::backdrop { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }',
  'sin-mascara': '* { mask-image: none !important; -webkit-mask-image: none !important; }',
  'sin-velo': '*::backdrop { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }',
  'fondo-liso': '.sq-fondo { display: none !important; }',
  'sin-nada': '.sq-fondo > i { filter: none !important; } *, *::backdrop { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; mask-image: none !important; -webkit-mask-image: none !important; }',
};

async function scene(videos: boolean) {
  const { ctx } = setup(async () => { throw new Error('sin Claude'); }, { PUBLIC_URL: 'http://127.0.0.1' }, { still: (video, at, target, signal, width) => videoStill('ffmpeg', video, at, target, signal, width) });
  const media = join(ctx.config.dataDir, 'media');
  mkdirSync(media, { recursive: true });
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  ctx.store.createProfile({ id: 'laura', name: 'Laura', type: 'persona' });
  ctx.store.createProfile({ id: 'seb', name: 'Seb', type: 'persona' });
  for (let n = 0; n < 40; n++) {
    const video = videos && n % 3 === 0;
    const { id } = ctx.store.createItem({ title: `Le preguntaste a la IA cuánto te cuesta un crédito y te respondió ${n}`, format: video ? 'motion' : 'post', profile_id: 'squai', scheduled_at: day(n - 20) });
    const asset = `${id}${video ? '.mp4' : '.jpg'}`;
    copyFileSync(video ? '/tmp/m/v.mp4' : '/tmp/m/i.jpg', join(media, asset));
    ctx.store.updateItem(id, { assets: [asset], iteration: 1, spec: { template: '', script: 'Texto '.repeat(300), slides: [slide] } } as never);
    ctx.store.setStatus(id, n < 20 ? 'publicada' : n < 28 ? 'revision' : 'aprobada', null);
  }
  const app = createApp({ ...ctx, config: { ...ctx.config, webDir: process.env.WEB as string } });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  return { ctx, server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const WATCH = `
  window.__t0 = 0; window.__w = null; window.__gaps = [];
  const mark = () => { window.__t0 = performance.now(); if (window.__w) window.__w.t0 = window.__t0; };
  addEventListener('touchstart', mark, { capture: true, passive: true });
  let prev = performance.now();
  const loop = () => {
    const now = performance.now();
    const w = window.__w;
    if (w && w.t0) {
      if (now > w.t0) w.worst = Math.max(w.worst, now - Math.max(prev, w.t0));
      w.frames++;
      if (w.open !== null && w.painted === null) w.painted = now - w.t0;
      if (w.open === null && w.test()) w.open = now - w.t0;
      if (w.full === null && w.open !== null) {
        const pics = [...document.querySelectorAll('.sq-cuadro > img, .sq-cuadro > video')].filter((p) => { const r = p.getBoundingClientRect(); return r.width && r.top < innerHeight && r.bottom > 0; });
        if (pics.every((p) => (p.tagName === 'IMG' ? p.complete && p.naturalWidth : p.readyState >= 2))) w.full = now - w.t0;
      }
    }
    prev = now;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
`;

type Seen = { open: number | null; painted: number | null; full: number | null; worst: number; fps: number };
async function tap(page: Page, target: string, test: string, hold = 900): Promise<Seen> {
  await page.evaluate(`window.__w = { t0: 0, open: null, painted: null, full: null, worst: 0, frames: 0, test: () => ${test} }`);
  await page.locator(target).first().tap();
  await page.waitForFunction('window.__w.painted !== null', null, { timeout: 8_000, polling: 50 }).catch(() => {});
  await page.waitForTimeout(hold);
  return page.evaluate(`(() => { const w = window.__w; window.__w = null; return { open: w.open, painted: w.painted, full: w.full, worst: w.worst, fps: w.frames / ((performance.now() - w.t0) / 1000) }; })()`) as Promise<Seen>;
}

const has = (selector: string) => `!!document.querySelector(${JSON.stringify(selector)})?.checkVisibility()`;
const not = (selector: string) => `!document.querySelector(${JSON.stringify(selector)})`;
const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

async function run(name: string, css: string, videos: boolean) {
  const { ctx, server, url } = await scene(videos);
  const browser = await engine.launch();
  const session = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true, colorScheme: 'light' });
  await session.addInitScript(WATCH);
  const page = await session.newPage();
  const apis: Record<string, number[]> = {};
  page.on('requestfinished', (request) => {
    const path = new URL(request.url()).pathname;
    const kind = path.startsWith('/media') ? path.slice(-4) : path.replace(/^\/api/, '').replace(/[0-9a-f-]{20,}/, ':id');
    (apis[kind] ??= []).push(Math.round(request.timing().responseEnd));
  });
  await page.goto(url);
  await page.getByPlaceholder('Contraseña').fill('clave');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByRole('navigation').waitFor();
  const base = '/api/profiles/squai/conversations/principal';
  for (let n = 0; n < 4; n++) {
    await page.request.post(`${url}${base}/messages`, { data: { key: crypto.randomUUID(), text: `Pregunta ${n}` } });
    const [last] = ctx.store.conversations.get('squai', 'principal')?.messages.slice(-1) ?? [];
    if (last) ctx.store.conversations.answer(last, '**Qué cambia:** '.concat('La foto sigue, ahora a sangre completa, con un degradado oscuro desde abajo. '.repeat(6), '\n\n- uno\n- dos\n- tres\n\n').repeat(3), [], null);
  }
  await page.goto(`${url}/?vista=principal&perfil=squai`);
  await page.getByRole('textbox', { name: 'Mensaje' }).waitFor();
  if (css) await page.addStyleTag({ content: css });
  if (engine === chromium) {
    const cdp = await session.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  await page.waitForTimeout(1500);
  const tab = (n: number) => `.sq-pestana >> nth=${n}`;
  const list = '.sq-panel[aria-label="Producción"]';
  const seen: Record<string, Seen[]> = {};
  const note = async (what: string, target: string, test: string) => {
    try {
      (seen[what] ??= []).push(await tap(page, target, test));
    } catch (error) {
      console.log(`  ! ${what}: ${(error as Error).message.split('\n')[0]}`);
    }
  };
  for (let round = 0; round < 3; round++) {
    await note('Producción', tab(1), has(list));
    await note('abrir pieza', `${list} .sq-fila`, has('dialog.sq-central'));
    await note('más acciones', 'dialog.sq-central .sq-menu-acciones button', has('.sq-acciones:popover-open'));
    await page.keyboard.press('Escape');
    await note('productor de la pieza', 'dialog.sq-central button:has-text("Pedir un cambio")', has('.sq-panel'));
    await note('volver', '.sq-panel button[aria-label="Volver"]', not('.sq-panel'));
    await note('cerrar pieza', 'button[aria-label="Cerrar la pieza"]', not('dialog.sq-central'));
    await page.locator(tab(0)).tap();
    await page.waitForTimeout(500);
    await note('cajón', 'button[aria-label="Mostrar el menú"]', has('dialog.sq-cajon[open]'));
    await note('ajustes', 'dialog.sq-cajon button[aria-label="Ajustes"]', `document.querySelectorAll('dialog[open]:not(.sq-cajon):not(.sq-central)').length > 0`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await note('cajón 2', 'button[aria-label="Mostrar el menú"]', has('dialog.sq-cajon[open]'));
    await note('analítica', 'dialog.sq-cajon button[aria-label="Analítica"]', `document.querySelectorAll('dialog[open]:not(.sq-cajon):not(.sq-central)').length > 0`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await note('perfil', '.sq-cabecera .sq-selector', has('.sq-selector-menu:popover-open'));
    await page.keyboard.press('Escape');
    await note('calendario', tab(2), has('.sq-dia'));
    await note('Producción desde calendario', tab(1), has(list));
    await note('biblioteca', tab(3), has('.sq-biblioteca'));
    await note('Estudio', tab(0), has('.sq-chat'));
  }
  // Varios toques seguidos.
  const quick = await (async () => {
    const places = await page.locator('.sq-pestana').evaluateAll((nodes) => nodes.map((node) => { const r = node.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
    const start = Date.now();
    for (const n of [1, 2, 1, 0, 2, 1]) await page.touchscreen.tap(places[n][0], places[n][1]);
    const sent = Date.now() - start;
    await page.waitForFunction(has(list), null, { polling: 20 }).catch(() => {});
    return `${sent} ms en 6 toques, quedó en ${Date.now() - start} ms`;
  })();
  const glass = await page.evaluate(() => [...document.querySelectorAll('*')].filter((n) => getComputedStyle(n).getPropertyValue('backdrop-filter') !== 'none' && n.checkVisibility()).length);
  console.log(`\n## ${engine.name()} ${name}${videos ? '' : ' (sin videos)'} vidrios=${glass} rápidos: ${quick}`);
  for (const [what, list] of Object.entries(seen)) {
    const of = (key: keyof Seen) => list.map((one) => (one[key] === null ? '--' : Math.round(one[key] as number))).join('/');
    console.log(`${what.padEnd(28)} abre ${of('open').padEnd(16)} pinta ${of('painted').padEnd(16)} fotos ${of('full').padEnd(18)} peor ${of('worst').padEnd(16)} fps ${of('fps')}`);
  }
  console.log(Object.entries(apis).filter(([, times]) => times.length > 2).map(([path, times]) => `${path} n=${times.length} med=${median(times)} max=${Math.max(...times)}`).join('\n'));
  await browser.close();
  server.close();
}

mkdirSync('/tmp/m', { recursive: true });
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1080x1350:r=30:d=15', '-vf', 'noise=alls=12:allf=t', '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '8M', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '/tmp/m/v.mp4']);
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1080x1350:d=1', '-vf', 'noise=alls=20', '-frames:v', '1', '-q:v', '3', '/tmp/m/i.jpg']);
console.log(execFileSync('ls', ['-la', '/tmp/m']).toString());

// Solo capturas: el fondo de antes y el de ahora, con datos de mentira.
const BEFORE = '.sq-fondo { inset: 0; width: auto !important; height: auto !important; transform: none !important; overflow: hidden; } .sq-fondo > i { filter: blur(120px) !important; }';
mkdirSync('capturas', { recursive: true });
for (const motor of [webkit, chromium]) {
  const { server, url } = await scene(true);
  const browser = await motor.launch();
  for (const [width, height] of [[390, 844], [900, 800], [1440, 900]]) for (const colorScheme of ['light', 'dark'] as const) {
    const session = await browser.newContext({ viewport: { width, height }, colorScheme, hasTouch: width === 390, isMobile: width === 390 });
    const page = await session.newPage();
    await page.goto(url);
    await page.getByPlaceholder('Contraseña').fill('clave');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await page.getByRole('navigation').waitFor();
    await page.goto(`${url}/?vista=principal&perfil=squai&trabajo=lista`);
    await page.waitForTimeout(3000);
    const name = `capturas/${motor.name()}-${width}-${colorScheme}`;
    await page.screenshot({ path: `${name}-ahora.png` });
    await page.addStyleTag({ content: BEFORE });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${name}-antes.png` });
    console.log(name, await page.evaluate('document.documentElement.scrollWidth - innerWidth'));
    await session.close();
  }
  await browser.close();
  server.close();
}
process.exit(0);
