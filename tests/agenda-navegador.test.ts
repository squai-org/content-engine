import { test, type TestContext } from 'node:test';
import type { BrowserContextOptions, Page } from 'playwright-core';
import { appTheme, capture, openApp, options, step } from './web-support.ts';

/** Lunes 22 de marzo de 2027 a las 08:00 en Bogotá: la semana siguiente empieza en marzo y termina en abril. */
const NOW = new Date('2027-03-22T13:00:00Z');
/** Miércoles 31 de marzo a las 09:00 en Bogotá. */
const SCHEDULED = '2027-03-31T14:00:00.000Z';
const WEEK = '?vista=calendario&perfil=squai&dia=2027-03-29&modo=semana';

async function openAgenda(t: TestContext, context: BrowserContextOptions = {}) {
  const app = await openApp(t, [], { locale: 'es-CO', ...context }, async (page, ctx, clock) => {
    clock.set(NOW.toISOString());
    await page.clock.setFixedTime(NOW);
  });
  const started = await app.page.request.post(`${app.url}/api/profiles/squai/conversations`, {
    data: { key: crypto.randomUUID(), text: 'Prepara el cierre de marzo' },
  });
  await step('se abre el hilo de origen', 201, async () => started.status());
  const { id: thread } = (await started.json()) as { id: string };
  const { id } = app.ctx.store.createItem({ title: 'Cierre de marzo', profile_id: 'squai', conversation_id: thread });
  app.ctx.store.updateItem(id, { scheduled_at: SCHEDULED });
  app.ctx.store.setStatus(id, 'revision', null);
  await app.page.reload();
  const saved = await app.page.request.put(`${app.url}/api/profiles/squai/planning`, {
    data: { slots: [{ weekday: 5, time: '07:00' }] },
  });
  await step('se guarda el horario del perfil', true, async () => saved.ok());
  return { ...app, scheduled: () => app.ctx.store.getItem(id)!.scheduled_at };
}

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const search = (page: Page) => async () => new URL(page.url()).search;
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Reprogramar' });
const reschedule = (page: Page) => button(page, 'Reprogramar Cierre de marzo');
const slot = (page: Page) => button(page, 'Crear en el hueco del 2027-04-02 a las 07:00');
const visible = (locator: ReturnType<typeof button>) => async () => locator.isVisible();
const fits = (page: Page) => async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const focused = (page: Page) => async () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);

async function nextWeek(page: Page) {
  await page.getByRole('navigation').getByRole('button', { name: 'Calendario' }).click();
  await page.getByRole('tab', { name: 'Semana' }).click();
  await button(page, /^Filtrar por perfil:/).click();
  await page.getByRole('option', { name: 'Squai' }).click();
  await button(page, 'Siguiente').click();
}

async function pickDate(page: Page, date: string) {
  const field = dialog(page).getByRole('textbox', { name: 'Nueva fecha' });
  await field.fill(date);
  await field.press('Enter');
}

test('semana que cruza de mes: pendientes, huecos, ida al hilo y vuelta al mismo día', options, async (t) => {
  const { page } = await openAgenda(t);
  await nextWeek(page);
  await step('la URL guarda la semana consultada', WEEK, search(page));
  await step('la pieza sale en su día de marzo', true, visible(reschedule(page)));
  await step('el hueco libre sale en abril', true, visible(slot(page)));
  await step('el pendiente del perfil se ve', true, visible(button(page, /^Cierre de marzo · /)));
  await capture(page, 'agenda-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('la agenda se ve en oscuro', 'oscuro', appTheme(page));
  await capture(page, 'agenda-oscuro');

  await button(page, /^Cierre de marzo · /).click();
  await button(page, 'Más acciones').click();
  await page.getByRole('menuitem', { name: 'Ver la conversación' }).click();
  await step('abre el hilo de origen', true, async () => page.getByRole('log').getByText('Prepara el cierre de marzo').isVisible());
  await button(page, /Calendario$/).last().click();
  await step('vuelve a la misma semana', WEEK, search(page));
  await step('con la pieza en su día', true, visible(reschedule(page)));

  await page.reload();
  await step('recargar conserva la semana', true, visible(slot(page)));
});

test('reprogramar con teclado: cancelar no cambia nada y confirmar mueve y persiste', options, async (t) => {
  const { page, scheduled } = await openAgenda(t);
  await nextWeek(page);

  await reschedule(page).focus();
  await page.keyboard.press('Enter');
  await pickDate(page, '01/04/2027');
  // Un guardado que no debía ocurrir tarda en llegar: se espera a que la red quede quieta.
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1000);
  await step('Intro en la fecha no confirma', [true, SCHEDULED], async () => [await dialog(page).isVisible(), scheduled()]);
  await step('se ve la fecha nueva antes de confirmar', true, async () => (await dialog(page).getByRole('status').textContent())!.startsWith('Quedará:'));
  await capture(page, 'agenda-reprogramar');
  await dialog(page).getByRole('button', { name: 'Cancelar', exact: true }).focus();
  await page.keyboard.press('Enter');
  await step('el diálogo se cierra', false, async () => dialog(page).isVisible());
  await step('cancelar conserva la fecha', SCHEDULED, async () => scheduled());

  await reschedule(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await step('Escape cierra', false, async () => dialog(page).isVisible());
  await step('el foco vuelve al botón', 'Reprogramar Cierre de marzo', focused(page));

  await page.keyboard.press('Enter');
  await pickDate(page, '01/04/2027');
  await dialog(page).locator('button[type="submit"]').focus();
  await page.keyboard.press('Enter');
  await step('se guarda el jueves 1 de abril a la misma hora', '2027-04-01T14:00:00.000Z', async () => scheduled());
  await step('el diálogo se cierra al guardar', false, async () => dialog(page).isVisible());

  await page.reload();
  await reschedule(page).click();
  await step('recargar muestra la fecha nueva', true, async () => /1 de abr/.test((await dialog(page).textContent())!));
});

test('en una ventana estrecha la agenda cabe y se puede reprogramar con el dedo', options, async (t) => {
  const { page } = await openAgenda(t, { viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true });
  await page.goto(`${new URL(page.url()).origin}/${WEEK}`);
  await step('la pieza está a la vista', true, visible(reschedule(page)));
  await step('la página no se desborda a lo ancho', true, fits(page));
  await capture(page, 'agenda-movil');
  await reschedule(page).tap();
  await step('el diálogo cabe en la pantalla', true, async () => {
    const box = await dialog(page).boundingBox();
    return !!box && box.x >= 0 && box.x + box.width <= 375 && box.y >= 0 && box.y + box.height <= 760;
  });
  await capture(page, 'agenda-movil-reprogramar');
});
