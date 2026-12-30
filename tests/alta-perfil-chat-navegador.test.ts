import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { Executor, ExecutorInput } from '../src/server/agents.ts';
import { proposal, useTool } from './support.ts';
import { openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
async function shot(page: Page, name: string) {
  if (!captures) return;
  mkdirSync(captures, { recursive: true });
  await page.screenshot({ path: join(captures, `206-${name}.png`) });
}

test('Dar de alta un perfil desde el chat, corregir, cancelar, confirmar y cambiar entre perfiles', options, async (t) => {
  let answer: (input: ExecutorInput) => Promise<unknown> = async () => ({ respuesta: '¿Cómo se llama y es una empresa o una persona?', piezas: [] });
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    const executor: Executor = (input) => (input.agent === 'coordinador' ? answer(input) : Promise.resolve(proposal));
    ctx.executor = executor;
  });
  page.setDefaultTimeout(10_000);
  const say = async (text: string) => {
    await page.getByRole('textbox').last().fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await page.getByRole('log', { name: 'Mensajes' }).getByText(text).last().waitFor();
    await ctx.queue.work('chat');
  };
  const propose = (nombre: string) => {
    answer = async (input) => {
      const result = await useTool(input, 'proponer_alta_perfil', { nombre, tipo: 'empresa' });
      return { respuesta: result.error ?? 'Revisa el alta.', piezas: [] };
    };
  };
  const card = (name: string) => page.locator(`section[aria-label="Crear el perfil «${name}»"]`);
  const status = (name: string) => async () => (await card(name).locator('.sq-tarjeta-titulo').innerText()).split('\n').at(-1)?.trim();
  const profiles = () => ctx.store.listProfiles().map(({ id }) => id);
  const chooser = page.getByRole('button', { name: /^Perfil:/ });
  const choose = async (name: string) => {
    await chooser.click();
    await page.getByRole('option', { name }).click();
  };

  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await say('Quiero crear un perfil');
  await step('el chat pide lo imprescindible', true, () => page.getByText('¿Cómo se llama y es una empresa o una persona?').isVisible());

  propose('Borrador');
  await say('Borrador, una empresa');
  await step('muestra el resumen antes de crear', 'Por confirmar', status('Borrador'));
  propose('Taller Norte');
  await say('Mejor Taller Norte');
  await step('la corrección reemplaza la anterior', 'Reemplazada', status('Borrador'));
  await card('Taller Norte').getByRole('button', { name: 'Descartar' }).click();
  await step('cancelar descarta la propuesta', 'Descartada', status('Taller Norte'));
  await step('cancelar y corregir no dejan perfiles', ['squai'], async () => profiles());

  propose('Taller Sur');
  await say('Se llama Taller Sur');
  await card('Taller Sur').getByRole('button', { name: 'Crear perfil' }).waitFor();
  await shot(page, '01-resumen-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '02-resumen-oscuro');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 844 });
  await step('sin desborde horizontal en el teléfono', true, () =>
    page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
  );
  await shot(page, '03-resumen-movil');
  await page.setViewportSize({ width: 1440, height: 900 });

  const confirm = card('Taller Sur').getByRole('button', { name: 'Crear perfil' });
  await confirm.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await step('confirma con el teclado', 'Confirmada', status('Taller Sur'));
  await step('crea un solo perfil', ['squai', 'taller-sur'], async () => profiles().sort());

  propose('Taller Sur');
  await say('Crea otro que se llame Taller Sur');
  await step('avisa que el nombre ya está usado', true, () => page.getByText('Ya existe un perfil con ese nombre.').isVisible());

  await choose('Taller Sur');
  await step('el perfil nuevo queda seleccionado', 'Perfil: Taller Sur', () => chooser.getAttribute('aria-label'));
  await step('no ve los hilos de otra marca', 0, () => page.getByRole('main').getByText('Quiero crear un perfil').count());
  await page.reload();
  await step('al recargar sigue seleccionado', 'Perfil: Taller Sur', () => chooser.getAttribute('aria-label'));
  await shot(page, '04-perfil-nuevo');
  answer = async () => ({ respuesta: 'Puedes consultar las referencias generales.', piezas: [] });
  await page.goto(`${url}/?vista=chat&perfil=taller-sur`);
  await say('¿Qué puedo consultar?');
  await step('conversa sin pedir estrategia', true, () => page.getByText('Puedes consultar las referencias generales.').isVisible());
  await choose('Squai');
  await step('vuelve al otro perfil', 'Perfil: Squai', () => chooser.getAttribute('aria-label'));
  assert.equal(ctx.store.conversations.list('taller-sur').length, 1);
});
