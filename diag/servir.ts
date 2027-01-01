/** Diagnóstico temporal: la app con datos de mentira, y cuánto procesador gasta Safari en cada fase. No se fusiona. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createApp } from '../src/server/app.ts';
import { setup, slide } from '../tests/support.ts';

const WEB = process.env.WEB as string;
const { ctx } = setup(async () => { throw new Error('sin Claude'); }, { PUBLIC_URL: 'http://127.0.0.1:8799' }, { still: async (_v, _a, target) => copyFileSync('diag/mini.jpg', target) });
const media = join(ctx.config.dataDir, 'media');
mkdirSync(media, { recursive: true });
ctx.store.createProfile({ id: 'laura', name: 'Laura', type: 'persona' });
for (let n = 0; n < 50; n++) {
  const { id } = ctx.store.createItem({ title: `Le preguntaste a la IA cuánto te cuesta un crédito y te respondió ${n}`, format: n % 3 ? 'post' : 'motion', profile_id: 'squai', scheduled_at: new Date(Date.now() + (n - 25) * 43_200_000).toISOString() });
  const asset = `${id}${n % 3 ? '.jpg' : '.mp4'}`;
  copyFileSync('diag/foto.jpg', join(media, asset));
  ctx.store.updateItem(id, { assets: [asset], iteration: 1, spec: { template: '', script: 'Texto '.repeat(300), slides: [slide] } } as never);
  ctx.store.setStatus(id, n < 20 ? 'publicada' : n < 32 ? 'revision' : 'aprobada', null);
}
const inner = createApp({ ...ctx, config: { ...ctx.config, webDir: WEB } });
const cookie = (await inner.request('/api/login', { method: 'POST', body: JSON.stringify({ password: 'clave' }) })).headers.get('set-cookie')!.split(';')[0];
for (let n = 0; n < 8; n++) {
  await inner.request('/api/profiles/squai/conversations/principal/messages', { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ key: crypto.randomUUID(), text: `Pregunta ${n}` }) });
  const [last] = ctx.store.conversations.get('squai', 'principal')?.messages.slice(-1) ?? [];
  if (last) ctx.store.conversations.answer(last, '**Qué cambia:** '.concat('La foto sigue, ahora a sangre completa, con un degradado oscuro desde abajo. '.repeat(6), '\n\n- uno\n- dos\n- tres\n\n').repeat(3), [], null);
}
writeFileSync(join(WEB, 'index.html'), readFileSync(join(WEB, 'index.html'), 'utf8').replace('<head>', `<head><script>${readFileSync('diag/pagina.js', 'utf8')}</script>`));

/** Segundos de procesador por proceso: lo que dibuja va en otros, no en la página. */
const spent = () => {
  const by: Record<string, number> = {};
  for (const line of execFileSync('ps', ['-axo', 'time=,comm='], { maxBuffer: 1e8 }).toString().split('\n')) {
    const found = /^\s*([\d:.]+)\s+(.*)$/.exec(line);
    const name = found && /(WebKit\.WebContent|WebKit\.GPU|backboardd|SimRenderServer|SimMetalHost|MobileSafari|WindowServer)/.exec(found[2])?.[1];
    if (name) by[name] = (by[name] ?? 0) + found![1].split(':').reduce((total, part) => total * 60 + Number(part), 0);
  }
  return by;
};
const outer = new Hono();
let from: Record<string, number> = {};
outer.post('/diag', async (c) => {
  const { variant, name, phase, ...rest } = await c.req.json();
  if (phase === 'ini') from = spent();
  const cpu = phase === 'fin' ? Object.entries(spent()).map(([key, value]) => `${key.replace('WebKit.', '')}=${Math.round((value - (from[key] ?? 0)) * 1000)}`).filter((text) => !text.endsWith('=0')).join(' ') : '';
  if (phase !== 'ini' || rest.alto) console.log(`MED ${variant} | ${name} | ${JSON.stringify(rest)} | ${cpu}`);
  if (phase === 'final') writeFileSync(`/tmp/fin-${variant}`, '');
  return c.json({ ok: true });
});
/** Red de un teléfono: 100 ms por petición y 3 Mbps para lo compilado, comprimido. */
const { gzipSync } = await import('node:zlib');
outer.all('*', async (c) => {
  const { pathname } = new URL(c.req.url);
  await new Promise((done) => setTimeout(done, 100));
  const response = await inner.fetch(c.req.raw);
  if (pathname.startsWith('/assets/')) {
    const body = Buffer.from(await response.clone().arrayBuffer());
    await new Promise((done) => setTimeout(done, (gzipSync(body).length * 8) / 3000));
  }
  return response;
});
serve({ fetch: outer.fetch, hostname: '127.0.0.1', port: 8799 });
console.log('MED listo');
