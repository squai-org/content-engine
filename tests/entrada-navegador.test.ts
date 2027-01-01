/** La entrada se ve sin esperar el código de la app, que pesa varias veces más. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp, options } from './web-support.ts';

test('la contraseña se puede escribir antes de que baje la app', options, async (t) => {
  const { session, url } = await openApp(t, [], { viewport: { width: 390, height: 844 } });
  await session.clearCookies();
  const page = await session.newPage();
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const asked: string[] = [];
  page.on('request', (request) => asked.push(new URL(request.url()).pathname));
  await page.route(/\/assets\/App-.*\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(url, { waitUntil: 'commit' });
  // La entrada no espera a la app.
  const field = page.getByPlaceholder('Contraseña');
  await field.fill('clave');
  assert.equal(asked.filter((path) => path === '/api/status').length, 1);
  release();
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByRole('button', { name: 'Mostrar el menú' }).waitFor();
  // Con la sesión abierta, lo que preguntó la página le sirve a la app.
  asked.length = 0;
  await page.reload();
  await page.getByRole('button', { name: 'Mostrar el menú' }).waitFor();
  assert.equal(asked.filter((path) => path === '/api/status').length, 1);
});
