/** Elegir el modelo de un mensaje en la app (#298): con teclado, en los dos temas, en escritorio y en teléfono. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLAUDE_MODELS } from '../src/server/claude-models.ts';
import type { Context } from '../src/server/context.ts';
import { appTheme, capture, openApp, options, step } from './web-support.ts';

test('el modelo se elige para un mensaje, se ve con cuál se respondió y el siguiente vuelve al predeterminado', options, async (t) => {
  let ctx!: Context;
  const { page, url } = await openApp(t, [], {}, async (_page, made) => { ctx = made; }, {}, { adapter: async () => ({ name: 'claude-code', version: '2.1.358', models: CLAUDE_MODELS }) });
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=principal&perfil=squai`);
  const model = page.getByRole('button', { name: /^Modelo:/ });
  const effort = page.getByRole('button', { name: /^Esfuerzo:/ });
  const box = page.getByRole('textbox', { name: 'Mensaje' });
  const used = page.locator('.sq-modelo-usado');
  const messages = () => ctx.store.conversations.messages('principal-squai');
  await model.waitFor();
  await step('empieza en el predeterminado', ['Modelo: Predeterminado', 0], async () => [await model.getAttribute('aria-label') ?? '', await effort.count()]);
  await capture(page, 'modelo-predeterminado');

  await model.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await step('se elige con el teclado', 'Modelo: Opus 5.6', async () => await model.getAttribute('aria-label') ?? '');
  await effort.click();
  await page.getByRole('option', { name: 'Esfuerzo muy alto' }).click();
  await page.getByText('Solo para este mensaje. El siguiente vuelve al predeterminado.').waitFor();
  await box.fill('¿Qué tengo pendiente?');
  await capture(page, 'modelo-elegido-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('se ve en oscuro', 'oscuro', appTheme(page));
  await capture(page, 'modelo-elegido-oscuro');
  await page.setViewportSize({ width: 390, height: 844 });
  await step('en teléfono todo cabe en la caja sin cortar los nombres', true, () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.sq-chat-caja button')].every((node) => {
    const { left, right } = node.getBoundingClientRect();
    return left >= 0 && right <= innerWidth && [...node.querySelectorAll('.sq-selector-valor')].every((text) => text.scrollWidth <= text.clientWidth);
  })));
  await capture(page, 'modelo-elegido-telefono');

  await page.getByRole('button', { name: 'Enviar' }).click();
  await step('el mensaje guarda lo elegido', { model: 'opus', effort: 'xhigh', name: 'Opus 5.6' }, async () => messages()[0].choice);
  await step('lo dice mientras espera', ['Opus 5.6, esfuerzo muy alto'], () => used.allInnerTexts());
  await step('y la caja vuelve al predeterminado', 'Modelo: Predeterminado', async () => await model.getAttribute('aria-label') ?? '');

  const [question] = messages();
  ctx.store.conversations.saveModel(question.id, { requested: 'opus', effort: 'xhigh', effective: 'claude-opus-5-6', substituted: false });
  ctx.store.conversations.answer(question, 'Nada por ahora.', [], null);
  await page.reload();
  await step('dice con cuál se respondió', ['Opus 5.6, esfuerzo muy alto · claude-opus-5-6'], () => used.allInnerTexts());
  await box.fill('Sigue');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await step('el siguiente va sin elección', null, async () => messages().at(-1)!.choice);
  ctx.store.conversations.saveModel(messages().at(-1)!.id, { requested: 'claude-sonnet-5-5', effort: 'low', effective: null, substituted: false });
  ctx.store.conversations.answer(messages().at(-1)!, 'Listo.', [], null);
  await page.reload();
  await step('sin identidad queda sin confirmar', 'Modelo predeterminado · sin confirmar', () => used.last().innerText());
  await capture(page, 'modelo-respondido-telefono');
});

test('sin modelos comprobados la caja no ofrece elegir', options, async (t) => {
  const { page, url } = await openApp(t);
  await Promise.all([page.waitForResponse(/coordinator\/models/), page.goto(`${url}/?vista=principal&perfil=squai`)]);
  await page.getByRole('textbox', { name: 'Mensaje' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^Modelo:/ }).count(), 0);
});

test('si la lista de modelos no llega, lo elegido en el borrador se ve y se puede quitar', options, async (t) => {
  let ctx!: Context;
  const { page, url } = await openApp(t, [], {}, async (_page, made) => { ctx = made; }, {}, { adapter: async () => ({ name: 'claude-code', version: '2.1.358', models: CLAUDE_MODELS }) });
  page.setDefaultTimeout(10_000);
  const model = page.getByRole('button', { name: /^Modelo:/ });
  const label = async () => await model.getAttribute('aria-label') ?? '';
  await page.goto(`${url}/?vista=principal&perfil=squai`);
  await model.click();
  await page.getByRole('option', { name: 'Opus 5.6' }).click();
  await page.getByRole('textbox', { name: 'Mensaje' }).fill('Hola');

  await page.route(/coordinator\/models/, (route) => route.abort());
  await page.reload();
  await step('se ve lo que se va a enviar', 'Modelo: opus', label);
  await page.getByRole('button', { name: /^Esfuerzo:/ }).waitFor();
  await model.click();
  await page.getByRole('option', { name: 'Predeterminado' }).click();
  await model.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Enviar' }).click();
  await step('y quitado no se envía', [null], async () => ctx.store.conversations.messages('principal-squai').map(({ choice }) => choice));
});
