import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { BrowserContextOptions, Page } from 'playwright-core';
import { toZonedInput } from '../src/server/domain.ts';
import { openApp, options, step } from './web-support.ts';

/** La app compilada, con una pieza de la agenda de hoy abierta en la zona de Madrid. */
async function open(t: TestContext, scheduled_at: string | null, context: BrowserContextOptions = {}) {
  const { page, session, url, ctx } = await openApp(
    t,
    [],
    context,
    async (page, ctx, clock) => {
      assert.equal(ctx.config.timezone, 'Europe/Madrid');
      ctx.store.saveChannel('squai', 'linkedin', { accountId: '1', username: 'squai', avatar: '', token: 't', expiresAt: Date.parse('2099-01-01') });
      if (scheduled_at) clock.set(new Date(new Date(scheduled_at).getTime() - 3 * 3_600_000));
      await page.clock.setFixedTime(clock.current);
    },
    { TIMEZONE: 'Europe/Madrid' },
  );
  const created = await session.request.post(`${url}/api/items`, { data: { profile_id: 'squai', title: 'Pieza', format: 'post', scheduled_at } });
  assert.equal(created.status(), 201);
  const { id } = (await created.json()) as { id: string };
  const read = async () => (await (await session.request.get(`${url}/api/items/${id}`)).json()) as { scheduled_at: string | null; jobs: { id: string }[] };
  const saved = async () => (await read()).scheduled_at;
  // Una pieza con fecha entra a preproducción y aquí no hay productor: sin cancelar el trabajo, sus campos siguen bloqueados.
  for (const job of (await read()).jobs) await session.request.post(`${url}/api/jobs/${job.id}/cancel`);
  const reopen = async () => {
    await page.reload();
    await page.getByText('Pieza').first().click();
    await page.getByRole('dialog').getByRole('button', { name: /^Hora:/, disabled: false }).waitFor();
  };
  await reopen();
  return { page, ctx, saved, reopen };
}

const field = (page: Page) => page.getByRole('button', { name: /^Hora:/ });
const date = (page: Page) => page.getByRole('textbox', { name: 'Fecha' });
/** Escribe el día "YYYY-MM-DD" en el campo de fecha y lo aplica. */
async function writeDate(page: Page, day: string) {
  await date(page).fill(day.split('-').reverse().join('/'));
  await date(page).press('Enter');
}
const shown = (page: Page) => async () => field(page).getAttribute('aria-label');
const picker = (page: Page) => page.getByRole('dialog', { name: 'Hora', exact: true });
const written = (page: Page) => picker(page).getByRole('textbox', { name: 'Hora' });
const accept = (page: Page) => picker(page).getByRole('button', { name: 'Aceptar' });
const save = (page: Page) => page.getByRole('button', { name: 'Guardar' }).click();

async function write(page: Page, time: string) {
  await field(page).click();
  await written(page).fill(time);
  await written(page).press('Enter');
}

test('la hora de una pieza se corrige, se guarda como instante y vuelve igual al recargar', options, async (t) => {
  const { page, saved, reopen } = await open(t, '2027-01-15T10:00:00.000Z');
  await step('se ve la hora local', 'Hora: 11:00', shown(page));
  await step('se ve la zona', true, async () => page.getByRole('dialog').getByText('HH:MM · Europe/Madrid').filter({ visible: true }).first().isVisible());
  assert.equal(await page.locator('input[type="time"], input[type="date"], input[type="datetime-local"]').count(), 0);

  await field(page).click();
  await written(page).fill('08:15');
  await picker(page).getByRole('button', { name: 'Cancelar' }).click();
  await step('Cancelar conserva la hora', 'Hora: 11:00', shown(page));
  await field(page).click();
  await written(page).fill('08:15');
  await written(page).press('Escape');
  await step('Escape conserva la hora', 'Hora: 11:00', shown(page));
  await step('Escape no cierra la pieza', true, async () => field(page).isVisible());

  await field(page).click();
  await written(page).fill('24:00');
  await step('una hora fuera de rango no se puede aceptar', true, async () => accept(page).isDisabled());
  await step('y se explica', true, async () => picker(page).getByText(/Escribe una hora entre 00:00 y 23:59/).isVisible());
  await written(page).fill('12:60');
  await step('minutos no válidos', true, async () => accept(page).isDisabled());
  await written(page).press('Enter');
  await step('Enter no acepta lo que no es una hora', true, async () => picker(page).isVisible());
  await written(page).fill('0000');
  await step('corregir el error deja aceptar', false, async () => accept(page).isDisabled());
  await accept(page).click();
  await step('00:00 queda elegida', 'Hora: 00:00', shown(page));
  // La pieza es de hoy: las 00:00 solo se pueden guardar en un día que todavía no llegó.
  await writeDate(page, '2027-01-20');
  await save(page);
  await step('a las 00:00 de Madrid es el día anterior en UTC', '2027-01-19T23:00:00.000Z', saved);
  await reopen();
  await step('recargar muestra lo guardado', 'Hora: 00:00', shown(page));
  await step('y la fecha elegida', '20/01/2027', async () => date(page).inputValue());

  await write(page, '23:59');
  await save(page);
  await step('23:59', '2027-01-20T22:59:00.000Z', saved);
});

test('la hora se elige en las listas con el teclado y con el dedo', options, async (t) => {
  const { page, saved } = await open(t, '2027-01-15T10:00:00.000Z', { hasTouch: true });
  await page.setViewportSize({ width: 375, height: 700 });
  await field(page).tap();
  await step('con el dedo no salta el teclado', false, async () => written(page).evaluate((input) => input === document.activeElement));
  await picker(page).getByRole('listbox', { name: 'Horas' }).getByRole('option', { name: '18' }).tap();
  await picker(page).getByRole('listbox', { name: 'Minutos' }).getByRole('option', { name: '30' }).tap();
  await step('lo tocado se ve escrito', '18:30', async () => written(page).inputValue());
  await step('es una hoja que llega al borde de abajo', 700, async () => Math.round((await picker(page).boundingBox())!.y + (await picker(page).boundingBox())!.height));
  await accept(page).tap();
  await step('queda elegida', 'Hora: 18:30', shown(page));

  await field(page).focus();
  await page.keyboard.press('Enter');
  await picker(page).getByRole('listbox', { name: 'Horas' }).focus();
  await page.keyboard.press('ArrowUp');
  await picker(page).getByRole('listbox', { name: 'Minutos' }).focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await step('con las flechas y Enter', 'Hora: 17:59', shown(page));
  await save(page);
  await step('se guarda lo elegido', '2027-01-15T16:59:00.000Z', saved);
});

for (const hasTouch of [true, false]) {
  test(`abrir el selector no quita el foco a la lista que ya lo tiene, ${hasTouch ? 'con el dedo' : 'con el ratón'}`, options, async (t) => {
    const { page } = await open(t, '2027-01-15T10:00:00.000Z', { hasTouch });
    // `toggle` llega en una tarea posterior a la apertura: aquí la lista toma el foco siempre antes.
    const opened = await field(page).evaluateHandle((button: HTMLButtonElement) => {
      const popup = button.popoverTargetElement as HTMLElement;
      const toggled = new Promise<void>((done) => popup.addEventListener('toggle', () => setTimeout(done), { once: true }));
      button.click();
      popup.querySelector<HTMLElement>('[role="listbox"][aria-label="Horas"]')!.focus();
      return { toggled };
    });
    await opened.evaluate(({ toggled }) => toggled);
    await page.keyboard.press('ArrowUp');
    await step('la flecha cambia la hora', '10:00', async () => written(page).inputValue());
  });
}

test('una pieza no se edita hasta que carga', options, async (t) => {
  const { page } = await open(t, '2027-01-15T10:00:00.000Z');
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  await page.route('**/api/items/*', async (route) => {
    if (route.request().method() === 'GET') await held;
    await route.fallback();
  });
  await page.reload();
  await page.getByText('Pieza').first().click();
  const disabled = async () => [await field(page).isDisabled(), await date(page).isDisabled()];
  await step('la hora y la fecha esperan', [true, true], disabled);
  release();
  await step('cargada, muestra su hora', 'Hora: 11:00', shown(page));
  await step('y ya se puede editar', [false, false], disabled);
});

test('una hora pasada, inexistente o repetida se indica y no se guarda ajustada', options, async (t) => {
  const { page, ctx, saved } = await open(t, '2027-03-28T10:00:00.000Z');
  const error = async () => page.getByRole('dialog').getByRole('alert').first().textContent();
  await write(page, '02:30');
  await step('el salto se explica en el campo', 'Esa hora no existe ese día: el cambio de horario la salta.', error);
  await save(page);
  await step('no se guarda', '2027-03-28T10:00:00.000Z', saved);

  await writeDate(page, '2027-10-31');
  await step('la repetida avisa', true, async () => page.getByRole('dialog').getByText(/ocurre dos veces/).isVisible());
  await save(page);
  await step('usa la primera', '2027-10-31T00:30:00.000Z', saved);

  await writeDate(page, toZonedInput(ctx.now().toISOString(), 'Europe/Madrid').slice(0, 10));
  await write(page, '00:01');
  await step('la pasada se indica', 'Esa hora ya pasó. Elige una futura.', error);
  await save(page);
  await step('no se guarda', '2027-10-31T00:30:00.000Z', saved);
});

test('lo que se edita mientras se guarda no se pierde al terminar de guardar', options, async (t) => {
  const { page, saved } = await open(t, '2027-01-15T10:00:00.000Z');
  let release: (() => void) | undefined;
  await page.route('**/api/items/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const response = await route.fetch();
    await new Promise<void>((done) => (release = done));
    await route.fulfill({ response });
  });
  await write(page, '12:00');
  await save(page);
  await step('el servidor ya guardó', '2027-01-15T11:00:00.000Z', saved);
  await write(page, '13:00');
  const reloaded = page.waitForResponse((response) => response.request().method() === 'GET' && /\/api\/items\/[^/]+$/.test(response.url()));
  release!();
  await reloaded;
  await page.waitForTimeout(500);
  await step('la edición sigue', 'Hora: 13:00', shown(page));
  await page.unroute('**/api/items/*');
  await save(page);
  await step('y se guarda', '2027-01-15T12:00:00.000Z', saved);
});

test('los horarios de la agenda de un perfil usan el mismo control', options, async (t) => {
  const { page } = await open(t, null);
  await page.goto(new URL('/?vista=perfiles&perfil=squai', page.url()).href);
  await page.getByRole('tab', { name: 'Taxonomía' }).click();
  await write(page, '07:45');
  await step('queda la hora escrita', 'Hora: 07:45', shown(page));
  await page.getByRole('button', { name: 'Agregar' }).last().click();
  await step('el horario se agrega', true, async () => page.getByText(/07:45/).first().isVisible());
  await field(page).click();
  await written(page).fill('');
  await step('un horario no queda sin hora', true, async () => accept(page).isDisabled());

  await page.goto(new URL('/?vista=automatizacion', page.url()).href);
  await step('las rutinas también', 0, async () => page.locator('input[type="time"]').count());
  await step('y muestran su hora', true, async () => page.getByRole('button', { name: /^Hora de .+: \d\d:\d\d$/ }).first().isVisible());
});
