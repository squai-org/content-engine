/**
 * Regresión visible de publicar y recuperar un envío (#228): se confirma en el hilo, un destino falla o no contesta, y se
 * recupera con los botones del hilo y del detalle. Las redes son simuladas y dicen qué archivo recibió cada cuenta. Se
 * ejecuta sola: `node --test tests/recuperar-publicacion-navegador.test.ts`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { type TestContext, test } from 'node:test';
import type { BrowserContextOptions, Locator } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { publishDue } from '../src/server/lifecycle.ts';
import { type fakeInstagram, type fakeLinkedIn, linkedinAccount, useTool } from './support.ts';
import { JPG as FILE } from './archivo-terminado-escena.ts';
import { capture, fillsPhone, openApp, options, step } from './web-support.ts';

const NOW = new Date('2027-03-29T13:00:00Z');
const INSTAGRAM = 'https://instagram.com/p/x';
const LINKEDIN = 'https://www.linkedin.com/feed/update/urn:li:share:1/';
const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true };

/** Una imagen confirmada en el hilo para salir ya en el Instagram y el LinkedIn de Squai. `answer` prepara lo que harán las redes. */
async function confirmed(t: TestContext, context: BrowserContextOptions, answer: (linkedin: ReturnType<typeof fakeLinkedIn>) => void) {
  let piece = '';
  let networks!: { instagram: ReturnType<typeof fakeInstagram>; linkedin: ReturnType<typeof fakeLinkedIn> };
  let advance!: (ms: number) => void;
  const { page, url, ctx } = await openApp(t, [], { locale: 'es-CO', ...context }, async (page, ctx, clock) => {
    advance = clock.advance;
    clock.set(NOW.toISOString());
    await page.clock.setFixedTime(NOW);
    networks = ctx.networks as unknown as typeof networks;
    for (const network of ['instagram', 'linkedin'] as const) ctx.store.saveChannel('squai', network, { ...linkedinAccount(NOW), username: `squai-${network}` });
    ctx.executor = async (input: ExecutorInput) => {
      const [, adjunto = ''] = /"id":"([\da-f-]{36})"/.exec(input.prompt.split('## Adjuntos del mensaje')[1] ?? '') ?? [];
      const said = { formato: '', copy_estado: 'dado', comentario_estado: 'igual', comentario: '', indicacion: '' };
      const destinos = [{ ...said, canal: 'instagram', copy: 'Para Instagram' }, { ...said, canal: 'linkedin', copy: 'Para LinkedIn' }];
      piece = (await useTool(input, 'preparar_archivo', { pieza: '', adjunto, titulo: 'Taller', cuando: 'ahora', destinos, quitar: [] })).pieza;
      return { respuesta: 'Queda por confirmar.', piezas: [] };
    };
  });
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'taller.jpg', mimeType: 'image/jpeg', buffer: FILE });
  await page.getByRole('button', { name: /^Uso/ }).first().click();
  await page.getByRole('option', { name: 'Para publicar' }).click();
  await page.getByRole('textbox', { name: 'Mensaje' }).fill('Publícala ya');
  const send = page.getByRole('button', { name: 'Enviar', exact: true });
  await step('se puede enviar', true, () => send.isEnabled());
  await send.click();
  const feed = page.getByRole('log', { name: 'Mensajes' });
  await feed.getByText('Publícala ya').waitFor();
  await ctx.queue.work('chat');
  const card = feed.getByRole('region', { name: 'Taller', exact: true });
  await card.getByRole('button', { name: 'Revisar' }).click();
  const panel = page.getByRole('dialog', { name: 'Taller', exact: true });
  await panel.locator('.sq-central-acciones').getByRole('button').last().click();
  await step('queda aprobada para salir ya', 'aprobada', async () => ctx.store.getItem(piece)?.status);
  await panel.getByRole('button', { name: 'Cerrar la pieza' }).click();
  answer(networks.linkedin);

  /** Las redes contestan. Lo que se ve llega solo, sin recargar. */
  const publish = () => publishDue(ctx);
  /** Qué recibió cada cuenta: si es el archivo aprobado y con qué texto, una vez por envío. */
  const received = async () => Object.values(networks).map(({ published }) => published.map(({ files, caption }) => [readFileSync(files[0]).equals(FILE), caption]));
  const words = async (rows: Locator) => (await rows.allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').replaceAll(' (abre en otra pestaña)', '').trim());
  const inThread = () => words(card.getByRole('list', { name: 'Destinos' }).getByRole('listitem'));
  const inDetail = () => words(panel.getByRole('region', { name: 'Canales' }).getByRole('group'));
  const buttons = async () => (await card.getByRole('button').allInnerTexts()).map((text) => text.trim());
  return { page, url, ctx, card, panel, advance, publish, received, inThread, inDetail, buttons, piece, ...networks };
}

const ONCE = [[[true, 'Para Instagram']], [[true, 'Para LinkedIn']]];

test('un destino falla: el hilo y el detalle dicen lo mismo, y con el teclado se reintenta solo ese', options, async (t) => {
  const FAILED = 'LinkedIn: la imagen no se pudo leer.';
  const { page, card, panel, publish, received, inThread, inDetail, buttons, linkedin } = await confirmed(t, { viewport: { width: 1280, height: 860 } }, (linkedin) => {
    linkedin.failure = FAILED;
  });
  await publish();
  await step('el hilo dice cómo quedó cada destino', ['Instagram Publicada Ver en Instagram', `LinkedIn No salió ${FAILED}`], inThread);
  await step('el enlace es el de la publicación', [INSTAGRAM], () => card.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? '')));
  await step('ofrece un paso y el detalle', ['Reintentar LinkedIn', 'Ver detalle'], buttons);
  await card.scrollIntoViewIfNeeded();
  await capture(page, '228-01-hilo-parcial-claro');

  await card.getByRole('button', { name: 'Ver detalle' }).click();
  await step('el detalle dice lo mismo en la fila de cada canal', ['Squai en Instagram Publicada Ver en Instagram', `Squai en LinkedIn No salió ${FAILED} Reintentar`], inDetail);
  await step('el motivo sale una sola vez y sin selectores del navegador', [1, 0], async () => [await panel.getByText(FAILED).count(), await page.locator('select').count()]);
  await panel.getByRole('region', { name: 'Canales' }).scrollIntoViewIfNeeded();
  await capture(page, '228-02-detalle-parcial-claro');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });

  linkedin.failure = null;
  const retry = card.getByRole('button', { name: 'Reintentar LinkedIn' });
  await retry.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await step('el foco del teclado se ve', [true, true], () => retry.evaluate((node) => [node === document.activeElement, getComputedStyle(node).outlineStyle !== 'none' || getComputedStyle(node).boxShadow !== 'none']));
  await page.keyboard.press('Enter');
  await step('espera su turno y ya no se puede repetir', ['Instagram Publicada Ver en Instagram', 'LinkedIn Pendiente'], inThread);
  await publish();
  await publish();
  await page.reload();
  await step('sale una vez en cada cuenta, con el archivo aprobado', ONCE, received);
  await step('y el hilo lo dice', [['Instagram Publicada Ver en Instagram', 'LinkedIn Publicada Ver en LinkedIn'], ['Ver detalle']], async () => [await inThread(), await buttons()]);
  await step('cada uno con su enlace', [INSTAGRAM, LINKEDIN], () => card.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? '')));
});

test('no se sabe si salió: en el teléfono y en oscuro se comprueba, lo dice la persona y solo entonces se reintenta', options, async (t) => {
  const { page, card, panel, advance, publish, received, inThread, buttons, linkedin } = await confirmed(t, PHONE, (linkedin) => {
    linkedin.cut.squai = 'no-salio';
    linkedin.readable = false;
  });
  await publish();
  await step('no ofrece reintentar', [true, ['Comprobar LinkedIn', 'Ver detalle']], async () => [/Por comprobar LinkedIn no respondió/.test((await inThread())[1]), await buttons()]);
  await card.scrollIntoViewIfNeeded();
  await capture(page, '228-03-hilo-por-comprobar-telefono-oscuro');
  await card.getByRole('button', { name: 'Comprobar LinkedIn' }).tap();
  await step('recién enviada todavía puede aparecer: no se le pregunta', ['Ver detalle'], buttons);
  advance(3 * 60_000);
  const tell = card.getByRole('button', { name: 'Indicar si salió en LinkedIn' });
  await tell.tap();
  const dialog = page.getByRole('dialog', { name: '¿Salió en LinkedIn?' });
  await step('la pregunta cabe y sus botones se pueden tocar', [true, ['Cancelar', 'No salió', 'Ya salió'], true], async () => {
    const all = await dialog.getByRole('button').all();
    const box = await dialog.boundingBox();
    const sizes = await Promise.all(all.map((button) => button.boundingBox()));
    return [!!box && box.x >= 0 && box.x + box.width <= 390, await dialog.getByRole('button').allInnerTexts(), sizes.every((size) => !!size && !!box && size.height >= 40 && size.x >= box.x && size.x + size.width <= box.x + box.width)];
  });
  await capture(page, '228-04-salio-o-no-telefono-oscuro');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await step('cerrarla no cambia nada', ['Indicar si salió en LinkedIn', 'Ver detalle'], buttons);
  await tell.tap();
  await dialog.getByRole('button', { name: 'No salió' }).tap();
  await step('ahora sí se puede reintentar', ['Reintentar LinkedIn', 'Ver detalle'], buttons);

  linkedin.cut = {};
  await card.getByRole('button', { name: 'Ver detalle' }).tap();
  await step('el detalle ocupa el teléfono sin desbordarlo', [true, true], async () => [await fillsPhone(panel), await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)]);
  const retry = panel.getByRole('region', { name: 'Canales' }).getByRole('button', { name: 'Reintentar' });
  await retry.scrollIntoViewIfNeeded();
  await capture(page, '228-05-detalle-telefono-oscuro');
  await retry.tap();
  await step('ya no se ofrece', 0, () => retry.count());
  await publish();
  await step('sale una vez en cada cuenta, con el archivo aprobado', ONCE, received);
});

test('la cuenta perdió el acceso: se autoriza desde el detalle, se vuelve a la misma pieza y sale', options, async (t) => {
  const { page, url, ctx, card, panel, publish, received, inDetail, buttons, linkedin, piece } = await confirmed(t, { viewport: { width: 1280, height: 860 }, colorScheme: 'dark' }, (linkedin) => {
    linkedin.revoked.push('squai');
  });
  await publish();
  await step('la tarjeta dice qué espera', [true, ['Reconectar LinkedIn', 'Ver detalle']], async () => [await card.getByText('Espera reconexión', { exact: true }).first().isVisible(), await buttons()]);
  await card.getByRole('button', { name: 'Ver detalle' }).click();
  await step('en la fila, lo que falta y cómo resolverlo', 'Squai en LinkedIn Sin conectar Espera reconexión La cuenta está desconectada. Reconectar', async () => (await inDetail())[1]);
  await panel.getByRole('region', { name: 'Canales' }).scrollIntoViewIfNeeded();
  await capture(page, '228-06-detalle-reconectar-oscuro');

  // La red devuelve a la app con el permiso, como lo hace la de verdad.
  let left = 0;
  ctx.networks.linkedin.authorizeUrl = (state) => {
    left += 1;
    return `${url}/api/connections/linkedin/callback?state=${state}&code=permiso`;
  };
  linkedin.revoked = [];
  const before = new URL(page.url()).searchParams;
  await panel.getByRole('button', { name: 'Reconectar' }).click();
  await step('vuelve a la misma pieza del mismo hilo', [1, piece, before.get('hilo'), true], async () => {
    const now = new URL(page.url()).searchParams;
    return [left, now.get('pieza'), now.get('hilo'), await panel.isVisible()];
  });
  // La página de antes también está en esa pieza: se sabe que volvió cuando la fila ya no pide la cuenta.
  await step('la fila dice que la cuenta está conectada', 'Squai en LinkedIn Espera reconexión La cuenta ya está conectada.', async () => (await inDetail())[1]);
  await publish();
  await step('sale una vez en cada cuenta, con el archivo aprobado', ONCE, received);
  await step('y el detalle ya no tiene canales por resolver', [true, []], async () => [await panel.getByText('Publicada', { exact: true }).isVisible(), await inDetail()]);
  assert.equal(ctx.store.getItem(piece)?.status, 'publicada');
});
