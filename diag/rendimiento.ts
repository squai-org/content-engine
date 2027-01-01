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

// Toques, con la lista cargada.
await page.goto(`${url}/?vista=principal&perfil=squai`);
await page.waitForTimeout(2000);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
for (const [name, tab] of [['Producción', 1], ['Calendario', 2], ['Biblioteca', 3], ['Estudio', 0]] as const) {
  const times: number[] = [];
  let top: string[] = [];
  for (let round = 0; round < 4; round++) {
    if (name === 'Calendario') { await page.locator('.sq-pestana').nth(3).tap(); await page.waitForTimeout(400); }
    await page.evaluate('window.__inp.splice(0)');
    if (round === 3) await cdp.send('Profiler.start');
    await page.locator('.sq-pestana').nth(tab).tap();
    await page.waitForTimeout(700);
    if (round === 3) {
      const { profile } = await cdp.send('Profiler.stop');
      const self: Record<string, number> = {};
      const by = new Map(profile.nodes.map((node) => [node.id, node]));
      profile.samples!.forEach((id, n) => { const { callFrame } = by.get(id)!; const key = `${callFrame.functionName || '(anónima)'}:${callFrame.lineNumber}:${callFrame.columnNumber}`; self[key] = (self[key] ?? 0) + profile.timeDeltas![n] / 1000; });
      top = Object.entries(self).filter(([key]) => !/idle|program/.test(key)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key]) => key);
      console.log(name, Object.entries(self).filter(([key]) => !/idle|program/.test(key)).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([key, ms]) => `${key} ${Math.round(ms)}ms`).join(' | '));
    }
    if (round === 3 && name === 'Calendario') {
      for (const file of readdirSync(join(WEB, 'assets')).filter((file) => file.endsWith('.js'))) {
        const lines = readFileSync(join(WEB, 'assets', file), 'utf8').split('\n');
        for (const key of top) { const [fn, line, column] = key.split(':'); if (Number(line) > 0 && Number(column) > 0) console.log('CODIGO', fn, lines[Number(line)]?.slice(Number(column) - 20, Number(column) + 500)); }
      }
    }
    times.push(Math.max(...(await page.evaluate('window.__inp') as [string, number][]).map(([, ms]) => ms)));
    if (tab) { await page.locator('.sq-pestana').nth(0).tap(); await page.waitForTimeout(300); }
    else { await page.locator('.sq-pestana').nth(3).tap(); await page.waitForTimeout(300); }
  }
  console.log('##', name, 'toque a pintado, ms:', times.join(' '));
}
console.log('\ntoques', JSON.stringify(await page.evaluate('window.__inp')), 'largas', JSON.stringify(await page.evaluate('window.__long')), 'cls', await page.evaluate('window.__cls'));
await browser.close();
process.exit(0);
