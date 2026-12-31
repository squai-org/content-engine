/**
 * Las pantallas que mostraban las listas editoriales, después de retirarlas (#236): Perfiles, Automatización, las plantillas y
 * Analítica. Se ejecuta sola: `node --test tests/retiro-de-listas-navegador.test.ts`. Con `CE_CAPTURAS=<carpeta>` deja
 * capturas para revisar la interfaz. Es evidencia para #230.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { Insights, InsightsView, Performance, PerformanceGroup } from '../src/server/domain.ts';
import { capture, openApp, options, step } from './web-support.ts';

const ACCOUNT = { accountId: 'squai', username: 'squai', avatar: '', token: 'tok', expiresAt: null };
const FIELDS = ['Piezas por semana', 'Máximo de piezas', 'Títulos recientes', 'Huecos por pieza', 'Días del rendimiento', 'Mejores y peores', 'Muestra mínima', 'Días del informe'];
const fits = (page: Page) => () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('un perfil muestra su planificación y no sus listas, y cada cambio se guarda', options, async (t) => {
  const { page, url, ctx } = await openApp(t);
  page.setDefaultTimeout(15_000);
  const planning = () => ctx.store.getPlanning('squai');
  await page.goto(`${url}/?vista=perfiles&perfil=squai`);
  await step('no hay pestaña de listas', ['Ficha', 'Estrategia', 'Canales', 'Planificación', 'Templates', 'Recursos', 'Aprendizajes'], () => page.getByRole('tab').allTextContents());
  await page.getByRole('tab', { name: 'Planificación' }).click();
  const main = page.getByRole('main');
  await step('sus secciones', ['Piezas', 'Rendimiento e informe', 'Horarios de publicación'], () => main.getByRole('heading', { level: 3 }).allTextContents());
  await step('sus números', FIELDS, () => main.getByRole('spinbutton').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).labels?.[0]?.textContent ?? '')));
  await step('sin las listas', 0, () => main.getByText(/taxonom|pilar|gancho|embudo|llamados? a la acción/i).count());
  await step('sin listas nativas', 0, () => main.locator('select').count());
  await capture(page, 'planificacion-claro');

  // Los números se guardan al sumar, al restar y al salir del campo.
  const pieces = planning().pieces;
  await page.getByRole('button', { name: 'Sumar 1: Piezas por semana' }).click();
  await step('sumar guarda', pieces + 1, async () => planning().pieces);
  await page.getByRole('button', { name: 'Restar 1: Piezas por semana' }).click();
  await step('restar guarda', pieces, async () => planning().pieces);
  const titles = main.getByRole('spinbutton', { name: 'Títulos recientes' });
  await titles.fill('12');
  await titles.press('Enter');
  await step('Enter guarda', 12, async () => planning().recent_titles);
  await step('y lo dice', true, () => main.getByText('Guardado').last().isVisible());

  // Un valor inválido se explica en su campo y no se guarda.
  await titles.fill('0');
  await titles.blur();
  await step('el error está en el campo', 'Escribe un número entero desde 1.', () => main.getByRole('alert').textContent());
  assert.equal(planning().recent_titles, 12);
  await titles.fill('9');
  await titles.blur();
  await step('corregirlo guarda y quita el error', [9, 0], async () => [planning().recent_titles, await main.getByRole('alert').count()]);

  // Los horarios se agregan y se quitan también con el teclado; uno repetido no se agrega.
  const slots = planning().slots;
  await main.getByRole('button', { name: /^Día:/ }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await step('elige el día', 'Día: Domingo', async () => main.getByRole('button', { name: /^Día:/ }).getAttribute('aria-label'));
  const add = page.getByRole('button', { name: 'Agregar horario' });
  await add.focus();
  await page.keyboard.press('Enter');
  await step('agrega el horario', slots.length + 1, async () => planning().slots.length);
  await step('y lo muestra', true, () => main.getByText('Domingo, 12:00', { exact: true }).isVisible());
  await step('el mismo no se repite', [true, 'Ese horario ya está en la lista.'], async () => [await add.isDisabled(), await main.getByRole('status').last().textContent()]);
  await capture(page, 'planificacion-horario');
  await page.getByRole('button', { name: 'Quitar Domingo, 12:00' }).press('Enter');
  await step('lo quita', slots, async () => planning().slots);

  await page.reload();
  await page.getByRole('tab', { name: 'Planificación' }).click();
  await step('sigue al recargar', '9', () => main.getByRole('spinbutton', { name: 'Títulos recientes' }).inputValue());
});

test('un cambio que el servidor no guarda se dice en su lugar y no se pierde lo escrito', options, async (t) => {
  const { page, url, ctx } = await openApp(t);
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}/?vista=perfiles&perfil=squai`);
  await page.getByRole('tab', { name: 'Planificación' }).click();
  const field = page.getByRole('spinbutton', { name: 'Días del informe' });
  await field.waitFor();
  const saved = ctx.store.getPlanning('squai');
  await page.route('**/api/profiles/squai/planning', (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No se pudo guardar."}' }) : route.continue()));
  await field.fill('21');
  await field.blur();
  await step('el campo dice por qué', 'No se pudo guardar.', () => page.getByRole('main').getByRole('alert').textContent());
  assert.equal(await field.inputValue(), '21');
  assert.deepEqual(ctx.store.getPlanning('squai'), saved);
  await page.unroute('**/api/profiles/squai/planning');
  await field.focus();
  await field.blur();
  await step('al volver a intentarlo se guarda', 21, async () => ctx.store.getPlanning('squai').report_days);
});

test('en el teléfono y en oscuro la planificación cabe, y Automatización usa la misma', options, async (t) => {
  const { page, url, ctx } = await openApp(t, [], { hasTouch: true, colorScheme: 'dark' }, async (_page, ctx) => ctx.store.saveChannel('squai', 'instagram', ACCOUNT));
  page.setDefaultTimeout(15_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${url}/?vista=perfiles&perfil=squai`);
  await page.getByRole('tab', { name: 'Planificación' }).click();
  const add = page.getByRole('button', { name: 'Agregar horario' });
  await add.scrollIntoViewIfNeeded();
  await step('no se desborda a lo ancho', true, fits(page));
  await step('se llega al final', true, () => add.isVisible());
  await step('los botones se tocan bien', true, async () => {
    const box = await page.getByRole('button', { name: 'Sumar 1: Días del informe' }).boundingBox();
    return !!box && box.width >= 44 && box.height >= 44;
  });
  await capture(page, 'planificacion-telefono-oscuro');

  await page.goto(`${url}/?vista=automatizacion`);
  const main = page.getByRole('main');
  await step('Automatización la muestra por perfil', true, () => main.getByRole('heading', { name: 'Planner de Squai' }).isVisible());
  await step('sin las listas ni selectores del sistema', [0, 0], async () => [await main.getByText(/taxonom/i).count(), await main.locator('select').count()]);
  await step('cabe', true, fits(page));
  const before = ctx.store.getPlanning('squai').performance_days;
  await main.getByRole('button', { name: 'Sumar 1: Días del rendimiento' }).click();
  await step('y guarda', before + 1, async () => ctx.store.getPlanning('squai').performance_days);
  await capture(page, 'automatizacion-telefono-oscuro');
});

test('las plantillas se muestran con los servicios que salen de las fichas', options, async (t) => {
  const asked: string[] = [];
  const { page, url } = await openApp(t, [], {}, async (page, ctx) => {
    const files = ctx.workspace.profile('squai');
    for (const name of files.list('servicios')) files.remove('servicios', name);
    files.write('servicios', 'asesoria.md', '# Asesoría\n', 'archivos');
    files.write('servicios', 'taller.md', '# Taller\n', 'archivos');
    page.on('request', (request) => {
      if (request.url().endsWith('/api/templates/preview')) asked.push((request.postDataJSON() as { service: string }).service);
    });
  });
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}/?vista=perfiles&perfil=squai`);
  await page.getByRole('tab', { name: 'Templates' }).click();
  await page.getByRole('button', { name: 'Servicio: Asesoría' }).click();
  await step('los del perfil', ['Asesoría', 'Taller'], () => page.getByRole('listbox', { name: 'Servicio' }).getByRole('option').allTextContents());
  await page.getByRole('option', { name: 'Taller' }).click();
  await step('la muestra se pide con el elegido', 'Taller', async () => asked.at(-1)!);
  await capture(page, 'plantillas-servicio');
});

test('Analítica conserva cómo se clasificó el histórico y no inventa lo que nadie anotó', options, async (t) => {
  const group = (value: string, conversions: number | null): PerformanceGroup => ({ value, pieces: 1, interactions: 10, saves_shares: 10, reach: 100, conversions });
  const performance: Performance = {
    days: 30, pieces: 2, best: [], worst: [], totals: { reach: 200, saved: 20, shares: 0 }, unmeasured: 0, conversions: { total: 0, pieces: 1 }, warning: '',
    groups: { hook: [group('', null)], situation: [group('', null)], pillar: [group('Bodegas honestas', 0), group('', null)], format: [group('post', 0)], cta: [group('', null)] },
  };
  const insights: Insights = { fetchedAt: 0, username: 'squai', followers: 10, mediaCount: 0, media: [], warning: '' };
  const { page, url } = await openApp(t, [], {}, async (page, ctx) => {
    ctx.store.saveChannel('squai', 'instagram', ACCOUNT);
    await page.route('**/api/insights?*', (route) => route.fulfill({ json: { ...insights, performance } satisfies InsightsView }));
  });
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}/?vista=analitica`);
  const main = page.getByRole('main');
  const card = (title: string) => main.locator('.result-card').filter({ has: page.getByText(title, { exact: true }) });
  await step('el pilar del histórico, con su cero registrado', true, async () => /Bodegas honestas.*0 conversiones/.test((await card('Pilar').textContent()) ?? ''));
  await step('lo que no se anotó no cuenta como cero', 1, async () => ((await card('Pilar').textContent()) ?? '').match(/conversiones/g)?.length ?? 0);
  await step('una nota que nadie usó no se compara', [0, 0, 0], () => Promise.all(['Gancho', 'Situación', 'CTA'].map((title) => card(title).count())));
  await step('el canal se elige con el control de la app', [1, 0], async () => [await main.getByRole('button', { name: 'Canal: squai · instagram · squai' }).count(), await main.locator('select').count()]);
  await capture(page, 'analitica-historico');
});
