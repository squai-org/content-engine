/** Recorrido visible de un texto de LinkedIn: pedirlo, revisarlo en el lugar del chat, corregirlo, compararlo y volver atrás. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { linkedinAccount, useTool } from './support.ts';
import { openApp, openPiece, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (!captures) return;
  // Las transiciones del foco y del tema terminan antes de la captura.
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map(({ finished }) => finished)));
  await page.screenshot({ path: join(captures, `${name}.png`) });
};

const BASE = 'Esperar cuesta tiempo.\n\nUn tablero lo mostró.';
const OTHER = 'El lunes nadie sabía qué seguía.\n\nUn tablero lo mostró.';

test('Pedir un texto de LinkedIn, revisarlo en el lugar del chat, corregirlo y volver a la versión anterior', options, async (t) => {
  let turn: { name: string; args: Record<string, unknown> };
  let written = BASE;
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent !== 'coordinador') return { aclaracion: '', title: 'Menos esperas', copy: written, first_comment: '', motivo: 'Lo que pediste', referencias: [] };
      await useTool(input, turn.name, turn.args);
      return { respuesta: 'En marcha.', piezas: [] };
    };
  });
  page.setDefaultTimeout(10_000);
  const composer = page.getByRole('textbox', { name: 'Mensaje' });
  const feed = page.getByRole('log', { name: 'Mensajes' });
  const panel = page.getByRole('dialog', { name: 'Menos esperas' });
  /** El texto en uso, que se corrige ahí mismo, y el que se compara o es de otra versión. */
  const text = panel.getByRole('textbox', { name: 'Texto', exact: true });
  const compared = panel.getByRole('region', { name: 'Texto', exact: true });
  const side = page.getByRole('complementary', { name: 'Menos esperas', exact: true });
  const about = side.getByRole('textbox', { name: 'Escribe sobre esta pieza' });
  const answered = async () => {
    await ctx.queue.work('chat');
    await ctx.queue.work('encargo');
  };
  const say = async (message: string, next: typeof turn) => {
    turn = next;
    await composer.fill(message);
    await page.getByRole('main').getByRole('button', { name: 'Enviar' }).click();
    await feed.getByText(message, { exact: true }).waitFor();
    await answered();
  };
  /** Lo mismo, desde el chat que la pieza abre al lado. */
  const ask = async (message: string, next: typeof turn) => {
    turn = next;
    await about.fill(message);
    await side.getByRole('button', { name: 'Enviar', exact: true }).click();
    await side.getByText(message, { exact: true }).waitFor();
    await answered();
  };
  const choose = async (label: string, option: string | RegExp) => {
    await panel.getByRole('button', { name: new RegExp(`^${label}:`) }).click();
    await page.getByRole('option', { name: option }).click();
  };
  const shown = () => panel.getByRole('button', { name: /^Versión del texto:/ }).innerText();

  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await say('Un texto de LinkedIn sobre las esperas', { name: 'encargar_texto', args: { encargo: 'Cómo ahorrar tiempo', referencias: [] } });
  const first = feed.getByRole('button', { name: 'Ver versión 1' });
  await first.waitFor();

  // Con un hilo largo y un borrador, abrir y cerrar no mueve lo que se leía ni borra lo escrito.
  await page.setViewportSize({ width: 1440, height: 420 });
  await composer.fill('Un borrador a medias');
  const place = async () => Math.round((await first.boundingBox())!.y);
  await first.scrollIntoViewIfNeeded();
  const before = await place();
  await first.click();
  await step('el texto se abre en el lugar del chat, sobre la misma superficie', [BASE, false, true], async () => [
    await text.inputValue(),
    await composer.isVisible(),
    JSON.stringify(await panel.boundingBox()) === JSON.stringify(await page.locator('main').boundingBox()),
  ]);
  await page.keyboard.press('Escape');
  await step('al cerrar, el hilo sigue donde estaba, con el borrador y el foco en la tarjeta', [true, 'Un borrador a medias', true, 0], async () => [
    Math.abs((await place()) - before) <= 2,
    await composer.inputValue(),
    await first.evaluate((node) => node === document.activeElement),
    await panel.count(),
  ]);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Pedir un cambio cita la versión que se mira.
  await first.click();
  await shot(page, '218-01-visor-claro');
  await panel.getByRole('button', { name: 'Pedir un cambio' }).click();
  await step('su chat se abre al lado, con la versión citada y listo para escribir', [true, true, true], async () => [
    await panel.isVisible(),
    await side.locator('form').getByText('Versión 1', { exact: true }).isVisible(),
    await about.evaluate((node) => node === document.activeElement),
  ]);
  const [{ id }] = ctx.store.listItems();
  written = OTHER;
  await ask('Mantén el argumento, cambia por completo la apertura', { name: 'corregir_texto', args: { pieza: id, canal: '', version: 0, pedido: 'Mantén el argumento, cambia por completo la apertura' } });
  await step('la pieza muestra la versión nueva sin haberse cerrado', [OTHER, true], async () => [await text.inputValue(), /Versión 2 · en uso/.test(await shown())]);

  // Comparar y volver.
  await choose('Comparar con', 'Frente a la versión 1');
  await step('la comparación separa lo que entra de lo que sale', [['El lunes nadie sabía qué seguía.'], ['Esperar cuesta tiempo.']], async () => [
    (await compared.locator('ins').allInnerTexts()).map((line) => line.split('\n').at(-1)!.replace(/^.*Entra: /, '')),
    (await compared.locator('del').allInnerTexts()).map((line) => line.split('\n').at(-1)!.replace(/^.*Sale: /, '')),
  ]);
  await shot(page, '218-02-comparar');
  await choose('Versión del texto', /^Versión 1/);
  await panel.getByRole('button', { name: 'Usar esta versión' }).click();
  await step('la anterior vuelve a estar en uso y la otra se conserva', [true, BASE, 2], async () => [
    /Versión 1 · en uso/.test(await shown()),
    ctx.store.listPublications(id)[0].copy,
    ctx.store.copies.ofItem(id).length,
  ]);
  // Se aprueba y se programa en el mismo diálogo; el recorrido completo está en `programar-desde-chat-navegador.test.ts`.
  const approve = async () => {
    await panel.getByRole('button', { name: 'Programar…' }).click();
    await page.getByRole('dialog', { name: 'Aprobar y programar' }).getByRole('button', { name: 'Programar', exact: true }).click();
  };

  // Aprobada, un cambio pide aprobarla otra vez.
  ctx.store.updateItem(id, { scheduled_at: new Date(ctx.now().getTime() + 86_400_000).toISOString() });
  await approve();
  await panel.getByText('Programada', { exact: true }).waitFor();
  await choose('Versión del texto', /^Versión 2/);
  await panel.getByRole('button', { name: 'Usar esta versión' }).click();
  await step('cambiar el texto aprobado lo deja por aprobar', ['revision', true], async () => [
    ctx.store.getItem(id)!.status,
    await panel.getByText('Por aprobar', { exact: true }).isVisible(),
  ]);

  await approve();
  await step('se aprueba otra vez desde el visor, y el foco sigue en él', ['aprobada', false, true], async () => [
    ctx.store.getItem(id)!.status,
    ctx.store.listPublications(id)[0].withdrawn,
    await panel.evaluate((node) => node.contains(document.activeElement)),
  ]);

  // Un fallo se dice y no se pierde lo que se miraba.
  await page.route('**/restore', (route) => route.fulfill({ status: 409, json: { error: 'El texto cambió mientras lo mirabas.' } }));
  await choose('Versión del texto', /^Versión 1/);
  await panel.getByRole('button', { name: 'Usar esta versión' }).click();
  await step('el error se lee en el visor', 'El texto cambió mientras lo mirabas.', () => panel.getByRole('alert').innerText());
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, '218-03-error-oscuro');
  await page.keyboard.press('Escape');

  // En el teléfono ocupa toda la pantalla, y el botón de volver lo cierra. Su chat, abierto al lado, la taparía.
  await side.getByRole('button', { name: 'Cerrar panel' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await composer.fill('Otro borrador');
  await feed.getByRole('button', { name: 'Ver versión 2' }).click();
  await step('el visor ocupa la pantalla, sin desborde', [{ x: 0, y: 0, width: 390, height: 844 }, true], async () => [
    await panel.boundingBox(),
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ]);
  await shot(page, '218-04-telefono-oscuro');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await shot(page, '218-05-telefono-claro');
  for (const button of await panel.getByRole('button').all()) {
    const box = await button.boundingBox();
    assert.ok(box && box.height >= 40, `${await button.innerText()}: ${box?.height}`);
  }
  await page.goBack();
  await step('volver cierra el visor y deja el borrador', [0, 'Otro borrador'], async () => [await panel.count(), await composer.inputValue()]);

  // Un enlace al visor abre lo mismo.
  await page.goto(`${url}/?vista=chat&perfil=squai&pieza=${id}`);
  await step('recargar con el visor abierto lo conserva', OTHER, () => text.inputValue());
});
