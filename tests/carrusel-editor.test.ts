import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { createApp } from '../src/server/app.ts';
import { fieldsOf, slidesOf, type VisualTemplateState } from '../src/server/domain.ts';
import { headlessShell, login, setup } from './support.ts';

const shell = headlessShell();

test(
  'el editor de carrusel declara campos, duplica láminas, crea un componente y avisa desbordes y faltantes sin recortar',
  { skip: shell ? false : 'no hay headless shell de playwright', timeout: 180_000 },
  async () => {
    const web = mkdtempSync(join(tmpdir(), 'ce-web-'));
    await build({ configFile: resolve('vite.config.ts'), logLevel: 'error', build: { outDir: web, emptyOutDir: true } });
    let claude = 0;
    const world = setup(
      async () => {
        claude++;
        return {};
      },
      { PUBLIC_URL: 'http://127.0.0.1' },
    );
    const app = createApp({ ...world.ctx, config: { ...world.ctx.config, webDir: web } });
    const cookie = await login(app);
    const draft = async () => {
      const response = await app.request('/api/visual-templates/mi-carrusel?profile=squai', { headers: { cookie } });
      return (await response.json()) as VisualTemplateState;
    };
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const browser = await chromium.launch({ executablePath: shell });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const answers = ['Sello'];
      page.on('dialog', (dialog) => void (dialog.type() === 'prompt' ? dialog.accept(answers.shift()) : dialog.accept()));
      const saved = () => page.getByRole('status').filter({ hasText: 'Borrador guardado' }).waitFor();
      const strip = () => page.getByRole('navigation', { name: 'Láminas' }).getByRole('button').allTextContents();

      await page.goto(base);
      await page.getByPlaceholder('Contraseña').fill('clave');
      await page.getByRole('button', { name: 'Entrar' }).click();
      await page.getByRole('button', { name: 'Calendario' }).first().waitFor();
      await page.getByRole('button', { name: 'Templates' }).first().click();
      assert.equal(await page.getByRole('button', { name: /Nueva plantilla visual|Nuevo carrusel visual/ }).count(), 0);
      await page.getByRole('button', { name: 'Nuevo', exact: true }).click();
      await page.getByRole('dialog').getByLabel('Nombre').fill('mi-carrusel');
      await page.getByLabel('Formato').selectOption('carrusel');
      await page.getByRole('button', { name: 'Crear plantilla' }).click();
      await page.locator('.canvas-page').waitFor();
      assert.deepEqual(await strip(), ['1. Portada', '2. Desarrollo', '3. Cierre']);

      // Un campo propio obligatorio, que la lámina de cierre muestra en lugar de su nota.
      await page.getByLabel('Nombre del campo nuevo').fill('Llamada a la acción');
      await page.getByLabel('Tipo del campo nuevo').selectOption('cta');
      await page.getByRole('button', { name: 'Añadir campo' }).click();
      await saved();
      await page.getByLabel('Obligatorio: Llamada a la acción').check();
      await saved();
      assert.deepEqual(
        fieldsOf((await draft()).document).find((field) => field.name === 'Llamada a la acción'),
        { id: 'llamada_a_la_accion', name: 'Llamada a la acción', kind: 'cta', required: true },
      );
      await page.getByText('El campo obligatorio «Llamada a la acción» no aparece en ninguna lámina.').waitFor();
      await page.getByRole('button', { name: '3. Cierre' }).click();
      await page.getByRole('button', { name: /Texto Nota/ }).click();
      await page.getByLabel('Contenido', { exact: true }).selectOption('llamada_a_la_accion');
      await saved();

      // Duplicar el desarrollo deja otra lámina con su propio diseño, y se puede mover.
      await page.getByRole('button', { name: '2. Desarrollo' }).click();
      await page.getByRole('button', { name: 'Duplicar lámina' }).click();
      await saved();
      assert.deepEqual(await strip(), ['1. Portada', '2. Desarrollo', '3. Desarrollo', '4. Cierre']);
      const slides = slidesOf((await draft()).document);
      assert.equal(new Set(slides.flatMap((slide) => slide.layers.map((layer) => layer.id))).size, 8);

      // El título de la portada pasa a ser un componente con su primera instancia en el mismo lugar.
      await page.getByRole('button', { name: '1. Portada' }).click();
      await page.getByRole('button', { name: /Texto Título/ }).click();
      await page.getByRole('button', { name: 'Crear componente' }).click();
      await saved();
      await page.getByRole('heading', { name: 'Instancia de «Sello»' }).waitFor();
      const doc = (await draft()).document;
      assert.equal(doc.components?.[0].name, 'Sello');
      assert.ok(slidesOf(doc)[0].layers.some((layer) => layer.type === "instance" && layer.component === doc.components?.[0].id));
      assert.deepEqual((await strip()).at(-1), '◇ Sello');

      // Vista previa: textos extensos se avisan como desborde, con la opción de agrandar la caja.
      await page.getByRole('tab', { name: 'Vista previa' }).click();
      await page.getByLabel('Contenido de la vista previa').selectOption('extenso');
      const overflow = page.getByRole('alert').filter({ hasText: 'no cabe' }).first();
      await overflow.waitFor();
      const count = await page.getByRole('alert').filter({ hasText: 'no cabe' }).count();
      await overflow.getByRole('button', { name: 'Agrandar la caja' }).click();
      await saved();
      await page.waitForFunction((before) => document.querySelectorAll('[role="alert"]').length < before, count);

      // Sin datos, cada lámina dice qué obligatorio le falta.
      await page.getByLabel('Contenido de la vista previa').selectOption('vacio');
      await page.getByRole('figure', { name: 'Lámina 4 · Cierre' }).getByText('Falta: Título, Llamada a la acción.').waitFor();
      await page.getByRole('figure', { name: 'Lámina 2 · Desarrollo' }).getByText('Falta: Título.').waitFor();

      assert.equal(claude, 0, 'el editor llamó a Claude');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      server.close();
    }
  },
);
