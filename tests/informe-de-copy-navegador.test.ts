/** El informe del copy (#294) en el visor y al programar: apagado no se ve nada; encendido, solo lo que pide mirar algo. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { Context } from '../src/server/context.ts';
import { draftOf, keep, toneChecks } from '../src/server/copy-review.ts';
import { FIGURES_EVENT, UNPINNED_EVENT } from '../src/server/domain.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { linkedinAccount } from './support.ts';
import { appTheme, capture, openApp, openPiece, options, step } from './web-support.ts';

const CRITIC = '.claude/agents/critico.md';
const turnOn = (ctx: Context) => writeFileSync(join(ctx.workspace.root, CRITIC), INITIAL_FILES[CRITIC].replace('enabled: false', 'enabled: true'));

/** Un texto de LinkedIn con una cifra respaldada, una que nadie declaró y otra que quedó anotada en su historial. */
function piece(ctx: Context): string {
  ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
  ctx.workspace.files('squai').write('bases', 'ficha.md', '# Ficha\n\nEl 40 % de los equipos espera.', 'archivos');
  const { id } = lifecycle.createText(ctx, { title: 'Menos esperas', profile_id: 'squai' }, [{ profile_id: 'squai', network: 'linkedin' }], {
    copy: 'El 40 % de los equipos espera. Ahorra 35 horas.', first_comment: '', figures: [{ text: '40 %', source: 'ficha.md' }],
  }, 'encargo');
  ctx.store.addEvent(id, FIGURES_EVENT, '90 días');
  ctx.store.addEvent(id, 'propuesta', 'Versión 1');
  ctx.store.addEvent(id, UNPINNED_EVENT, 'Sin fijar');
  return id;
}

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('Con la revisión apagada, la pieza y su confirmación no muestran avisos del copy, y un texto que no cabe dice por qué no se confirma', options, async (t) => {
  let id = '';
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    id = piece(ctx);
  });
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await openPiece(page, id);
  const panel = page.getByRole('dialog', { name: 'Menos esperas' });
  await panel.getByRole('button', { name: 'Detalles avanzados' }).click();
  await panel.getByRole('button', { name: 'Historial' }).click();
  await panel.getByText('Versión 1', { exact: true }).last().waitFor();
  assert.equal(await panel.getByText(/Por revisar|sin respaldo|Comprobaciones/i).count(), 0);
  assert.equal(await panel.locator('.sq-mensaje').count(), 0);
  await panel.getByRole('button', { name: 'Detalles avanzados' }).click();
  for (const [name, width, height] of [['ancho', 1440, 900], ['intermedio', 900, 800], ['telefono', 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await step(`en ${name} no se desborda`, true, () => fits(page));
    await capture(page, `294-apagada-${name}`);
  }

  const program = page.getByRole('dialog', { name: 'Aprobar y programar' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await panel.getByRole('button', { name: 'Programar…' }).click();
  await program.getByRole('group', { name: 'Así se verá en LinkedIn' }).waitFor();
  assert.equal(await program.locator('.sq-mensaje').count(), 0);
  assert.equal(await program.getByText('Por revisar').count(), 0);
  await capture(page, '294-apagada-programar');
  await page.keyboard.press('Escape');

  lifecycle.editPublication(ctx, id, 'squai', 'linkedin', { copy: 'a'.repeat(3001) });
  await page.reload();
  await panel.getByRole('button', { name: 'Programar…' }).click();
  await program.getByText(/supera el límite de LinkedIn/).waitFor();
  assert.equal(await program.getByRole('button', { name: 'Programar', exact: true }).isDisabled(), true);
  await capture(page, '294-no-cabe');
});

test('Encendida, lo que pide mirar algo va plegado, y lo que está bien no se dice', options, async (t) => {
  let id = '';
  const { page, url } = await openApp(t, [], {}, async (_page, ctx) => {
    turnOn(ctx);
    id = piece(ctx);
    const [publication] = ctx.store.listPublications(id);
    const { reading, documents } = draftOf(ctx, ctx.store.getItem(id)!, publication);
    keep(ctx, id, publication, { reading, tone: toneChecks(publication, documents, []) });
  });
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await openPiece(page, id);
  const panel = page.getByRole('dialog', { name: 'Menos esperas' });
  const report = panel.getByRole('region', { name: 'Por revisar' });
  await panel.getByRole('button', { name: 'Detalles avanzados' }).click();
  const fold = report.getByRole('button', { name: 'Por revisar' });
  await step('viene plegado, con cuántos son', ['false', 'Por revisar 2'], async () => [await fold.getAttribute('aria-expanded'), (await fold.innerText()).replace(/\s+/g, ' ').trim()]);
  assert.equal(await panel.locator('.sq-mensaje').count(), 0);
  await capture(page, '294-encendida-plegada');
  await fold.focus();
  await page.keyboard.press('Enter');
  await step('dice qué mirar, sin el largo ni lo comprobado', ['Cifras «35»', 'Cifras 90 días'], async () => (await report.locator('li .cuerpo').allInnerTexts()).map((text) => text.trim()));
  await report.scrollIntoViewIfNeeded();
  await capture(page, '294-encendida-abierta');
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('en oscuro también se lee', 'oscuro', appTheme(page));
  await capture(page, '294-encendida-oscuro');
  for (const [name, width, height] of [['intermedio', 900, 800], ['telefono', 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await step(`en ${name} no se desborda`, true, () => fits(page));
    await report.scrollIntoViewIfNeeded();
    await capture(page, `294-encendida-${name}`);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await panel.getByRole('button', { name: 'Programar…' }).click();
  const program = page.getByRole('dialog', { name: 'Aprobar y programar' });
  await program.getByRole('group', { name: 'Así se verá en LinkedIn' }).waitFor();
  assert.equal(await program.getByText('Por revisar').count(), 0);
  assert.equal(await program.locator('.sq-mensaje').count(), 0);
  await capture(page, '294-encendida-programar');
});
