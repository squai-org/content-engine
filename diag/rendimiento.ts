/** Diagnóstico temporal: qué cuesta la app quieta, al cargar y al recargar. No se fusiona. */
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { chromium } from 'playwright-core';
import { createApp } from '../src/server/app.ts';
import { setup, slide } from '../tests/support.ts';
import { PNG } from '../tests/chat-support.ts';

const WEB = process.env.WEB as string;
// Qué hay dentro del paquete.
for (const file of readdirSync(join(WEB, 'assets'))) {
  if (!file.endsWith('.js.map')) continue;
  const { sources, sourcesContent } = JSON.parse(readFileSync(join(WEB, 'assets', file), 'utf8'));
  const by: Record<string, number> = {};
  sources.forEach((source: string, n: number) => {
    const name = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(source)?.[1] ?? source.split('/').slice(-2).join('/');
    by[name] = (by[name] ?? 0) + (sourcesContent[n]?.length ?? 0);
  });
  console.log(file, Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 14));
}

const { ctx } = setup(async () => { throw new Error('sin Claude'); }, { PUBLIC_URL: 'http://127.0.0.1' }, { still: async (_v, _a, target) => writeFileSync(target, PNG) });
const media = join(ctx.config.dataDir, 'media');
mkdirSync(media, { recursive: true });
for (let n = 0; n < 120; n++) {
  const { id } = ctx.store.createItem({ title: `Le preguntaste a la IA cuánto te cuesta un crédito y te respondió ${n}`, format: n % 3 ? 'post' : 'motion', profile_id: 'squai', scheduled_at: new Date(Date.now() + (n - 60) * 43_200_000).toISOString() });
  const asset = `${id}${n % 3 ? '.jpg' : '.mp4'}`;
  writeFileSync(join(media, asset), PNG);
  ctx.store.updateItem(id, { assets: [asset], iteration: 1, spec: { template: '', script: 'Texto '.repeat(300), slides: [slide] } } as never);
  ctx.store.setStatus(id, n < 60 ? 'publicada' : n < 90 ? 'revision' : 'aprobada', null);
}
const app = createApp({ ...ctx, config: { ...ctx.config, webDir: WEB } });
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
await once(server, 'listening');
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser = await chromium.launch();
const session = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
await session.addInitScript(`
  window.__cls = 0; window.__long = []; window.__inp = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.__cls += e.value; })).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => e.interactionId && window.__inp.push([e.name, Math.round(e.duration)]))).observe({ type: 'event', durationThreshold: 16, buffered: true });
`);
const page = await session.newPage();
await page.goto(url);
await page.getByPlaceholder('Contraseña').fill('clave');
await page.getByRole('button', { name: 'Entrar' }).click();
await page.getByRole('navigation').waitFor();
const cdp = await session.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
await cdp.send('Performance.enable');
const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));

const views: Record<string, string> = {
  estudio: '?vista=principal&perfil=squai', produccion: '?vista=principal&perfil=squai&trabajo=lista', calendario: '?vista=calendario', biblioteca: '?vista=biblioteca&perfil=squai',
};
for (const [name, query] of Object.entries(views)) {
  const bytes: [string, number][] = [];
  const listen = (response: import('playwright-core').Response) => void response.request().sizes().then(({ responseBodySize }) => bytes.push([new URL(response.url()).pathname, responseBodySize])).catch(() => {});
  await page.coverage.startJSCoverage();
  page.on('response', listen);
  await page.goto(`${url}/${query}`);
  await page.waitForTimeout(4000);
  page.off('response', listen);
  const used = (await page.coverage.stopJSCoverage()).filter((one) => one.url.includes('/assets/')).map(({ source, functions }) => {
    const map = new Uint8Array(source?.length ?? 0).fill(1);
    for (const fn of functions) for (const r of fn.ranges) map.fill(r.count ? 1 : 0, r.startOffset, r.endOffset);
    return `${Math.round(map.reduce((a, b) => a + b, 0) / 1024)} de ${Math.round(map.length / 1024)} KB`;
  });
  const load = await page.evaluate('({ cls: window.__cls, long: window.__long.splice(0), dom: document.querySelectorAll("*").length, glass: [...document.querySelectorAll("*")].filter((n) => getComputedStyle(n).backdropFilter !== "none" && n.checkVisibility()).map((n) => n.className || n.tagName) })') as { glass: string[] };
  const before = await metrics();
  await page.waitForTimeout(24_000);
  const after = await metrics();
  const spent = (key: string) => Math.round((after[key] - before[key]) * 1000);
  const api = bytes.filter(([path]) => path.startsWith('/api')).sort((a, b) => b[1] - a[1]).slice(0, 4);
  console.log(`\n## ${name}`, JSON.stringify({ ...load, glass: load.glass.length, clases: [...new Set(load.glass)].slice(0, 12) }), `js usado ${used}`);
  console.log(`  quieta 24 s (CPU /4): tareas ${spent('TaskDuration')} ms, js ${spent('ScriptDuration')}, estilos ${spent('RecalcStyleDuration')}, maquetación ${spent('LayoutDuration')}; largas ${JSON.stringify(await page.evaluate('window.__long.splice(0)'))}`);
  console.log('  red', JSON.stringify(bytes.filter(([path]) => !path.startsWith('/api')).slice(0, 6)), JSON.stringify(api), `peticiones ${bytes.length}`);
}
// Toques, con la lista cargada.
await page.goto(`${url}/?vista=principal&perfil=squai`);
await page.waitForTimeout(2000);
for (let round = 0; round < 3; round++) {
  for (const tab of [1, 2, 3, 0]) { await page.locator('.sq-pestana').nth(tab).tap(); await page.waitForTimeout(700); }
  await page.locator('button[aria-label="Mostrar el menú"]').tap();
  await page.waitForTimeout(700);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
}
console.log('\ntoques', JSON.stringify(await page.evaluate('window.__inp')), 'largas', JSON.stringify(await page.evaluate('window.__long')), 'cls', await page.evaluate('window.__cls'));
await browser.close();
process.exit(0);
