/** Recorrido visible de aprobar y programar una pieza desde el chat (#227): la tarjeta, el diálogo del visor y la agenda. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { publishDue } from '../src/server/lifecycle.ts';
import { linkedinAccount, proposal, reach, useTool } from './support.ts';
import { closePiece, openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (!captures) return;
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map(({ finished }) => finished)));
  await page.screenshot({ path: join(captures, `${name}.png`) });
};

/** Lunes 29 de marzo de 2027, 8:00 en la zona del servidor (Bogotá); el navegador está en Tokio, donde ya es de noche. */
const NOW = new Date('2027-03-29T13:00:00Z');
const COPY = proposal.copies[0].copy;

test('Pedirla en el chat, revisarla, elegir otra hora, confirmarla y verla en la agenda', options, async (t) => {
  let turn: { name: string; args: Record<string, unknown> };
  let id = '';
  const sent: string[] = [];
  let clock!: Parameters<NonNullable<Parameters<typeof openApp>[3]>>[2];
  const { page, url, ctx } = await openApp(t, [], { timezoneId: 'Asia/Tokyo' }, async (page, ctx, time) => {
    clock = time;
    clock.set(NOW);
    await page.clock.setFixedTime(NOW);
    const compose = ctx.executor;
    ctx.executor = async (input: ExecutorInput) => {
      if (input.writable) return compose(input);
      if (input.agent !== 'coordinador') return structuredClone(proposal);
      const result = await useTool(input, turn.name, turn.args);
      return { respuesta: result.error ?? 'Queda por confirmar.', piezas: [] };
    };
    for (const network of ['instagram', 'linkedin'] as const) {
      ctx.store.saveChannel('squai', network, { ...linkedinAccount(NOW), username: `squai-${network}` });
      ctx.networks[network].publish = async (_channel, { caption }) => {
        sent.push(`${network}: ${caption}`);
        return { id: network, permalink: `https://${network}.test/p` };
      };
    }
    ({ id } = await reach(ctx, 'revision', { title: 'Qué delegar', format: 'carrusel' }));
    ctx.store.addPublication(id, 'squai', 'linkedin', { copy: 'Texto de LinkedIn', first_comment: 'La fuente' });
  });
  page.setDefaultTimeout(10_000);
  const feed = page.getByRole('log', { name: 'Mensajes' });
  const panel = page.getByRole('dialog', { name: 'Qué delegar' });
  const dialog = page.getByRole('dialog', { name: /^(Aprobar y programar|Cambiar horario)$/ });
  const date = dialog.getByRole('textbox', { name: 'Fecha' });
  const confirm = dialog.getByRole('button', { name: /^(Programar|Publicar ahora)$/ });
  /** El título del diálogo dice a qué hora sale. */
  const status = () => dialog.getByRole('heading').innerText();
  const state = async () => [ctx.store.getItem(id)!.status, ctx.store.getItem(id)!.scheduled_at];
  const ask = async (message: string, cuando: string) => {
    turn = { name: 'proponer_publicacion', args: { pieza: id, cuando } };
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(message);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await feed.getByText(message, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };

  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await ask('Prográmala mañana a las 9', '2027-03-30 09:00');
  const card = feed.getByRole('region', { name: 'Qué delegar', exact: true });
  await step('la tarjeta dice en qué va, dónde y cuándo sale', [true, true, true], async () => [
    await card.getByText('Por confirmar', { exact: true }).isVisible(),
    await card.getByText('Instagram y LinkedIn', { exact: true }).isVisible(),
    await card.getByText('mar, 30 mar, 9:00', { exact: true }).isVisible(),
  ]);
  await step('pedirla no la aprueba', ['revision', null], state);
  await card.scrollIntoViewIfNeeded();
  await shot(page, '227-01-tarjeta-claro');

  await card.getByRole('button', { name: 'Revisar' }).click();
  await step('el panel dice qué sale, su versión, el perfil y cada cuenta con su texto', [true, true, true, true, true, true, true], async () => [
    await panel.getByText('martes, 30 de marzo de 2027, 9:00').isVisible(),
    await panel.getByText('Squai · Versión 1').isVisible(),
    await panel.getByRole('listitem').filter({ hasText: 'Squai en Instagram · squai-instagram' }).getByText(COPY.split('\n')[0]).first().isVisible(),
    await panel.getByRole('listitem').filter({ hasText: 'Squai en LinkedIn · squai-linkedin' }).getByText('Texto de LinkedIn').isVisible(),
    await panel.getByText('La fuente').isVisible(),
    await panel.getByText(/America\/Bogota/).isVisible(),
    await panel.getByRole('button', { name: 'Programar', exact: true }).isVisible(),
  ]);
  // Desde ahí se elige otra hora, con los controles de la app y el teclado.
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  await page.route('**/api/items/*/output', async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest('**/api/items/*/output');
  await panel.getByRole('button', { name: 'Elegir otra fecha' }).click();
  await asked;
  assert.equal(await dialog.count(), 0, 'mientras llega la pieza no asoma una ventana de carga');
  arrive();
  await dialog.waitFor();
  await page.unroute('**/api/items/*/output');
  await step('sin fecha no se puede confirmar', [true, 'Elige cuándo se publica'], async () => [await confirm.isDisabled(), await status()]);
  // La vista previa cambia de red, solo entre las que la pieza tiene como destino, y no nombra la zona horaria.
  const views = dialog.getByRole('group', { name: 'Vista previa por red' });
  await step('ofrece las dos redes de la pieza', ['Instagram', 'LinkedIn'], async () => (await views.getByRole('button').allInnerTexts()).sort());
  await views.getByRole('button', { name: 'LinkedIn' }).click();
  await step('se ve lo que sale en LinkedIn, con su primer comentario', [true, true, 0], async () => [
    await dialog.getByText('Texto de LinkedIn').isVisible(),
    await dialog.getByText('La fuente').isVisible(),
    await dialog.getByText(/America\/Bogota/).count(),
  ]);
  assert.equal(await page.locator('input[type="time"], input[type="date"], input[type="datetime-local"], select').count(), 0);
  await date.fill('31/03/2027');
  await date.press('Enter');
  await step('Enter aplica la fecha y no confirma', ['Se publica el miércoles 31 de marzo a las 12:00', 'revision'], async () => [await status(), (await state())[0]]);
  const hour = dialog.getByRole('button', { name: /^Hora:/ });
  const picker = page.getByRole('dialog', { name: 'Hora', exact: true });
  await hour.click();
  await picker.getByRole('textbox', { name: 'Hora' }).fill('23:59');
  await picker.getByRole('button', { name: 'Aceptar' }).click();
  await step('se lee en la hora del servidor, no en la del navegador', 'Se publica el miércoles 31 de marzo a las 23:59', status);
  await shot(page, '227-02-dialogo-claro');

  await date.fill('31/02/2027');
  await confirm.click({ force: true });
  await step('con una fecha imposible escrita no se confirma la de antes', ['revision', true], async () => [(await state())[0], await confirm.isDisabled()]);
  await date.fill('31/03/2027');
  await date.press('Enter');
  await hour.click();
  await picker.getByRole('textbox', { name: 'Hora' }).fill('23:59');
  await picker.getByRole('textbox', { name: 'Hora' }).press('Enter');
  await hour.click();
  await picker.getByRole('textbox', { name: 'Hora' }).fill('29:00');
  await confirm.click({ force: true });
  await step('ni con una hora imposible', ['revision', true], async () => [(await state())[0], await confirm.isDisabled()]);
  await hour.click();
  await picker.getByRole('textbox', { name: 'Hora' }).fill('23:59');
  await picker.getByRole('textbox', { name: 'Hora' }).press('Enter');
  await status();

  // El texto cambia mientras se decide.
  ctx.store.updatePublication(id, 'squai', 'linkedin', { copy: 'Texto corregido' });
  await confirm.click();
  await step('si la pieza cambió, lo dice, muestra lo de ahora y no la aprueba', [true, true, 'revision'], async () => [
    /cambió mientras la mirabas/.test(await dialog.getByRole('alert').innerText()),
    await dialog.getByText('Texto corregido').isVisible(),
    (await state())[0],
  ]);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, '227-03-cambio-oscuro');
  await confirm.click();
  await step('al confirmar queda programada a la hora elegida, y el foco sigue en el visor', [['aprobada', '2027-04-01T04:59:00.000Z'], true, true, 0, true], async () => [
    await state(),
    await panel.getByText('Programada', { exact: true }).isVisible(),
    await panel.getByRole('button', { name: 'mié 31 mar, 23:59' }).isVisible(),
    await dialog.count(),
    await panel.evaluate((node) => node.contains(document.activeElement)),
  ]);

  await closePiece(page);
  await step('la tarjeta del hilo cuenta la fecha que se eligió y ya no ofrece la propuesta anterior', [true, true, 0], async () => [
    await card.getByText('Programada', { exact: true }).isVisible(),
    await card.getByText(/mié, 31 mar, 23:59/).isVisible(),
    await card.getByRole('button', { name: /^(Revisar|Programar|Descartar)$/ }).count(),
  ]);

  const tasks = page.getByRole('complementary', { name: 'Producción', exact: true });
  await tasks.getByRole('button', { name: 'Programadas', exact: true }).click();
  const coming = tasks.getByRole('button', { name: /Qué delegar.*31 mar, 23:59/s });
  await step('en Producción lleva su reloj, del morado del calendario', [1, true], async () => coming.locator('.sq-fila-reloj').evaluate((mark) => {
    const probe = mark.appendChild(document.createElement('i'));
    probe.style.color = 'var(--purple)';
    const same = getComputedStyle(probe).color === getComputedStyle(mark).color;
    probe.remove();
    return [mark.querySelectorAll('svg').length, same];
  }));
  await shot(page, '227-03b-programadas');

  await page.goto(`${url}/?vista=calendario&perfil=squai`);
  const seen = page.getByRole('button', { name: 'Qué delegar. Programada, mié 31 mar, 23:59', exact: true });
  await step('el Calendario la muestra el 31 a las 23:59', true, async () => /^31\b/.test(await page.locator('.sq-dia').filter({ has: seen }).innerText()));

  // Ahora, en el teléfono y en oscuro.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${url}/?vista=chat&perfil=squai&pieza=${id}`);
  await panel.getByRole('button', { name: 'Cambiar horario' }).click();
  await dialog.getByRole('button', { name: /^Cuándo sale:/ }).click();
  await page.getByRole('option', { name: 'Ahora' }).click();
  await step('el diálogo cabe en la pantalla y deja a mano una sola acción principal', [true, 'Publicar ahora'], async () => {
    const box = (await dialog.boundingBox())!;
    return [box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844, await confirm.innerText()];
  });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await confirm.scrollIntoViewIfNeeded();
  await shot(page, '227-04-ahora-telefono-oscuro');
  for (const button of await dialog.getByRole('button').all()) {
    const box = await button.boundingBox();
    assert.ok(box && box.height >= 40, `${await button.innerText()}: ${box?.height}`);
  }
  await page.keyboard.press('Escape');
  await step('Escape cierra solo el diálogo y no publica', [0, 1, []], async () => [await dialog.count(), await panel.count(), sent]);
  await panel.getByRole('button', { name: 'Cambiar horario' }).click();
  await dialog.getByRole('button', { name: /^Cuándo sale:/ }).click();
  await page.getByRole('option', { name: 'Ahora' }).click();
  await confirm.click();
  await dialog.waitFor({ state: 'detached' });
  await publishDue(ctx);
  await step('sale una vez en cada cuenta, con el texto que se vio', [`instagram: ${COPY}`, 'linkedin: Texto corregido'], async () => sent);
  await publishDue(ctx);
  await step('y el visor lo dice', [2, true], async () => [sent.length, await panel.getByText('Publicada', { exact: true }).first().isVisible()]);
});
