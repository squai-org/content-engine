/**
 * Regresión de crear una pieza sin listas (#235): se crea con solo el tema aunque las sugerencias no carguen, y corregirla en su
 * detalle no borra una nota editorial guardada antes. Se ejecuta sola: `node --test tests/crear-sin-listas-navegador.test.ts`.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EDITORIAL_NOTES } from '../src/server/domain.ts';
import { capture, openApp, options, step } from './web-support.ts';

test('una pieza se crea con solo el tema, y corregirla conserva lo que ya no se pide', options, async (t) => {
  const { page, url, ctx } = await openApp(t, [], { hasTouch: true }, async (page, ctx) => {
    ctx.store.saveChannel('squai', 'instagram', { accountId: 'squai', username: 'squai', avatar: '', token: 'tok', expiresAt: null });
    for (const { id } of ctx.store.listHooks()) ctx.store.updateHook(id, { enabled: false });
    // Las sugerencias del perfil no cargan: no pueden impedir crear.
    await page.route('**/api/profiles/*/taxonomy', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No disponible"}' }));
  });
  page.setDefaultTimeout(15_000);
  const form = page.getByRole('dialog', { name: 'Nueva idea' });
  const create = async (title: string) => {
    await page.goto(`${url}/?vista=calendario`);
    await page.getByRole('button', { name: 'Nueva idea' }).click();
    await form.getByRole('textbox', { name: 'Idea', exact: true }).fill(title);
    await step('solo pide el tema, el mensaje y la fecha', ['Idea', 'Mensaje', 'Se publica el'], async () => form.getByRole('textbox').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).labels?.[0]?.textContent ?? field.getAttribute('aria-label') ?? '')));
    const [response] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith('/api/items') && response.request().method() === 'POST'),
      page.viewportSize()!.width < 500 ? form.getByRole('button', { name: 'Crear' }).tap() : form.getByRole('button', { name: 'Crear' }).press('Enter'),
    ]);
    assert.equal(response.status(), 201, await response.text());
    const item = await response.json();
    assert.deepEqual([item.title, item.status, item.active_channels.length], [title, 'idea', 1]);
    await step('queda abierta donde se escribió', true, () => page.getByRole('dialog', { name: title }).getByText('El texto se escribe al producirla.').isVisible());
    return item;
  };

  const plain = await create('Contar a mano');
  assert.deepEqual(EDITORIAL_NOTES.map((note) => plain[note]), EDITORIAL_NOTES.map(() => ''));
  await capture(page, '01-crear-claro');

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 844 });
  const { id } = await create('La bodega');
  await step('cabe en el teléfono', true, () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await capture(page, '02-crear-telefono-oscuro');

  ctx.store.updateItem(id, { hook: 'Una bodega que se cuenta sola' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${url}/?vista=revision`);
  await page.locator('button.card', { hasText: 'La bodega' }).click();
  const message = page.getByRole('dialog', { name: 'La bodega' }).getByRole('textbox', { name: 'Mensaje', exact: true });
  await message.fill('Nadie cuenta dos veces.');
  await message.blur();
  await step('se guarda al salir del campo, y el gancho de antes sigue', ['Nadie cuenta dos veces.', 'Una bodega que se cuenta sola'], async () => [ctx.store.getItem(id)!.message, ctx.store.getItem(id)!.hook]);
});
