/**
 * Regresión del formulario de piezas sin listas (#235): se crea con solo el tema aunque las sugerencias no carguen, y lo que se escribe
 * fuera de ellas sigue al volver a abrir la pieza. Se ejecuta sola: `node --test tests/crear-sin-listas-navegador.test.ts`.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { EDITORIAL_NOTES } from '../src/server/domain.ts';
import { openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = (page: Page, name: string) => captures && page.screenshot({ path: join(captures, `${name}.png`), fullPage: true });

const LABELS = ['Pilar', 'Servicio', 'Etapa', 'CTA', 'Gancho', 'Situación'];

test('una pieza se crea con solo el tema, y un gancho que no está en ninguna lista se conserva', options, async (t) => {
  const { page, url, ctx } = await openApp(t, [], {}, async (page, ctx) => {
    ctx.store.saveChannel('squai', 'instagram', { accountId: 'squai', username: 'squai', avatar: '', token: 'tok', expiresAt: null });
    for (const { id } of ctx.store.listHooks()) ctx.store.updateHook(id, { enabled: false });
    // Las sugerencias del perfil no cargan: no pueden impedir crear.
    await page.route('**/api/profiles/*/taxonomy', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No disponible"}' }));
  });
  page.setDefaultTimeout(15_000);
  const form = page.getByRole('dialog');
  const field = (label: string) => form.getByLabel(label, { exact: true });
  const itemOf = (title: string) => ctx.store.listItems().find((item) => item.title === title);
  const create = async (title: string, fill: () => Promise<unknown> = async () => {}) => {
    await page.goto(`${url}/?vista=calendario`);
    await page.getByRole('button', { name: 'Nueva idea' }).click();
    await form.getByPlaceholder('De qué trata la pieza').fill(title);
    await fill();
    await form.getByRole('button', { name: 'Crear idea' }).focus();
    await page.keyboard.press('Enter');
    await step(`«${title}» queda creada`, true, async () => Boolean(itemOf(title)));
  };

  await create('Contar a mano', async () => {
    await step('los seis campos se anuncian como opcionales', LABELS.map(() => 'Opcional'), () =>
      Promise.all(LABELS.map(async (label) => (await field(label).getAttribute('placeholder')) ?? '')));
    await shot(page, '01-crear-claro');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 390, height: 844 });
    await step('cabe en el teléfono', true, () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await shot(page, '02-crear-telefono-oscuro');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: 'light' });
  });
  const plain = itemOf('Contar a mano');
  assert.ok(plain);
  assert.deepEqual(EDITORIAL_NOTES.map((note) => plain[note]), EDITORIAL_NOTES.map(() => ''));

  await create('La bodega', () => field('Gancho').fill('Una bodega que se cuenta sola'));
  const kept = itemOf('La bodega');
  assert.ok(kept);
  await page.goto(`${url}/?vista=revision`);
  await page.locator('button.card', { hasText: 'La bodega' }).click();
  await step('el gancho sigue ahí al volver a abrirla', 'Una bodega que se cuenta sola', () => field('Gancho').inputValue());
  await shot(page, '03-gancho-propio');
});
