/** Recorrido visible de un reel y una story grabados en el hilo (#224): leer lo aprobado, subir el video antes o después y verlo terminado. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Item } from '../src/server/domain.ts';
import { activate, reelProposal, useTool, videoAnswer } from './support.ts';
import { closeMore, openApp, openMore, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (captures) await page.screenshot({ path: join(captures, `${name}.png`) });
};
const TITLE = 'Detrás de cámara';
const [LOOK] = reelProposal.propuesta;
const CLIP = { name: 'toma.mp4', mimeType: 'video/mp4', buffer: Buffer.concat([Buffer.from('\0\0\0\x18ftypisom0000'), Buffer.alloc(3000, 0x41)]) };
const KINDS = {
  reel: { seed: { format: 'reel' }, label: 'Reel' },
  story: { seed: { format: 'story', story_material: 'video' }, label: 'Story de video · sale solo en Instagram' },
} as const;

/** Un hilo del perfil donde el coordinador hace la llamada que se le dé. */
async function scene(t: TestContext, phone: boolean) {
  let turn: [name: string, args: Record<string, unknown>] = ['', {}];
  const { page, url, ctx } = await openApp(t, [], phone ? { hasTouch: true, viewport: { width: 390, height: 844 } } : {}, async (_page, ctx) => {
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent !== 'coordinador') return videoAnswer(ctx.store, ctx.config.dataDir, input, null);
      await useTool(input, ...turn);
      return { respuesta: 'Aquí está.', piezas: [] };
    };
    activate(ctx);
  }, { SERVER_UPLOAD_MAX_BYTES: '1024' });
  page.setDefaultTimeout(10_000);
  const feed = page.getByRole('log', { name: 'Mensajes' });
  const card = feed.getByRole('region', { name: `Guion y propuesta de «${TITLE}»` });
  const work = async () => { while (await ctx.queue.work()); };
  const ask = async (text: string, name: string, args: Record<string, unknown>) => {
    turn = [name, args];
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await feed.getByText(text, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };
  /** La pieza con su guion y su propuesta escritos, por aprobar en el hilo. */
  const planned = async (seed: object) => {
    const { id } = ctx.store.createItem({ title: TITLE, profile_id: 'squai', ...seed } as never);
    await ask('Haz el video', 'proponer_produccion', { pieza: id });
    await feed.getByRole('region', { name: `Producir «${TITLE}»` }).getByRole('button', { name: 'Producir' }).click();
    await card.waitFor();
    await work();
    return id;
  };
  const says = (text: string) => card.getByText(text, { exact: true }).isVisible();
  const press = (name: string) => card.getByRole('button', { name, exact: true });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const item = (id: string) => ctx.store.getItem(id) as Item;
  const finished = (id: string) => async () => [
    await says('Listo'), item(id).status, item(id).iteration,
    ctx.store.listItemJobs(id).filter(({ action, status }) => action === 'produce' && status === 'done').length,
    ctx.store.listEvents(id).filter(({ kind }) => kind === 'aprobacion').length,
  ];
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  return { page, ctx, feed, card, ask, work, planned, says, press, fits, item, finished };
}
const FINISHED = [true, 'revision', 1, 2, 1];

for (const [kind, { seed, label }] of Object.entries(KINDS)) {
  const phone = kind === 'story';

  test(`${kind}: se aprueba, se graba leyendo lo aprobado y el video subido en la tarjeta lo produce`, options, async (t) => {
    const { page, card, work, planned, says, press, fits, item, finished } = await scene(t, phone);
    const id = await planned(seed);
    await step('la tarjeta dice qué es, su guion, sus tomas y la propuesta, sin selectores', [true, true, true, true, true, 0], async () => [
      await says(label), await says(reelProposal.script), await says(reelProposal.tomas), await says(LOOK.texto), await says('Al aprobarlo queda esperando tu grabación.'),
      await card.locator('select, input:visible').count(),
    ]);
    await shot(page, `224-${kind}-01-plan`);
    if (phone) await press('Aprobar').tap();
    else {
      await press('Aprobar').focus();
      await page.keyboard.press('Enter');
    }
    await step('aprobado, el guion y las tomas quedan a la vista para grabar', ['esperando-material', true, true, true], async () => [
      item(id).status, await says('Falta material'), await says(reelProposal.script), await says(reelProposal.tomas),
    ]);
    if (phone) await press('Ver más: Propuesta').tap();
    else {
      await press('Ver más: Propuesta').focus();
      await page.keyboard.press('Enter');
    }
    const whole = card.getByRole('dialog');
    await step('la propuesta aprobada se consulta ahí mismo', [true, true], async () => [await whole.getByText(LOOK.texto, { exact: true }).isVisible(), await fits()]);
    await closeMore(whole);
    await shot(page, `224-${kind}-02-grabando`);

    // La red se corta en la segunda parte: se dice, y reintentar sigue desde lo que ya llegó.
    let cut = true;
    const sent: string[] = [];
    await page.route('**/parts/*', (route) => {
      const part = new URL(route.request().url()).pathname.split('/').at(-1) as string;
      if (cut && part === '1') return route.abort();
      sent.push(part);
      return route.continue();
    });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await card.locator('input[type="file"]').setInputFiles(CLIP);
    await step('el corte se explica y la pieza sigue esperando', [true, 'esperando-material', true], async () => [
      /Se cortó la conexión/.test(await card.getByRole('alert').innerText()), item(id).status, await fits(),
    ]);
    await card.scrollIntoViewIfNeeded();
    await shot(page, `224-${kind}-03-corte-oscuro`);
    cut = false;
    await press('Reintentar').click();
    await step('la grabación pone a producir lo aprobado', ['produciendo', true, 0], async () => [item(id).status, await says('Espera turno'), await press('Subir grabación').count()]);
    assert.deepEqual(sent, ['0', '1', '2'], 'solo se manda lo que faltaba');
    await work();
    await step('un solo video, con una sola aprobación', FINISHED, finished(id));
    await press('Revisar video').click();
    await step('y se abre en el lugar del hilo', true, () => page.getByRole('dialog', { name: TITLE }).isVisible());
  });

  test(`${kind}: el video subido antes de aprobar se reutiliza y aprobar lo produce directo`, options, async (t) => {
    const { page, card, work, planned, says, press, item, finished } = await scene(t, phone);
    const id = await planned(seed);
    await card.locator('input[type="file"]').setInputFiles(CLIP);
    await step('la tarjeta cuenta con la grabación y no la pide otra vez', [true, 1, 0, 'preproduccion'], async () => [
      await says('Se compone sobre lo que ya grabaste.'), await press('Aprobar y producir').count(), await press('Subir grabación').count(), item(id).status,
    ]);
    await shot(page, `224-${kind}-04-ya-grabado`);
    await press('Aprobar y producir').click();
    await step('sin esperar nada más', 'produciendo', async () => item(id).status);
    await work();
    await step('un solo video, con una sola aprobación', FINISHED, finished(id));
  });
}

test('un video adjunto en el mensaje se confirma en el hilo y hace la story sin subirlo otra vez', options, async (t) => {
  const { page, ctx, feed, card, ask, work, says, press } = await scene(t, false);
  await page.locator('form input[type=file]').setInputFiles(CLIP);
  const row = page.locator('form').getByRole('listitem').filter({ hasText: CLIP.name });
  await row.waitFor();
  await page.waitForFunction(() => !document.querySelector('form .sq-adjuntos-giro'));
  const adjunto = ctx.store.attachments.unsentBefore('9999')[0].id;
  await ask('Haz una story con esto', 'proponer_grabacion', { pieza: '', adjunto, formato: 'story', titulo: TITLE, encargo: '' });
  const proposal = feed.getByRole('region', { name: `Hacer la story de video «${TITLE}»` });
  await step('la propuesta dice qué video usa', [true, 0], async () => [/toma\.mp4/.test(await proposal.innerText()), ctx.store.listItems().length]);
  const whole = await openMore(proposal);
  await step('aparte dice dónde sale', true, async () => /en Instagram/.test(await whole.innerText()));
  await closeMore(whole);
  await shot(page, '224-adjunto-01-propuesta');
  await proposal.getByRole('button', { name: 'Hacer la story' }).click();
  await card.waitFor();
  await work();
  await step('el guion llega con la grabación ya puesta', [true, true, 1], async () => [
    await says(KINDS.story.label), await says('Se compone sobre lo que ya grabaste.'), await press('Aprobar y producir').count(),
  ]);
});
