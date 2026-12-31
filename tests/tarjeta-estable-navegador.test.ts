/**
 * Una tarjeta del hilo cambia de estado sin que se quite y se ponga otra: quien la está leyendo, tocando o tiene el foco en
 * ella no la pierde. Pasa de la pregunta a la respuesta, de confirmar a en curso y de en curso al resultado.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { activate, copies, proposal, useTool, writeSlides } from './support.ts';
import { openApp, options, step } from './web-support.ts';

test('la tarjeta es la misma desde que se propone hasta que termina, y el foco se queda en ella', options, async (t) => {
  let piece = '';
  let answer: () => void = () => {};
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    activate(ctx);
    ctx.store.updateHook('aprobar-preproduccion', { enabled: true });
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent !== 'coordinador') {
        if (input.writable) writeSlides(input.writable, proposal.slides);
        return { ...structuredClone(proposal), copies: copies(proposal.copies[0].copy, 'squai/instagram'), revision: 'Revisado.' };
      }
      await useTool(input, 'proponer_produccion', { pieza: piece });
      // La tarjeta ya está en el hilo y la respuesta todavía no.
      await new Promise<void>((done) => { answer = done; });
      return { respuesta: 'Queda por confirmar.', piezas: [] };
    };
  });
  page.setDefaultTimeout(10_000);
  piece = ctx.store.createItem({ title: 'Delegar', format: 'carrusel', profile_id: 'squai' }).id;
  const feed = page.getByRole('log', { name: 'Mensajes' });
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await page.getByRole('textbox', { name: 'Mensaje' }).fill('Haz el carrusel de delegar');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await feed.getByText('Haz el carrusel de delegar', { exact: true }).waitFor();
  const turn = ctx.queue.work('chat');

  const card = feed.getByRole('region', { name: 'Producir «Delegar»' });
  const produce = card.getByRole('button', { name: 'Producir', exact: true });
  await produce.focus();
  const first = await card.elementHandle();
  assert.ok(first);
  /** Si sigue siendo la que se vio al principio, y si el foco está en ella. */
  const kept = () => first.evaluate((node) => [node.isConnected, node.contains(document.activeElement)]);

  answer();
  await turn;
  await feed.getByText('Queda por confirmar.', { exact: true }).waitFor();
  await step('al llegar la respuesta, el botón conserva el foco', [[true, true], true], async () => [await kept(), await produce.evaluate((node) => node === document.activeElement)]);

  await page.keyboard.press('Enter');
  await step('al confirmar, la misma tarjeta dice que espera turno', [true, [true, true]], async () => [await card.getByText('Espera turno', { exact: true }).isVisible(), await kept()]);

  while (await ctx.queue.work());
  assert.equal(ctx.store.getItem(piece)?.error, null);
  await step('al terminar, la misma tarjeta dice en qué quedó', [true, [true, true]], async () => [await card.getByText('Pieza en revisión', { exact: true }).isVisible(), await kept()]);
});
