/** Recorrido visible de un motion en el hilo, sin narración y con ella (#223): leer el plan, aprobarlo una vez y verlo terminado. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Item } from '../src/server/domain.ts';
import { RenderFailure } from '../src/server/composicion.ts';
import { activate, MP3, reelProposal, useTool, videoAnswer } from './support.ts';
import { closeMore, openApp, openMore, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (captures) await page.screenshot({ path: join(captures, `${name}.png`) });
};
const TITLE = 'Qué es un agente';
const [LOOK, SOUND] = reelProposal.propuesta;

/** Un hilo del perfil donde el coordinador hace la llamada que se le dé, y un motion que todavía es una idea. */
async function scene(t: TestContext, voiceover: boolean) {
  let turn: [name: string, args: Record<string, unknown>] = ['', {}];
  const { page, url, ctx } = await openApp(t, [], { hasTouch: voiceover }, async (_page, ctx) => {
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent !== 'coordinador') return videoAnswer(ctx.store, ctx.config.dataDir, input, null);
      await useTool(input, ...turn);
      return { respuesta: 'Aquí está.', piezas: [] };
    };
    activate(ctx);
  });
  page.setDefaultTimeout(10_000);
  const { id } = ctx.store.createItem({ title: TITLE, format: 'motion', profile_id: 'squai', voiceover } as never);
  const feed = page.getByRole('log', { name: 'Mensajes' });
  const card = feed.getByRole('region', { name: `Guion y propuesta de «${TITLE}»` });
  const ask = async (text: string, name: string, args: Record<string, unknown>) => {
    turn = [name, args];
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await feed.getByText(text, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };
  const work = async () => { while (await ctx.queue.work()); };
  const item = () => ctx.store.getItem(id) as Item;
  const says = (text: string | RegExp) => card.getByText(text, { exact: typeof text === 'string' }).isVisible();
  const press = (name: string) => card.getByRole('button', { name, exact: true });
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await ask('Haz el motion de agentes', 'proponer_produccion', { pieza: id });
  await feed.getByRole('region', { name: `Producir «${TITLE}»` }).getByRole('button', { name: 'Producir' }).click();
  await step('mientras se escribe, el hilo lo dice', true, () => card.getByText('Espera turno', { exact: true }).isVisible());
  await work();
  return { page, ctx, id, feed, card, ask, work, item, says, press };
}

test('sin narración: se lee el plan, se aprueba con el teclado una sola vez y termina en un video para revisar', options, async (t) => {
  const { page, ctx, id, card, work, item, says, press, ask } = await scene(t, false);
  await step('la tarjeta trae el guion y las partes que decidió la skill, sin pedir nada más', [true, true, true, 1, 0], async () => [
    await says('Por aprobar'), await says(reelProposal.script), await says(LOOK.texto),
    await press('Aprobar y producir').count(), await card.locator('select, input:visible').count(),
  ]);
  await shot(page, '223-01-plan-claro');
  const whole = await openMore(card, 'Ver más: Propuesta');
  await step('la propuesta entera se abre aparte', [true, true, true], async () => Promise.all([LOOK.titulo, LOOK.texto, SOUND.texto].map((text) => whole.getByText(text, { exact: true }).isVisible())));
  await closeMore(whole);
  await press('Aprobar y producir').focus();
  await page.keyboard.press('Enter');
  await step('una aprobación la pone a producir', ['produciendo', 0, true], async () => [item().status, await press('Aprobar y producir').count(), await says('Espera turno')]);
  await shot(page, '223-02-produciendo-claro');
  await work();
  await step('al terminar, el hilo lo dice sin recargar', [true, 'revision', 1], async () => [await says('Listo'), item().status, ctx.store.listEvents(id).filter(({ kind }) => kind === 'aprobacion').length]);
  await press('Revisar video').click();
  await step('y el video se abre en el lugar del hilo', true, () => page.getByRole('dialog', { name: TITLE }).isVisible());
  await page.keyboard.press('Escape');

  // Otro motion: falla el render y se retoma desde la misma tarjeta.
  let broken = true;
  const render = ctx.renderFolder;
  ctx.renderFolder = async (job) => {
    if (broken) throw new RenderFailure('Falta la línea de tiempo.');
    return render(job);
  };
  const second = ctx.store.createItem({ title: 'Cuándo delegar', format: 'motion', profile_id: 'squai' }).id;
  await ask('Haz también el de delegar', 'proponer_produccion', { pieza: second });
  await page.getByRole('region', { name: 'Producir «Cuándo delegar»' }).getByRole('button', { name: 'Producir' }).click();
  const other = page.getByRole('region', { name: 'Guion y propuesta de «Cuándo delegar»' });
  await other.waitFor();
  await work();
  await other.getByRole('button', { name: 'Aprobar y producir' }).click();
  await step('se encola', 'produciendo', async () => ctx.store.getItem(second)!.status);
  await work();
  await step('el fallo dice por qué y ofrece reintentar', [true, 1], async () => [
    /Falta la línea de tiempo/.test(await other.getByRole('alert').innerText()), await other.getByRole('button', { name: 'Reintentar' }).count(),
  ]);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await other.scrollIntoViewIfNeeded();
  await shot(page, '223-03-fallo-oscuro');
  broken = false;
  await other.getByRole('button', { name: 'Reintentar' }).click();
  await step('se reintenta con lo aprobado', 'produciendo', async () => ctx.store.getItem(second)!.status);
  await work();
  await step('y queda listo', [true, 1], async () => [await other.getByText('Listo', { exact: true }).isVisible(), ctx.store.getItem(second)!.iteration]);
});

test('con narración: aprobado, solo falta la voz; subirla desde un teléfono produce el video una vez', options, async (t) => {
  const { page, ctx, id, card, work, item, says, press } = await scene(t, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await step('el plan dice que falta la voz antes de aprobar', [true, 1, 1], async () => [
    await says('Al aprobarlo queda esperando tu voz en off.'), await press('Aprobar').count(), await press('Subir voz en off').count(),
  ]);
  await press('Aprobar').tap();
  await step('aprobado, espera solo la voz y deja el guion a la vista para leerlo', [true, true, 'esperando-material', 0], async () => [
    await says('Falta material'), await says(reelProposal.script), item().status, await card.getByText(SOUND.texto).count(),
  ]);
  await shot(page, '223-04-voz-telefono-claro');

  const file = card.locator('input[type="file"]');
  await file.setInputFiles({ name: 'voz.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('no es un audio') });
  await step('un archivo que no es audio se rechaza y la pieza sigue esperando', [true, 'esperando-material'], async () => [
    /no es audio/.test(await card.getByRole('alert').innerText()), item().status,
  ]);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, '223-05-voz-error-telefono-oscuro');
  await file.setInputFiles({ name: 'voz.mp3', mimeType: 'audio/mpeg', buffer: MP3 });
  await step('la voz pone a producir lo aprobado', ['produciendo', true], async () => [item().status, await says('Espera turno')]);
  // La misma voz llega otra vez, como al repetir un envío cortado.
  assert.equal(await page.evaluate(async ([path, bytes]) => (await fetch(path as string, { method: 'POST', body: new Uint8Array(bytes as number[]) })).status, [`/api/items/${id}/voice?name=voz.mp3`, [...MP3]] as const), 200);
  await work();
  await step('un solo video, con la tarjeta entera en la pantalla', [true, 1, 1, true], async () => [
    await says('Listo'), item().iteration, ctx.store.listItemJobs(id).filter(({ action, status }) => action === 'produce' && status === 'done').length - 1,
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ]);
});
