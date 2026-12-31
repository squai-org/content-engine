import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { BrowserContextOptions, Page } from 'playwright-core';
import { openApp, options, step } from './web-support.ts';

/** El 30 de diciembre de 2027 a las 22:00 en la zona del servidor (Bogotá); en Tokio ya es 31. */
const NOW = new Date('2027-12-31T03:00:00Z');
/** El 31 de diciembre de 2027 a las 21:30 en Bogotá. */
const SCHEDULED = '2028-01-01T02:30:00.000Z';

async function openPiece(t: TestContext, context: BrowserContextOptions = {}, scheduled: string | null = SCHEDULED) {
  let id = '';
  const app = await openApp(t, [], { timezoneId: 'Asia/Tokyo', ...context }, async (page, ctx) => {
    await page.clock.setFixedTime(NOW);
    id = ctx.store.createItem({ title: 'Pieza con fecha' }).id;
    ctx.store.updateItem(id, { scheduled_at: scheduled });
  });
  const stored = () => app.ctx.store.getItem(id)!;
  const writes: string[] = [];
  app.page.on('request', (request) => request.method() !== 'GET' && writes.push(`${request.method()} ${new URL(request.url()).pathname}`));
  await reopen(app.page, scheduled);
  return { ...app, stored, writes, id };
}

/** Abre la pieza desde la agenda y, en ella, el cambio de su fecha, como lo hace la persona. */
async function reopen(page: Page, scheduled: string | null) {
  // La agenda abre en el mes de hoy, diciembre de 2027: hay que ir al de la pieza.
  if (scheduled) {
    const day = new Date(Date.parse(scheduled) - 5 * 3_600_000);
    const months = (day.getUTCFullYear() - 2027) * 12 + day.getUTCMonth() - 11;
    for (let step = 0; step < Math.abs(months); step += 1) {
      await page.getByRole('button', { name: months > 0 ? 'Mes siguiente' : 'Mes anterior', exact: true }).click();
    }
  }
  // En un teléfono el mes solo dice qué días tienen piezas: se elige el suyo para verla.
  if (page.viewportSize()!.width < 600) await page.getByRole('button', { name: /^viernes 31 de diciembre, 1 pieza$/ }).tap();
  await page.getByRole('button', { name: /^Pieza con fecha/ }).click();
  await openDate(page);
}

/** El cambio de fecha, desde la que dice la pieza. */
async function openDate(page: Page) {
  await page.getByRole('dialog', { name: 'Pieza con fecha' }).getByRole('button', { name: /^(Sin fecha|\p{L}+ \d+ \p{L}+, \d+:\d\d)$/u }).click();
  await field(page).waitFor();
}

const field = (page: Page) => page.getByRole('textbox', { name: 'Nueva fecha' });
const hour = (page: Page) => page.getByRole('button', { name: /^Nueva hora:/ });
const shownDate = (page: Page) => async () => field(page).inputValue();
const trigger = (page: Page) => page.getByRole('button', { name: /^Abrir calendario/ });
const calendar = (page: Page) => page.getByRole('dialog', { name: 'Calendario: Nueva fecha' });
const isOpen = (page: Page) => async () => calendar(page).isVisible();
const day = (page: Page, name: string) => calendar(page).getByRole('button', { name, exact: true });
const month = (page: Page) => async () => {
  const chosen = async (label: string) =>
    (await calendar(page).getByRole('button', { name: new RegExp(`^${label}:`) }).getAttribute('aria-label'))!.split(': ')[1];
  return `${await chosen('Mes')} ${await chosen('Año')}`;
};
const press = (page: Page, name: string) => calendar(page).getByRole('button', { name, exact: true }).click();
const focusedDay = (page: Page) => async () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);

test('elegir un día, guardarlo y verlo al recargar, sin cambiar la hora ni publicar', options, async (t) => {
  const { page, stored, writes, id } = await openPiece(t);
  await step('la fecha se lee en la zona del servidor', '31/12/2027', shownDate(page));
  await step('la hora también', 'Nueva hora: 21:30', async () => hour(page).getAttribute('aria-label'));

  await trigger(page).click();
  await step('abre en el mes de la fecha', 'dic 2027', month(page));
  await step('el día elegido se marca', 'true', async () => day(page, '31 de diciembre de 2027').getAttribute('aria-pressed'));
  await step('hoy es el 30, no el día del navegador', 'date', async () => day(page, '30 de diciembre de 2027').getAttribute('aria-current'));
  await step('un día pasado no está disponible', true, async () => day(page, '29 de diciembre de 2027').isDisabled());
  await step('se ven los días del mes siguiente', true, async () => day(page, '1 de enero de 2028').isEnabled());

  await press(page, 'Mes siguiente');
  await step('fin de año: el mes siguiente es enero', 'ene 2028', month(page));
  await press(page, 'Mes siguiente');
  await step('29 de febrero de un año bisiesto', true, async () => day(page, '29 de febrero de 2028').isVisible());
  await press(page, 'Año siguiente');
  await step('navegar de año', 'feb 2029', month(page));
  await step('sin 29 de febrero en 2029', 0, async () => day(page, '29 de febrero de 2029').count());
  await press(page, 'Año anterior');
  await calendar(page).getByRole('button', { name: /^Mes:/ }).click();
  await page.getByRole('option', { name: 'mar', exact: true }).click();
  await step('saltar de mes con el menú de la app', 'mar 2028', month(page));
  await step('el calendario sigue abierto', true, isOpen(page));
  await press(page, 'Mes anterior');

  await day(page, '29 de febrero de 2028').click();
  await step('el campo no cambia antes de aceptar', '31/12/2027', shownDate(page));
  await press(page, 'Aceptar');
  await step('aceptar lo aplica', '29/02/2028', shownDate(page));
  await step('y cierra', false, isOpen(page));
  await step('el foco vuelve al botón', true, async () => trigger(page).evaluate((node) => node === document.activeElement));

  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await step('se guarda a las 21:30 de Bogotá', '2028-03-01T02:30:00.000Z', async () => stored().scheduled_at);
  await page.reload();
  await openDate(page);
  await step('recargar muestra el mismo día', '29/02/2028', shownDate(page));
  await step('y la misma hora', 'Nueva hora: 21:30', async () => hour(page).getAttribute('aria-label'));
  assert.deepEqual(writes, [`PATCH /api/items/${id}`], 'solo se guarda la pieza');
  assert.equal(stored().status, 'idea');
});

test('Cancelar, Escape y tocar fuera cierran sin guardar', options, async (t) => {
  const { page, stored, writes } = await openPiece(t);
  const closings: [string, () => Promise<unknown>][] = [
    ['Cancelar', () => press(page, 'Cancelar')],
    ['Escape', () => page.keyboard.press('Escape')],
    ['tocar fuera', () => page.getByRole('dialog', { name: 'Reprogramar' }).click({ position: { x: 200, y: 12 } })],
  ];
  for (const [name, close] of closings) {
    await trigger(page).click();
    await press(page, 'Mes siguiente');
    await day(page, '15 de enero de 2028').click();
    await close();
    await step(`${name} cierra el calendario`, false, isOpen(page));
    await step(`${name} no cambia la fecha`, '31/12/2027', shownDate(page));
    await step(`${name} deja abierto el cambio de fecha`, true, async () => field(page).isVisible());
  }
  assert.deepEqual(writes, []);
  assert.equal(stored().scheduled_at, SCHEDULED);
});

test('elegir con el teclado, cruzando fin de mes y de año', options, async (t) => {
  const { page } = await openPiece(t);
  await trigger(page).focus();
  await page.keyboard.press('Enter');
  await step('el foco entra en el día elegido', '31 de diciembre de 2027', focusedDay(page));
  await page.keyboard.press('ArrowRight');
  await step('derecha pasa de año', '1 de enero de 2028', focusedDay(page));
  await step('y el mes acompaña', 'ene 2028', month(page));
  await page.keyboard.press('ArrowDown');
  await step('abajo avanza una semana', '8 de enero de 2028', focusedDay(page));
  await page.keyboard.press('End');
  await step('Fin va al domingo', '9 de enero de 2028', focusedDay(page));
  await page.keyboard.press('Home');
  await step('Inicio va al lunes', '3 de enero de 2028', focusedDay(page));
  await page.keyboard.press('PageDown');
  await step('AvPág avanza un mes', '3 de febrero de 2028', focusedDay(page));
  await page.keyboard.press('Shift+PageUp');
  await step('no baja de hoy', '30 de diciembre de 2027', focusedDay(page));
  await page.keyboard.press('ArrowLeft');
  await step('izquierda no entra en días no disponibles', '30 de diciembre de 2027', focusedDay(page));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('PageDown');
  await page.keyboard.press('PageDown');
  await step('fin de mes se ajusta al más corto', '29 de febrero de 2028', focusedDay(page));
  await page.keyboard.press('Enter');
  await step('Enter marca el día', 'true', async () => day(page, '29 de febrero de 2028').getAttribute('aria-pressed'));
  await press(page, 'Aceptar');
  await step('aceptar lo aplica', '29/02/2028', shownDate(page));
});

test('escribir la fecha: avisa lo que ya pasó o no se entiende y conserva la última válida', options, async (t) => {
  const { page } = await openPiece(t);
  const alert = () => page.getByRole('alert').allTextContents();
  const type = async (text: string) => {
    await field(page).fill(text);
    await field(page).press('Enter');
  };
  const labelInk = async () => page.getByText('Nueva fecha', { exact: true }).evaluate((node) => getComputedStyle(node).color);
  const hint = await page.getByText('DD/MM/AAAA').evaluate((node) => getComputedStyle(node).color);
  await type('29/12/2027');
  await step('una fecha pasada se avisa', ['29/12/2027 ya pasó.'], alert);
  const errorInk = await page.getByRole('alert').evaluate((node) => getComputedStyle(node).color);
  assert.notEqual(errorInk, hint);
  await step('la etiqueta toma el color de error del kit', errorInk, labelInk);
  await step('y se conserva la anterior', '31/12/2027', shownDate(page));
  await type('29/02/2029');
  await step('un día que no existe', ['Escribe una fecha como DD/MM/AAAA.'], alert);
  await step('se conserva la anterior', '31/12/2027', shownDate(page));
  await type('1/3/2028');
  await step('una fecha válida se aplica', '01/03/2028', shownDate(page));
  await step('y quita el aviso', [], alert);
});

test('una pieza con la fecha ya pasada lo dice y abre en el mes de hoy', options, async (t) => {
  const { page } = await openPiece(t, {}, '2027-11-10T17:00:00.000Z');
  await step('muestra su fecha', '10/11/2027', shownDate(page));
  await step('avisa que pasó', true, async () => page.getByText('La fecha ya pasó.').isVisible());
  await trigger(page).click();
  await step('abre en el mes de hoy', 'dic 2027', month(page));
});

test('en el móvil cabe, se usa al tacto y sigue abierto al cambiar el tema', options, async (t) => {
  const { page } = await openPiece(t, { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  await trigger(page).tap();
  const fits = async () => {
    const box = (await calendar(page).boundingBox())!;
    return box.x >= 0 && box.y >= 0 && box.x + box.width <= 360 && box.y + box.height <= 640;
  };
  await step('el calendario cabe en la pantalla', true, fits);
  await step('sin desplazarse por dentro', true, async () => calendar(page).evaluate((node) => node.scrollWidth <= node.clientWidth));
  const ink = async () => calendar(page).evaluate((node) => getComputedStyle(node).color);
  const light = await ink();
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('sigue abierto al pasar a oscuro', true, isOpen(page));
  await step('y cambia de color', true, async () => (await ink()) !== light);
  await day(page, '1 de enero de 2028').tap();
  await calendar(page).getByRole('button', { name: 'Aceptar' }).tap();
  await step('el toque aplica el día', '01/01/2028', shownDate(page));
});

test('una pieza sin fecha recibe el mediodía al elegir el día', options, async (t) => {
  const { page, stored } = await openPiece(t, {}, null);
  await trigger(page).click();
  await step('sin elegir no se puede aceptar', true, async () => calendar(page).getByRole('button', { name: 'Aceptar' }).isDisabled());
  // Hoy a las 22:00 el mediodía ya pasó: se avisa y no se guarda.
  await day(page, '30 de diciembre de 2027').click();
  await press(page, 'Aceptar');
  await step('hoy con la hora pasada se avisa', ['Esa hora ya pasó. Elige una futura.'], async () => page.getByRole('alert').allTextContents());
  await trigger(page).click();
  await day(page, '31 de diciembre de 2027').click();
  await press(page, 'Aceptar');
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await step('queda a las 12:00 de Bogotá', '2027-12-31T17:00:00.000Z', async () => stored().scheduled_at);
});
