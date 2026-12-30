/** El recorrido de una rutina en el navegador. Con `CAPTURAS=<carpeta>` guarda cada pantalla. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { Context } from '../src/server/context.ts';
import { propose } from '../src/server/proposals.ts';
import { tickRoutines } from '../src/server/routine-runs.ts';
import { openApp, options, step } from './web-support.ts';

const shots = process.env.CAPTURAS;
const shot = async (page: Page, name: string) => void (shots && (await page.screenshot({ path: join(shots, `215-${name}.png`) })));

/** Lo que respondería el coordinador al último mensaje del hilo. */
const answer = (ctx: Context, conversation: string, text: string) => {
  const message = ctx.store.conversations.messages(conversation).at(-1)!;
  ctx.store.conversations.answer(message, text, [], null);
  return message.id;
};

test('una rutina se corrige y se activa en su tarjeta, espera en Principal y se pausa en la Biblioteca', options, async (t) => {
  let thread = '';
  const { page, url, ctx } = await openApp(t, [], { reducedMotion: 'reduce' }, async (_page, ctx, clock) => {
    clock.set(new Date().toISOString());
    const { conversations } = ctx.store;
    thread = conversations.open('squai', 'Ideas cada semana', { key: 'uno', text: 'Cada lunes a las 8, tráeme ideas', refs: [], attachments: [] }, () => ctx.store.enqueue('chat', 'coordinador', null)!);
    const message_id = answer(ctx, thread, 'Revisa la rutina antes de activarla.');
    propose(ctx, { profile_id: 'squai', conversation_id: thread, message_id }, 'rutina', { rutina: '', nombre: 'Ideas del lunes', objetivo: 'Propón un plan con las ideas de la semana.', dias: ['lunes'], hora: '08:00' });
  }, { APP_TIMEZONE: 'America/Bogota' });
  const saved = () => ctx.store.routines.list('squai').map(({ days, time, enabled }) => [days, time, enabled]);
  const narrow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  await page.goto(`${url}/?vista=chat&perfil=squai&hilo=${thread}`);
  const card = page.getByRole('region', { name: 'Crear la rutina «Ideas del lunes»' });
  const day = (name: string) => card.getByRole('button', { name, exact: true });
  const confirm = card.getByRole('button', { name: 'Activar rutina' });
  await step('la tarjeta dice el perfil, el objetivo y la próxima ejecución', [true, true, true, 'true'], async () => [
    await card.getByText('Squai', { exact: true }).isVisible(),
    await card.getByText('Propón un plan con las ideas de la semana.').isVisible(),
    /^Próxima ejecución: lunes, .*8:00\.$/.test(await card.getByRole('status').innerText()),
    await day('Lunes').getAttribute('aria-pressed'),
  ]);
  await shot(page, '01-tarjeta-claro');
  await day('Lunes').click();
  await step('sin días no se puede activar', [true, 'Elige al menos un día.'], async () => [await confirm.isDisabled(), await card.getByRole('status').innerText()]);
  await day('Martes').focus();
  await page.keyboard.press('Space');
  await day('Jueves').click();

  assert.equal(await page.locator('input[type="time"], input[type="date"], select').count(), 0);
  await card.getByRole('button', { name: /^Hora:/ }).click();
  const picker = page.getByRole('dialog', { name: 'Hora', exact: true });
  await picker.getByRole('textbox', { name: 'Hora' }).fill('09:30');
  await shot(page, '02-hora');
  await picker.getByRole('button', { name: 'Aceptar' }).click();
  await step('la próxima ejecución sigue a la corrección', true, async () => /^Próxima ejecución: (martes|jueves), .*9:30\.$/.test(await card.getByRole('status').innerText()));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await step('la tarjeta cabe en el teléfono', true, narrow);
  await card.scrollIntoViewIfNeeded();
  await shot(page, '03-tarjeta-telefono-oscuro');
  await confirm.click();
  await step('se guarda lo que se veía en la tarjeta', [[[2, 4], '09:30', true]], async () => saved());
  await step('y la tarjeta lo cuenta', true, () => card.getByText(/Cada martes y jueves a las 09:30/).isVisible());

  // Le toca: el coordinador deja su propuesta sin que nadie escriba.
  const [routine] = ctx.store.routines.list('squai');
  const at = new Date((await (await page.request.get(`${url}/api/profiles/squai/routines`)).json())[0].next_at);
  const opened = (() => {
    tickRoutines({ ...ctx, now: () => at });
    return ctx.store.routines.get('squai', routine.id)!.conversation_id!;
  })();
  const piece = ctx.store.createItem({ title: 'Inventario al día', format: 'post', profile_id: 'squai' });
  propose(ctx, { profile_id: 'squai', conversation_id: opened, message_id: answer(ctx, opened, 'Esta semana propongo producir una idea que ya tienes.') }, 'producir', { pieza: piece.id });
  await page.goto(`${url}/?vista=principal&perfil=squai`);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.getByRole('button', { name: 'Te esperan · 2' }).click();
  const waiting = page.getByRole('region', { name: 'Te esperan' }).getByRole('button', { name: /Ideas del lunes/ });
  await step('Principal la muestra una sola vez, entre lo que espera a la persona', [1, true], async () => [await waiting.count(), /Responder al coordinador/.test(await waiting.innerText())]);
  await shot(page, '04-principal-telefono-oscuro');
  await waiting.click();
  await step('el hilo dice que tocó la rutina, no que escribió la persona', [true, 0], async () => [
    await page.getByText('Tocó la rutina').isVisible(),
    await page.getByRole('log').getByText('Tú:').count(),
  ]);
  await shot(page, '05-hilo-telefono-oscuro');

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${url}/?vista=biblioteca&perfil=squai`);
  await page.getByRole('button', { name: /^Rutinas/ }).click();
  await page.getByRole('main').getByRole('button', { name: /^Ideas del lunes/ }).click();
  await step('la Biblioteca muestra cuándo vuelve', true, async () => /^Activa\. Próxima ejecución: (martes|jueves)/.test(await page.getByRole('status').first().innerText()));
  await shot(page, '06-biblioteca');
  await page.route('**/routines/*/pause', (route) => route.fulfill({ status: 500, json: { error: 'No se pudo pausar.' } }), { times: 1 });
  await page.getByRole('button', { name: 'Pausar', exact: true }).click();
  await step('si falla, lo dice y sigue activa', [true, true], async () => [await page.getByRole('alert').getByText('No se pudo pausar.').isVisible(), saved()[0][2] as boolean]);
  await page.getByRole('button', { name: 'Pausar', exact: true }).click();
  await step('se pausa', ['En pausa', false], async () => [await page.getByRole('status').first().innerText(), saved()[0][2] as boolean]);
  await page.getByRole('button', { name: 'Reanudar', exact: true }).click();
  await step('y se reanuda', true, async () => saved()[0][2] as boolean);
  await page.getByRole('button', { name: 'Pedir un cambio en el chat' }).click();
  await step('lo demás se pide en el chat, sin enviarlo', 'Quiero cambiar la rutina «Ideas del lunes» de Squai: ', () => page.getByRole('textbox', { name: /mensaje/i }).inputValue());
});
