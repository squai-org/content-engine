/** Recorrido visible de cortar un video terminado para una red (#231): confirmar el corte, ver el resultado y programarlo. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { mediaTools } from '../src/server/engines.ts';
import { linkedinAccount, useTool } from './support.ts';
import { openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
const NOW = new Date('2027-03-29T13:00:00Z');
const skip = options.skip || (spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'falta FFmpeg');

test('Un video largo para story y LinkedIn: se corta con su tarjeta, se ve el resultado y se programa', { ...options, skip }, async (t) => {
  let turn: { name: string; args: (adjunto: string) => Record<string, unknown> };
  let piece = '';
  const { page, url, ctx } = await openApp(t, [], { viewport: { width: 1280, height: 860 } }, async (page, ctx, clock) => {
    clock.set(NOW);
    await page.clock.setFixedTime(NOW);
    const real = mediaTools(ctx.config);
    ctx.media.videoFacts = real.videoFacts;
    ctx.media.adaptVideo = real.adaptVideo;
    ctx.executor = async (input: ExecutorInput) => {
      const [, adjunto = ''] = /"id":"([\da-f-]{36})"/.exec(input.prompt.split('## Adjuntos del mensaje')[1] ?? '') ?? [];
      const result = await useTool(input, turn.name, turn.args(adjunto));
      piece ||= result.pieza;
      return { respuesta: result.error ?? result.falta?.join(' ') ?? 'Te dejo la tarjeta para cortarlo.', piezas: [] };
    };
    for (const network of ['instagram', 'linkedin'] as const) ctx.store.saveChannel('squai', network, { ...linkedinAccount(NOW), username: `squai-${network}` });
  });
  page.setDefaultTimeout(10_000);
  const shot = async (name: string) => {
    if (!captures) return;
    mkdirSync(captures, { recursive: true });
    await page.screenshot({ path: join(captures, `${name}.png`) });
  };
  const folder = mkdtempSync(join(tmpdir(), 'ce-corte-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const video = join(folder, 'taller.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=270x480:rate=24:duration=75', '-f', 'lavfi', '-i', 'sine=duration=75', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video]);

  const feed = page.getByRole('log', { name: 'Mensajes' });
  const send = async (message: string) => {
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(message);
    await step('se puede enviar', true, () => page.getByRole('button', { name: 'Enviar', exact: true }).isEnabled());
    await page.getByRole('textbox', { name: 'Mensaje' }).press('Enter');
    await feed.getByText(message).waitFor();
    await ctx.queue.work('chat');
    // Al llegar la respuesta, la tarjeta pasa de la pregunta a ella: antes de eso todavía se mueve.
    await page.getByRole('button', { name: 'Enviar', exact: true }).waitFor();
  };
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await page.locator('input[type="file"]').first().setInputFiles(video);
  await page.getByText('taller.mp4').first().waitFor();
  const none = { formato: '', copy: '', comentario_estado: 'ninguno', comentario: '', indicacion: '' };
  turn = { name: 'preparar_archivo', args: (adjunto) => ({
    pieza: '', adjunto, titulo: 'Taller', cuando: '2027-03-30 16:00', quitar: [],
    destinos: [{ ...none, canal: 'instagram', formato: 'story', copy_estado: 'ninguno' }, { ...none, canal: 'linkedin', copy_estado: 'dado', copy: 'Copy para LinkedIn' }],
  }) };
  await send('Programa este video como story y en LinkedIn');
  await step('dice el límite y lo que dura', true, () => feed.getByText(/stories de 3 s a 1 min y este video dura 1 min 15 s/).isVisible());

  turn = { name: 'proponer_version_de_video', args: () => ({ pieza: piece, canales: ['instagram'], version: 'tramo', desde: 5, hasta: 35 }) };
  await send('Usa del segundo 5 al 35');
  const cut = feed.getByRole('region', { name: /^Cortar el video de «Taller» de 0:05 a 0:35/ });
  await cut.waitFor();
  await cut.scrollIntoViewIfNeeded();
  await shot('231-03-cortar');
  await cut.getByRole('button', { name: 'Cortar', exact: true }).focus();
  await page.keyboard.press('Enter');
  await step('se está preparando', true, () => cut.getByText('Espera turno', { exact: true }).isVisible());
  await ctx.queue.work();

  await feed.getByRole('region', { name: 'Taller', exact: true }).getByRole('button', { name: 'Revisar' }).click();
  const card = page.getByRole('dialog', { name: 'Taller', exact: true });
  await card.waitFor();
  const instagram = card.getByRole('listitem').filter({ hasText: 'Squai en Instagram' });
  const lasts = (scope: typeof card) => scope.locator('video').first().evaluate((media: HTMLVideoElement) => Math.round(media.duration));
  await step('Instagram enseña el tramo y LinkedIn recibe el original', [true, 30, 75], async () => [await instagram.getByText('Sale solo de 0:05 a 0:35.').isVisible(), await lasts(instagram), await lasts(card)]);
  await step('ninguna tarjeta habla de guion', 0, () => feed.getByText(/guion y la propuesta/).count());
  await shot('231-04-resultado-claro');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await instagram.scrollIntoViewIfNeeded();
  await step('en el teléfono nada se sale de la pantalla', true, () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot('231-05-resultado-telefono-oscuro');
  await card.getByRole('button', { name: 'Programar', exact: true }).click();
  await step('queda programada', 'aprobada', async () => ctx.store.getItem(piece)?.status);
  const [ig, li] = ['instagram', 'linkedin'].map((network) => ctx.store.listPublications(piece).find((entry) => entry.network === network)?.assets);
  assert.notDeepEqual(ig, li);
});
