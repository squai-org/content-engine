/** El registro de un hilo largo en la app: se abre, lleva al mensaje donde se dijo y abre la pieza, en los dos temas y en teléfono. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { propose } from '../src/server/proposals.ts';
import { appTheme, capture, openApp, options, step } from './web-support.ts';

test('desde el registro se llega al mensaje y a la pieza con el teclado, también en oscuro y en teléfono', options, async (t) => {
  const { page, url } = await openApp(t, [], {}, async (_page, ctx, clock) => {
    const { conversations, coordination } = ctx.store;
    const item = ctx.store.createItem({ title: 'Faro azul', format: 'post', profile_id: 'squai' });
    const other = ctx.store.createItem({ title: 'Muelle rojo', format: 'post', profile_id: 'squai' });
    const id = 'principal-squai';
    const turn = async (text: string, pieces: string[] = []) => {
      let job = '';
      const asked = { key: crypto.randomUUID(), text, refs: [], attachments: [] };
      const enqueue = () => {
        const queued = ctx.store.enqueue('chat', 'coordinador', null);
        assert.ok(queued);
        job = queued.id;
        return queued;
      };
      if (conversations.get('squai', id)) conversations.add(id, asked, enqueue);
      else conversations.open('squai', 'Estudio', asked, enqueue, id);
      const { message } = conversations.turn(job)!;
      for (const pieza of pieces) await propose(ctx, { profile_id: 'squai', conversation_id: id, message_id: message.id }, 'producir', { pieza });
      conversations.answer(message, 'respuesta '.repeat(160), [], null);
      ctx.store.finishJob(job);
      clock.advance(1000);
    };
    await turn('Produce el faro y deja listo el muelle', [item.id, other.id]);
    const [decided] = coordination.proposals(id);
    coordination.claim(decided.id, 'persona');
    coordination.settle(decided.id, 'confirmando', 'confirmada', { outcome: 'Se está produciendo.' });
    for (let index = 0; index < 30; index += 1) await turn(`Relleno ${index}`);
  });
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=principal&perfil=squai`);
  const toggle = page.getByRole('button', { name: 'Registro del hilo' });
  const panel = page.locator('.sq-registro');
  await toggle.waitFor();
  await step('empieza cerrado', 'false', () => toggle.getAttribute('aria-expanded'));
  await toggle.focus();
  await page.keyboard.press('Enter');
  await step('se abre con el teclado', ['Objetivo', 'Decidido', 'Pendiente'], () => panel.getByRole('heading').allInnerTexts());
  await step('dice qué se decidió y qué falta', [true, true], async () => [
    await panel.getByText('Producir «Faro azul»', { exact: true }).isVisible(),
    await panel.getByText('Producir «Muelle rojo»', { exact: true }).isVisible(),
  ]);
  await toggle.scrollIntoViewIfNeeded();
  await capture(page, 'registro-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('se ve en oscuro', 'oscuro', appTheme(page));
  await capture(page, 'registro-oscuro');

  await page.setViewportSize({ width: 390, height: 844 });
  await step('en teléfono no se sale de la pantalla', true, () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.sq-registro *')].every((node) => node.getBoundingClientRect().right <= innerWidth)));
  await toggle.scrollIntoViewIfNeeded();
  await capture(page, 'registro-telefono');
  await page.setViewportSize({ width: 1440, height: 900 });

  const origin = page.getByRole('log').getByText('Produce el faro y deja listo el muelle');
  await panel.getByRole('button', { name: 'Ver el mensaje: Producir «Faro azul»' }).focus();
  await page.keyboard.press('Enter');
  await step('carga el mensaje de origen y deja el foco en él', [true, true], async () => [
    await origin.isVisible(),
    await page.evaluate(() => !!document.activeElement?.matches('[data-message]') && document.activeElement.textContent!.includes('Produce el faro')),
  ]);
  await panel.getByRole('button', { name: /^Faro azul/ }).first().click();
  await step('abre la pieza', true, async () => page.getByRole('button', { name: 'Cerrar la pieza' }).isVisible());
});
