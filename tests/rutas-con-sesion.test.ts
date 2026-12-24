import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server/app.ts';
import { proposal, setup } from './support.ts';

/** Las únicas rutas de la API que responden sin sesión. */
const PUBLIC = ['GET /api/health', 'POST /api/login', 'POST /api/logout'];

test('toda ruta de la API pide sesión, también las que registra cada archivo de routes/', async () => {
  const app = createApp(setup(async () => proposal).ctx);
  const routes = app.routes.filter(({ method, path }) => method !== 'ALL' && path.startsWith('/api/'));
  assert.ok(routes.some(({ path }) => path === '/api/profiles/:id'));
  for (const { method, path } of routes) {
    if (PUBLIC.includes(`${method} ${path}`)) continue;
    const response = await app.request(path.replace(/:\w+(\{[^}]*\})?/g, 'x'), { method });
    assert.equal(response.status, 401, `${method} ${path} responde sin sesión`);
  }
});
