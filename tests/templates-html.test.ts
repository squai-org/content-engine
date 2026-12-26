import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { createApp } from '../src/server/app.ts';
import { headlessShell, setup } from './support.ts';

const shell = headlessShell();

test('Templates abre el HTML original de foto y carrusel en Diseño y Código sin convertir ni guardar al abrir', {
  skip: shell ? false : 'no hay headless shell de playwright', timeout: 180_000,
}, async () => {
  const webDir = mkdtempSync(join(tmpdir(), 'ce-web-'));
  await build({ configFile: resolve('vite.config.ts'), logLevel: 'error', build: { outDir: webDir, emptyOutDir: true } });
  const { ctx } = setup(async () => { throw new Error('No corresponde llamar a Claude'); }, { PUBLIC_URL: 'http://127.0.0.1' });
  const files = ctx.workspace.profile('squai');
  const templates = ['post-foto-squai.html', 'carrusel-squai.html'];
  for (const name of templates) {
    if (!files.read('templates', name)) files.write('templates', name, readFileSync(join('tests/fixtures/workspace/templates', name), 'utf8'), 'archivos');
  }
  const app = createApp({ ...ctx, config: { ...ctx.config, webDir } });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const browser = await chromium.launch({ executablePath: shell });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
    await page.goto('http://127.0.0.1:' + (server.address() as AddressInfo).port);
    await page.getByPlaceholder('Contraseña').fill('clave');
    await button('Entrar').click();
    await button('Calendario').waitFor();
    const unexpected: string[] = [];
    page.on('request', request => {
      const { pathname } = new URL(request.url());
      if (/^\/api\/(visual-templates|carousels|brand)\b/.test(pathname) ||
          (pathname.startsWith('/api/files/templates?profile=squai') && request.method() !== 'GET')) unexpected.push(pathname);
    });
    await button('Biblioteca').click();
    await button('Mantenimiento').click();
    await page.getByRole('tab', { name: 'Templates', exact: true }).click();
    for (const name of templates) {
      const original = files.read('templates', name)!;
      const history = files.versions('templates', name);
      await page.locator('.template-card').filter({ hasText: name.replace('.html', '') }).click();
      await page.locator('.template-preview iframe').first().waitFor();
      if (name.startsWith('carrusel')) {
        await page.frameLocator('.template-preview iframe').first().locator('#background line').first().waitFor({ state: 'attached' });
        assert.ok(await page.locator('.template-preview iframe').count() > 1);
      } else {
        assert.ok(original.includes('{{image}}'));
      }
      await page.getByRole('tab', { name: 'Código' }).click();
      assert.equal(await page.locator('.template-work textarea').inputValue(), original.replaceAll('\r\n', '\n'));
      assert.ok(await button('Guardar').isDisabled());
      await button('Volver').click();
      assert.equal(files.read('templates', name), original);
      assert.deepEqual(files.versions('templates', name), history);
    }
    assert.deepEqual(unexpected, []);
  } finally {
    await browser.close();
    server.close();
  }
});
