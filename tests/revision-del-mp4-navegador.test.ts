/**
 * Recorrido visible de corregir el MP4 de un motion, un reel y una story de video desde el hilo (#225): verlo, señalar un
 * instante, pedir el cambio, reintentar si falla, comparar las versiones y volver a la anterior. Los MP4 son de verdad;
 * quien compone y el render son de prueba.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import type { Locator } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { RenderFailure } from '../src/server/composicion.ts';
import type { Item } from '../src/server/domain.ts';
import { activate, useTool, videoAnswer } from './support.ts';
import { closePiece, openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const ready = options.skip || spawnSync(ffmpeg, ['-version']).status === 0 ? options : { ...options, skip: 'sin FFmpeg local' };
const TITLE = 'Qué es un agente';
const KINDS = {
  motion: { seed: { format: 'motion' }, phone: false },
  reel: { seed: { format: 'reel' }, phone: false },
  story: { seed: { format: 'story', story_material: 'video' }, phone: true },
} as const;
const seconds = (video: Locator) => video.evaluate((node) => (node as HTMLVideoElement).currentTime);
const loaded = (video: Locator) => video.evaluate((node) => (node as HTMLVideoElement).readyState >= 2);

const folder = mkdtempSync(join(tmpdir(), 'ce-mp4-'));
after(() => rmSync(folder, { recursive: true, force: true }));
let made: string[] | undefined;
/** Dos MP4 distintos, los mismos para todos los recorridos. */
const filmed = () => made ??= ['navy', 'darkgreen'].map((color, index) => {
  const file = join(folder, `${index + 1}.mp4`);
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=540x960:r=10:d=5`, '-f', 'lavfi', '-i', 'sine=duration=5', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '5', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file]);
  return file;
});

for (const [kind, { seed, phone }] of Object.entries(KINDS)) {
  test(`${kind}: se señala un instante, se corrige, se compara y se vuelve al video anterior`, ready, async (t) => {
    const films = filmed();
    let turn: (prompt: string) => [name: string, args: Record<string, unknown>] = () => ['', {}];
    let broken = false;
    let renders = 0;
    const composing: string[] = [];
    const { page, url, ctx } = await openApp(t, [], phone ? { hasTouch: true, viewport: { width: 390, height: 844 } } : { viewport: { width: 1280, height: 860 } }, async (_page, ctx) => {
      ctx.executor = async (input: ExecutorInput) => {
        if (input.agent !== 'coordinador') {
          if (input.writable) composing.push(input.prompt);
          return videoAnswer(ctx.store, ctx.config.dataDir, input, null);
        }
        await useTool(input, ...turn(input.prompt));
        return { respuesta: 'Aquí está.', piezas: [] };
      };
      ctx.renderFolder = async (job) => {
        if (broken) throw new RenderFailure('Falta la línea de tiempo.');
        mkdirSync(dirname(job.output), { recursive: true });
        copyFileSync(films[renders++], job.output);
      };
      activate(ctx);
    });
    page.setDefaultTimeout(15_000);
    const shot = async (name: string) => {
      if (captures) await page.screenshot({ path: join(captures, `225-${kind}-${name}.png`) });
    };
    const feed = page.getByRole('log', { name: 'Mensajes' });
    const box = page.getByRole('textbox', { name: 'Mensaje' });
    /** Trabaja la cola hasta que la pieza deja de estar en marcha: el clic puede encolar después de cambiar el estado. */
    const work = async () => {
      for (const end = Date.now() + 30_000; Date.now() < end;) {
        while (await ctx.queue.work());
        if (!['preproduccion', 'produciendo', 'ajustes'].includes(item().status) || !ctx.store.latestJob(id)) return;
        if (item().status === 'preproduccion' && ctx.store.latestJob(id)?.status === 'done') return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
    const send = async (text: string) => {
      await box.fill(text);
      await page.getByRole('button', { name: 'Enviar', exact: true }).click();
      await feed.getByText(text, { exact: true }).waitFor();
      await ctx.queue.work('chat');
    };
    const { id } = ctx.store.createItem({ title: TITLE, profile_id: 'squai', ...seed } as never);
    const item = () => ctx.store.getItem(id) as Item;
    await page.goto(`${url}/?vista=chat&perfil=squai`);
    turn = () => ['proponer_produccion', { pieza: id }];
    await send('Haz el video');
    await feed.getByRole('region', { name: `Producir «${TITLE}»` }).getByRole('button', { name: 'Producir' }).click();
    const plan = feed.getByRole('region', { name: `Guion y propuesta de «${TITLE}»` });
    await plan.waitFor();
    await work();
    if (kind !== 'motion') await plan.locator('input[type="file"]').setInputFiles(films[0]);
    await plan.getByRole('button', { name: 'Aprobar y producir' }).click();
    await step('se aprueba', 'produciendo', async () => item().status);
    await work();
    assert.deepEqual([item().status, item().iteration], ['revision', 1], item().error ?? JSON.stringify(ctx.store.latestJob(id)));

    // Se mira, se lleva el video a un instante y se pide el cambio ahí.
    await plan.getByRole('button', { name: 'Revisar video' }).click();
    const panel = page.getByRole('dialog', { name: TITLE });
    const film = panel.locator('video');
    await step('el MP4 carga en el panel', true, () => loaded(film));
    if (!phone) {
      await step('ocupa el alto que haya, y «Pedir un cambio» queda justo debajo', [true, true], async () => {
        const [seen, mark, frame] = await Promise.all([film.boundingBox(), panel.getByRole('button', { name: /^Pedir un cambio en/ }).boundingBox(), panel.boundingBox()]);
        return [seen!.height > frame!.height * 0.6, mark!.y - seen!.y - seen!.height < 24];
      });
    }
    await film.evaluate((node) => { (node as HTMLVideoElement).currentTime = 3.5; });
    const mark = panel.getByRole('button', { name: 'Pedir un cambio en 0:03.5' });
    await mark.waitFor();
    await mark.scrollIntoViewIfNeeded();
    await shot('01-instante');
    if (phone) await mark.tap();
    else {
      await mark.focus();
      await page.keyboard.press('Enter');
    }
    const side = page.getByRole('complementary', { name: TITLE, exact: true });
    await step('su chat se abre con el instante citado', true, () => side.locator('form').getByText('En 0:03.5', { exact: true }).isVisible());
    await shot('02-cita');
    turn = (prompt) => {
      const [, version] = /"version":(\d+)/.exec(prompt.slice(0, prompt.indexOf('"instante_citado"')).split('"id"').at(-1) ?? '') ?? [];
      const [, segundo] = /"instante_citado":\{"segundo":([\d.]+)/.exec(prompt) ?? [];
      return ['proponer_ajuste', { pieza: id, indicacion: '', laminas: [], instantes: [{ segundo: Number(segundo), cambio: 'Texto más grande' }], version: Number(version), guion: 'igual' }];
    };
    await side.getByRole('textbox', { name: 'Escribe sobre esta pieza' }).fill('Aquí el texto más grande');
    await side.getByRole('button', { name: 'Enviar', exact: true }).click();
    await side.getByText('Aquí el texto más grande', { exact: true }).waitFor();
    await ctx.queue.work('chat');
    const adjust = { name: `Ajustar el video «${TITLE}»` };
    await step('la tarjeta sale ahí mismo y dice qué cambia y cuándo', true, () => side.getByRole('region', adjust).getByText('En 0:03.5: Texto más grande').isVisible());

    // En el hilo quedó igual, y desde el mensaje se vuelve al mismo instante.
    // En el teléfono el chat va encima de la pieza, y volver lleva a ella.
    await side.getByRole('button', { name: phone ? 'Volver' : 'Cerrar panel' }).click();
    await closePiece(page);
    const change = feed.getByRole('region', adjust);
    await feed.getByRole('button', { name: /En 0:03\.5/ }).click();
    await step('la cita abre el video en ese instante', [true, true], async () => [await loaded(film), Math.abs((await seconds(film)) - 3.5) < 0.1]);
    await page.keyboard.press('Escape');

    // El render falla: el video anterior sigue ahí y se reintenta con lo mismo.
    broken = true;
    await change.getByRole('button').first().click();
    await step('se pone a corregir', 'ajustes', async () => item().status);
    await work();
    assert.equal(item().status, 'error');
    await plan.getByRole('button', { name: 'Revisar video' }).click();
    await step('el fallo se explica con el video anterior a la vista', [true, true], async () => [
      /No se pudo corregir el video: .*Falta la línea de tiempo/s.test(await panel.getByRole('alert').innerText()), await loaded(film),
    ]);
    await shot('03-fallo');
    broken = false;
    await panel.getByRole('button', { name: 'Reintentar' }).click();
    await step('vuelve a corregir', 'ajustes', async () => item().status);
    await work();
    assert.deepEqual([item().status, item().iteration, renders], ['revision', 2, 2], item().error ?? '');
    assert.match(composing.at(-1) ?? '', /en 0:03\.5: Texto más grande/);

    // Las dos versiones, una al lado de la otra, y vuelta a la primera.
    await page.reload();
    await panel.waitFor();
    await panel.getByRole('combobox', { name: 'Comparar video con' }).or(panel.getByRole('button', { name: /Comparar video con/ })).first().click();
    await page.getByRole('option', { name: 'Versión 1' }).click();
    await step('se ven las dos y ambas cargan', [2, true, true], async () => [await film.count(), await loaded(film.nth(0)), await loaded(film.nth(1))]);
    await step('sin desbordar', true, () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await film.first().scrollIntoViewIfNeeded();
    await shot('04-comparar-oscuro');
    await panel.getByRole('combobox', { name: 'Versión del video' }).or(panel.getByRole('button', { name: /Versión del video/ })).first().click();
    await page.getByRole('option', { name: 'Versión 1' }).click();
    await step('sobre una versión anterior no se señala', 0, () => panel.getByRole('button', { name: /^Pedir un cambio en/ }).count());
    await panel.getByRole('button', { name: 'Usar esta versión' }).click();
    await step('se recupera', true, async () => item().status !== 'revision' || item().iteration === 3);
    await work();
    assert.deepEqual([item().status, item().iteration, renders], ['revision', 3, 2], 'vuelve sin render');
  });
}
