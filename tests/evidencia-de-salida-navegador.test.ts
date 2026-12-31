/** La revisión de los archivos que salen (#295): solo en Detalles avanzados y con el agente `critico` encendido. Un archivo dañado se dice al programar. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Locator } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { slidesRenderer } from '../src/server/render.ts';
import { headlessShell, linkedinAccount, produceNew, proposal } from './support.ts';
import { appTheme, capture, openApp, openPiece, options, step } from './web-support.ts';

const CRITIC = '.claude/agents/critico.md';
const checks = async (report: Locator) =>
  (await report.locator('.sq-informe-estado').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim());

test('Detalles avanzados separa lo medido, lo visto y lo declarado de cada archivo, y uno dañado no se puede confirmar', options, async (t) => {
  let id = '';
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    ctx.renderSlides = slidesRenderer(headlessShell());
    ctx.executor = async (input: ExecutorInput) => {
      if (!input.writable) return structuredClone(proposal);
      proposal.slides.forEach(({ kicker, title, body }, index) => writeFileSync(join(input.writable!, `lamina-${index + 1}.html`),
        `<!doctype html><html><body style="margin:0;background:#123;color:#fff;font:60px sans-serif"><p>${kicker}</p><h1>${title.replace(/\[\[|\]\]/g, '')}</h1><p>${body}</p></body></html>`));
      const server = input.servers?.find(({ name }) => name === 'laminas') as { url: string; headers: Record<string, string> };
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ver', arguments: { laminas: [1, 2] } } });
      await (await fetch(server.url, { method: 'POST', headers: { ...server.headers, 'content-type': 'application/json' }, body })).json();
      return { revision: 'Subí el contraste de la segunda.' };
    };
    const item = await produceNew(ctx, lifecycle.create(ctx, { title: 'Una idea', format: 'carrusel', profile_id: 'squai' }).id);
    assert.equal(item.status, 'revision', item.error ?? '');
    id = item.id;
    ctx.store.saveChannel('squai', 'instagram', linkedinAccount(ctx.now()));
  });
  page.setDefaultTimeout(15_000);
  const report = page.getByRole('region', { name: 'Revisión del archivo' });
  const fold = report.getByRole('button', { name: 'Revisión del archivo' });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await openPiece(page, id);
  const advanced = page.getByRole('button', { name: 'Detalles avanzados' });
  await advanced.click();
  await page.getByRole('button', { name: 'Historial' }).waitFor();
  await step('con el crítico apagado no se ve', 0, () => page.getByText('Revisión del archivo').count());
  const critic = join(ctx.workspace.root, CRITIC);
  writeFileSync(critic, INITIAL_FILES[CRITIC].replace('enabled: false', 'enabled: true'));
  await page.reload();
  await advanced.waitFor();
  await step('encendido, está dentro de Detalles avanzados y no fuera', false, () => fold.isVisible());
  await advanced.click();
  const expected = ['Archivo Comprobado', 'Imagen Sin comprobar', 'Aspecto visual Declarado', 'Aspecto visual Sin comprobar'];
  await step('viene plegada', 'false', () => fold.getAttribute('aria-expanded'));
  await fold.focus();
  await page.keyboard.press('Enter');
  await step('cada comprobación dice su estado', expected, () => checks(report));
  assert.match(await report.innerText(), /Vio las láminas 1 y 2 de 4\. No consta que viera las láminas 3 y 4\./);
  await report.scrollIntoViewIfNeeded();
  await capture(page, '295-01-visor-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('en oscuro también se lee', 'oscuro', appTheme(page));
  await capture(page, '295-02-visor-oscuro');
  await page.setViewportSize({ width: 900, height: 800 });
  await step('en intermedio no se desborda', true, fits);
  await report.scrollIntoViewIfNeeded();
  await capture(page, '295-02-visor-intermedio');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Con el teclado se llega a programar, y ahí no hay nada de esto.
  const schedule = page.getByRole('button', { name: 'Programar…' });
  await schedule.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Aprobar y programar' });
  await dialog.getByRole('button', { name: 'Fecha' }).or(dialog.getByLabel('Fecha')).first().waitFor();
  await step('al programar no se ve la revisión', 0, () => dialog.getByText('Revisión del archivo').count());
  await capture(page, '295-02-programar');
  await page.keyboard.press('Escape');

  // El mismo nombre con bytes que no se abren: no se confirma, y en el teléfono se lee sin desbordar.
  const [asset] = ctx.store.getItem(id)!.assets;
  const { imageSize } = ctx.media;
  const damaged = mediaFolder(ctx.config).path(asset);
  ctx.media.imageSize = async (path) => (path === damaged ? null : imageSize(path));
  writeFileSync(damaged, 'a medias');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await schedule.click();
  await dialog.getByText('La lámina 1 no se puede abrir: pide un cambio para volver a hacerla.', { exact: true }).waitFor();
  await capture(page, '295-03-telefono-programar');
  await page.keyboard.press('Escape');
  await page.reload();
  await advanced.click();
  await fold.click();
  await step('la revisión dice qué lo impide', 'Archivo Impide confirmar', async () => (await checks(report))[0]);
  await step('no se desborda', true, fits);
  await report.scrollIntoViewIfNeeded();
  await capture(page, '295-04-telefono-visor');
  assert.equal(ctx.store.getItem(id)?.status, 'revision');
});
