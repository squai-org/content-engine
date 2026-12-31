// Prueba el bundle real con una red simulada. Nunca contacta producción.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const root = process.argv[2] === '--root';
const base = root ? '' : '/v2';
const dir = root ? process.env.CE_TEST_WEB_DIR : 'dist/web';
assert(dir, 'Falta el directorio de la compilación de la raíz');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage();
  const paths = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const { pathname } = new URL(route.request().url());
    paths.push(pathname);
    if (pathname === base + '/') return route.fulfill({ contentType: 'text/html', body: await readFile(dir + '/index.html') });
    if (pathname.startsWith(base + '/assets/') && /^\/assets\/[\w.-]+$/.test(pathname.slice(base.length))) {
      return route.fulfill({ path: dir + pathname.slice(base.length) });
    }
    return route.fulfill({ status: 401, json: { error: 'No autorizado.' } });
  });
  await page.goto('https://contenido.test' + base + '/', { waitUntil: 'networkidle' });
  assert.deepEqual(paths.filter(p => root ? p.startsWith('/v2/') : !p.startsWith('/v2/')), []);
  assert(paths.includes(base + '/api/status'), 'La consulta de sesión debe usar la base pública');
  await page.locator('input[type=password]').fill('demo', { timeout: 5000 });
  await Promise.all([
    page.waitForRequest('https://contenido.test' + base + '/api/login', { timeout: 5000 }),
    page.locator('input[type=password]').press('Enter'),
  ]);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
