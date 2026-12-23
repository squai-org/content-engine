// Prueba el bundle real con una red simulada. Nunca contacta producción.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage();
  const paths = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const { pathname } = new URL(route.request().url());
    paths.push(pathname);
    if (pathname === '/v2/') return route.fulfill({ contentType: 'text/html', body: await readFile('dist/web/index.html') });
    if (/^\/v2\/assets\/[\w.-]+$/.test(pathname)) return route.fulfill({ path: 'dist/web/' + pathname.slice(4) });
    return route.fulfill({ status: 401, json: { error: 'No autorizado.' } });
  });
  await page.goto('https://contenido.test/v2/', { waitUntil: 'networkidle' });
  assert.deepEqual(paths.filter(p => !p.startsWith('/v2/')), []);
  assert(paths.includes('/v2/api/status'), 'La consulta de sesión debe usar /v2/api');
  await page.locator('input[type=password]').fill('demo', { timeout: 5000 });
  await Promise.all([
    page.waitForRequest('https://contenido.test/v2/api/login', { timeout: 5000 }),
    page.locator('input[type=password]').press('Enter'),
  ]);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
