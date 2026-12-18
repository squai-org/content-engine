import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { chromium, type Page } from 'playwright-core';
import { build } from 'vite';
import { createApp } from '../src/server/app.ts';
import { applyOperations, compileDocument, findLayer, type HtmlLayer, starterDocument, type TextLayer, type VisualTemplateState } from '../src/server/domain.ts';
import { headlessShell, login, setup } from './support.ts';

const shell = headlessShell();

/** El elemento de la capa `id` en la página del lienzo: su posición en el diseño y, si es un bloque, lo de adentro. */
/** La caja de la capa en el lienzo. Espera a que el iframe la pinte: al cambiar de pestaña se vuelve a montar. */
async function inCanvas(page: Page, id: string) {
  await page.waitForFunction((layer) => !!document.querySelector<HTMLIFrameElement>('.canvas-page')?.contentDocument?.querySelector(`[data-capa="${layer}"]`), id);
  return page.evaluate((layer) => {
    const frame = document.querySelector<HTMLIFrameElement>('.canvas-page');
    const element = frame?.contentDocument?.querySelector<HTMLElement>(`[data-capa="${layer}"]`);
    if (!element) return null;
    const inner = element.shadowRoot?.querySelector('p');
    const view = frame?.contentDocument?.defaultView as Window;
    return {
      left: element.offsetLeft,
      top: element.offsetTop,
      shadow: !!element.shadowRoot,
      inner: inner ? view.getComputedStyle(inner).color : null,
      /** Un `p` del bloque no está en el documento de la página: su CSS tampoco. */
      leaked: frame?.contentDocument?.querySelectorAll('p').length ?? -1,
    };
  }, id);
}

test(
  'abrir un post y un carrusel desde Templates, editar el código y un bloque HTML, y ver el lienzo al día',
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
    const draft = async (name: string) => {
      const response = await app.request(`/api/visual-templates/${name}?profile=squai`, { headers: { cookie } });
      return (await response.json()) as VisualTemplateState;
    };
    const files = world.ctx.workspace.profile('squai');
    const originals = { post: files.read('templates', 'afirmacion.html'), carousel: files.read('templates', 'carrusel-squai.html') };

    // Una conversión anterior no debe ocultar la plantilla que se usa en producción.
    world.ctx.store.createVisualTemplate('squai', 'carrusel-squai-visual', starterDocument('carrusel'), {
      template: 'carrusel-squai.html', html: originals.carousel!, imported_at: new Date().toISOString(),
      report: { native: [], opaque: [], attention: ['Se omitió el script.'] },
    });
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const browser = await chromium.launch({ executablePath: shell });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const outside: string[] = [];
      page.on('request', (request) => {
        const { hostname } = new URL(request.url());
        // Las fuentes de Google y la foto de muestra de las tarjetas de Templates las pedía la app desde antes.
        if (!['127.0.0.1', 'fonts.googleapis.com', 'fonts.gstatic.com', 'images.pexels.com'].includes(hostname) && !request.url().startsWith('data:')) outside.push(request.url());
      });
      page.on('dialog', (dialog) => void dialog.dismiss());
      const saved = () => page.getByRole('status').filter({ hasText: 'Borrador guardado' }).waitFor();

      await page.goto(base);
      await page.getByPlaceholder('Contraseña').fill('clave');
      await page.getByRole('button', { name: 'Entrar' }).click();
      await page.getByRole('button', { name: 'Calendario' }).first().waitFor();

      const importFrom = async (template: string) => {
        await page.getByRole('button', { name: 'Templates' }).first().click();
        await page.locator('.template-card').filter({ has: page.locator('b', { hasText: new RegExp(`^${template.replace('.html', '')}$`) }) }).click();
        await page.getByRole('region', { name: 'Importación' }).waitFor({ timeout: 5000 });
      };

      // Un post: sus campos pasan a capas nativas y el informe se ve antes de activar.
      await importFrom('afirmacion.html');
      const post = await draft('afirmacion-visual');
      assert.equal(post.active, null);
      assert.deepEqual(
        post.document.formats[0].variants[0].slides[0].layers.map((layer) => [layer.type, (layer as TextLayer).content]),
        [['text', { field: 'kicker' }], ['text', { field: 'title' }], ['text', { field: 'body' }]],
      );
      const report = page.getByRole('region', { name: 'Importación' });
      assert.match((await report.textContent()) ?? '', /Copia de afirmacion\.html\. 3 capas nativas, 0 bloques opacos, 1 puntos por revisar\./);
      await page.waitForFunction(() => document.querySelector<HTMLIFrameElement>('.canvas-page')?.contentDocument?.querySelectorAll('[data-capa]').length === 3);

      // El código del documento cambia el lienzo; un error conserva la última revisión válida y dice qué falló.
      await page.getByRole('tab', { name: 'Código' }).click();
      const source = page.getByRole('textbox', { name: 'Documento' });
      const written = JSON.parse(await source.inputValue());
      written.formats[0].variants[0].slides[0].layers[1].geometry.x = 200;
      await source.fill(JSON.stringify(written, null, 2));
      await page.getByRole('button', { name: 'Aplicar código' }).click();
      await saved();
      assert.equal(findLayer((await draft('afirmacion-visual')).document, 'title')?.layer.geometry.x, 200);
      const revision = (await draft('afirmacion-visual')).revision;

      written.formats[0].variants[0].slides[0].layers[1].style.size = 'enorme';
      await source.fill(JSON.stringify(written, null, 2));
      await page.getByRole('button', { name: 'Aplicar código' }).click();
      await page.getByText('Documento inválido: la capa title: el estilo: el tamaño debe ser un número entre 1 y 1000.').waitFor();
      await source.fill('{ "schema": 1, ');
      await page.getByRole('button', { name: 'Aplicar código' }).click();
      await page.getByText(/El documento no es JSON válido: .* El borrador sigue en su última revisión válida\./).waitFor();
      assert.equal((await draft('afirmacion-visual')).revision, revision);
      await page.getByRole('button', { name: 'Descartar cambios' }).click();
      assert.equal(JSON.parse(await source.inputValue()).formats[0].variants[0].slides[0].layers[1].geometry.x, 200);

      // Y al revés: lo que cambia el lienzo aparece en el código.
      await page.getByRole('tab', { name: 'Lienzo' }).click();
      assert.equal((await inCanvas(page, 'title'))?.left, 200);
      await report.getByRole('button', { name: 'Campo title' }).click();
      await page.getByRole('button', { name: 'Alinear: Izquierda' }).click();
      await saved();
      await page.getByRole('tab', { name: 'Código' }).click();
      assert.equal(JSON.parse(await source.inputValue()).formats[0].variants[0].slides[0].layers[1].geometry.x, 0);

      // Un bloque HTML: su CSS queda adentro, moverlo no cambia su código y lo que carga de afuera se rechaza.
      await page.getByRole('tab', { name: 'Lienzo' }).click();
      await page.getByRole('button', { name: 'Añadir bloque html' }).click();
      await saved();
      const id = (await draft('afirmacion-visual')).document.formats[0].variants[0].slides[0].layers.find((layer) => layer.type === 'html')?.id as string;
      await page.getByRole('textbox', { name: 'HTML de Bloque HTML' }).fill('<p class="dato">42 %</p>');
      await page.getByRole('textbox', { name: 'CSS de Bloque HTML' }).fill('p { color: rgb(255, 0, 0); } .capa { display: none; }');
      await page.getByRole('button', { name: 'Aplicar bloque' }).click();
      await saved();
      await page.waitForFunction((layer) => {
        const frame = document.querySelector<HTMLIFrameElement>('.canvas-page');
        return !!frame?.contentDocument?.querySelector(`[data-capa="${layer}"]`)?.shadowRoot?.querySelector('p.dato');
      }, id);
      const shown = await inCanvas(page, id);
      assert.deepEqual([shown?.shadow, shown?.inner, shown?.leaked], [true, 'rgb(255, 0, 0)', 0]);
      // El `.capa { display: none }` del bloque no alcanza a las capas de la página.
      assert.notEqual(await inCanvas(page, 'title'), null);
      assert.equal(await page.evaluate(() => {
        const frame = document.querySelector<HTMLIFrameElement>('.canvas-page');
        const title = frame?.contentDocument?.querySelector('[data-capa="title"]') as Element;
        return frame?.contentDocument?.defaultView?.getComputedStyle(title).display;
      }), 'block');
      const block = findLayer((await draft('afirmacion-visual')).document, id)?.layer as HtmlLayer;
      await page.getByRole('button', { name: 'Alinear: Abajo' }).click();
      await saved();
      const moved = findLayer((await draft('afirmacion-visual')).document, id)?.layer as HtmlLayer;
      assert.notDeepEqual(moved.geometry, block.geometry);
      assert.deepEqual([moved.html, moved.css], [block.html, block.css]);

      const before = (await draft('afirmacion-visual')).revision;
      await page.getByRole('textbox', { name: 'HTML de Bloque HTML' }).fill('<img src="https://tracker.example/pixel.png" alt="">');
      await page.getByRole('button', { name: 'Aplicar bloque' }).click();
      await page.getByText(`Documento inválido: la capa ${id}: el bloque: src solo admite una imagen en línea (data:image) o un recurso del perfil.`).waitFor();
      assert.equal((await draft('afirmacion-visual')).revision, before);

      // La tarjeta y el lienzo usan el HTML activo. Se mantienen los scripts, los SVG y la posición.
      await page.getByRole('button', { name: 'Descartar' }).first().click();
      await page.getByRole('button', { name: 'Volver' }).click();
      const card = page.locator('.template-card').filter({ has: page.locator('b', { hasText: /^carrusel-squai$/ }) });
      await card.waitFor({ timeout: 5000 });
      await card.frameLocator('iframe').locator('#background line').first().waitFor({ state: 'attached' });
      await card.click();
      const canvas = page.frameLocator('iframe[title="Lienzo del carrusel"]');
      await canvas.locator('#background line').first().waitFor({ state: 'attached' });
      const title = canvas.locator('h1');
      const fontSize = () => title.evaluate(async el => {
        await el.ownerDocument.fonts.ready;
        return getComputedStyle(el).fontSize;
      });
      const automatic = await fontSize();
      assert.ok(parseFloat(automatic) >= 56);
      await title.click();
      const size = page.getByLabel('Tamaño de letra (px)');
      await size.fill('44');
      await page.getByRole('button', { name: 'Aplicar cambios' }).click();
      await canvas.locator('h1[style*="44px"]').waitFor({ timeout: 3000 });
      assert.equal(await fontSize(), '44px');
      await size.fill('');
      await page.getByRole('button', { name: 'Aplicar cambios' }).click();
      await canvas.locator('h1[style*="44px"]').waitFor({ state: 'detached' });
      assert.equal(await fontSize(), automatic);
      await page.getByRole('button', { name: 'Lámina 2', exact: true }).click();
      await canvas.locator('#stepper circle').first().waitFor({ state: 'attached' });
      await canvas.locator('.sup').click();
      await page.getByRole('heading', { name: 'Campo body' }).waitFor();
      await page.getByLabel('Tamaño de letra (px)').fill('48');
      await page.getByRole('button', { name: 'Aplicar cambios' }).click();
      await canvas.locator('.sup[style*="48px"]').waitFor();
      assert.equal(await page.getByLabel('Tamaño de letra (px)').inputValue(), '48');
      await page.getByRole('tab', { name: 'Código' }).click();
      const htmlSource = page.getByRole('textbox', { name: 'HTML del carrusel' });
      const edited = await htmlSource.inputValue();
      assert.equal(edited.replace(/ style="[^"]*48px[^"]*"/, '').replace(/<style data-ce-font>[^<]+<\/style>/, ''), originals.carousel!.replaceAll('\r\n', '\n'));
      await page.getByRole('button', { name: 'Guardar borrador' }).click();
      await saved();
      await page.getByRole('button', { name: 'Volver' }).click();
      await card.click();
      await page.getByRole('tab', { name: 'Código' }).click();
      assert.equal(await htmlSource.inputValue(), edited);
      assert.equal((await draft('carrusel-squai-visual')).revision, 1);

      await page.getByRole('button', { name: 'Volver' }).click();
      await page.locator('.template-card').filter({ hasText: 'afirmacion' }).click();
      await page.getByRole('tab', { name: 'Código' }).click();
      assert.equal(JSON.parse(await source.inputValue()).formats[0].variants[0].slides[0].layers[1].geometry.x, 0);
      assert.equal((await draft('afirmacion-visual')).revision, before);
      assert.equal(world.ctx.store.listVisualTemplates('squai').length, 2);
      await page.getByRole('button', { name: 'Historial del original' }).click();
      await page.getByRole('dialog').waitFor();

      // Los originales siguen en Templates, sin cambios.
      assert.equal(files.read('templates', 'afirmacion.html'), originals.post);
      assert.equal(files.read('templates', 'carrusel-squai.html'), originals.carousel);
      assert.equal(claude, 0, 'importar o editar llamó a Claude');
      assert.deepEqual(outside, []);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      server.close();
    }
  },
);

test(
  'en la producción el bloque se pinta aislado y la página no pide nada a la red aunque algo se colara en su marcado',
  { skip: shell ? false : 'no hay headless shell de playwright', timeout: 60_000 },
  async () => {
    const block: HtmlLayer = {
      id: 'dato',
      type: 'html',
      name: 'Dato',
      geometry: { x: 100, y: 100, width: 400, height: 200, rotation: 0 },
      css: 'p { color: rgb(255, 0, 0); } .capa { display: none; }',
      html: [{ tag: 'p', attributes: {}, children: ['42 %'] }],
    };
    const design = applyOperations(starterDocument(), [{ op: 'create', parent: 'lamina-1', layer: block }]);
    // Lo que no pasaría la validación, puesto a mano en el HTML compilado: la política de la página lo frena igual.
    const html = compileDocument(design)
      .replace('{{tokens}}', ':root { --fondo: #ffffff; --texto: #111111; --fuente: Arial; }')
      .replace('{{title}}', 'Título')
      .replace('<p>42 %</p>', '<p>42 %</p><img src="https://tracker.example/pixel.png"><script>document.title = "script"</script>');
    const browser = await chromium.launch({ executablePath: shell });
    try {
      const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
      // Chromium anota la petición y la corta por la política antes de salir a la red.
      const reached: string[] = [];
      const blocked: string[] = [];
      page.on('requestfinished', (request) => reached.push(request.url()));
      page.on('requestfailed', (request) => blocked.push(`${request.url()} ${request.failure()?.errorText}`));
      await page.setContent(html, { waitUntil: 'load' });
      const seen = await page.evaluate(() => {
        const host = document.querySelector('[data-capa="dato"]');
        const inner = host?.shadowRoot?.querySelector('p');
        return {
          inner: inner ? getComputedStyle(inner).color : null,
          title: getComputedStyle(document.querySelector('[data-capa="titulo"]') as Element).display,
          ran: document.title === 'script',
        };
      });
      assert.deepEqual(seen, { inner: 'rgb(255, 0, 0)', title: 'block', ran: false });
      assert.deepEqual(reached.filter((url) => url.startsWith('http')), []);
      assert.deepEqual(blocked, ['https://tracker.example/pixel.png csp']);
    } finally {
      await browser.close();
    }
  },
);
