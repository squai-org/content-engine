/** El informe del copy (#294) en el visor y al programar: qué se comprobó, qué no y qué impide confirmar. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Locator } from 'playwright-core';
import { draftOf, keep, toneChecks } from '../src/server/copy-review.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { linkedinAccount } from './support.ts';
import { appTheme, capture, openApp, openPiece, options, step } from './web-support.ts';

/** Cada comprobación como la lee la persona: el aspecto y su estado. */
const checks = async (report: Locator) =>
  (await report.locator('.sq-informe-estado').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim());

test('El visor separa lo comprobado de lo que nadie comprobó, y un copy que no cabe no se puede confirmar', options, async (t) => {
  let id = '';
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
    ctx.workspace.files('squai').write('bases', 'ficha.md', '# Ficha\n\nEl 40 % de los equipos espera.', 'archivos');
    id = lifecycle.createText(ctx, { title: 'Menos esperas', profile_id: 'squai' }, [{ profile_id: 'squai', network: 'linkedin' }], {
      copy: 'El 40 % de los equipos espera. Ahorra 35 horas.', first_comment: '', figures: [{ text: '40 %', source: 'ficha.md' }],
    }, 'encargo').id;
    const [publication] = ctx.store.listPublications(id);
    const { reading, documents } = draftOf(ctx, ctx.store.getItem(id)!, publication);
    keep(ctx, id, publication, { reading, tone: toneChecks(publication, documents, []) });
  });
  page.setDefaultTimeout(10_000);
  const report = page.getByRole('region', { name: 'Comprobaciones' });
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await openPiece(page, id);
  await step('cada comprobación dice su estado', ['Largo Comprobado', 'Cifras Comprobado', 'Cifras Sin comprobar', 'Tono Sin observaciones'], () => checks(report));
  assert.match(await report.innerText(), /No prueba que el dato sea cierto/);
  assert.match(await report.innerText(), /«35»/);
  assert.doesNotMatch(await report.innerText(), /todas las cifras/i);

  // Con el teclado se abre qué documentos se consultaron.
  const documents = report.getByRole('button', { name: 'Documentos consultados' });
  assert.ok((await documents.boundingBox())!.height >= 44);
  await documents.focus();
  await step('el foco es el del kit', true, () => documents.evaluate((node) => node.matches(':focus-visible') && getComputedStyle(node).boxShadow !== 'none'));
  await page.keyboard.press('Enter');
  assert.equal(await documents.getAttribute('aria-expanded'), 'true');
  await report.getByText(/^ficha\.md · versión [0-9a-f]{7}$/).waitFor();
  await capture(page, '294-01-visor-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('en oscuro también se lee', 'oscuro', appTheme(page));
  await capture(page, '294-02-visor-oscuro');

  // Al confirmar se avisa en una línea de lo que falta por comprobar; el informe entero se queda en el visor.
  await page.getByRole('button', { name: 'Programar…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Aprobar y programar' });
  await dialog.getByText('LinkedIn: nadie declaró de dónde salen «35».').waitFor();
  assert.equal(await dialog.getByRole('region', { name: 'Comprobaciones' }).count(), 0);
  await page.keyboard.press('Escape');

  // Al cambiar el texto, el informe es el del texto nuevo; si no cabe, lo dice y no se confirma.
  lifecycle.editPublication(ctx, id, 'squai', 'linkedin', { copy: 'a'.repeat(3001) });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await step('el largo impide confirmar', ['Largo Impide confirmar', 'Cifras Sin comprobar', 'Tono Sin comprobar'], () => checks(report));
  await step('en el teléfono no se desborda, y sin un juicio no nombra documentos', [true, true], async () => [
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    await documents.count() === 0,
  ]);
  await report.scrollIntoViewIfNeeded();
  await capture(page, '294-03-telefono');
  await page.getByRole('button', { name: 'Programar…' }).click();
  await dialog.getByText(/supera el límite de LinkedIn/).first().waitFor();
  assert.equal(ctx.store.getItem(id)?.status, 'revision');
});
