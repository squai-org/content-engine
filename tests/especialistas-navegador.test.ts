import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { proposal, useTool } from './support.ts';
import { closeMore, openApp, openMore, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });

test('Dar de alta un especialista en el chat con el teclado, encargarle por su nombre y leer su resumen', options, async (t) => {
  let turn: (input: ExecutorInput) => Promise<unknown> = async () => ({});
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    ctx.executor = async (input) => {
      if (input.agent === 'coordinador') return (await turn(input), { respuesta: 'Listo.', piezas: [] });
      if (input.agent !== 'lector-de-referencias') return proposal;
      await useTool(input, 'abrir', { id: 'recursos:bases/estrategia.md' });
      return { aclaracion: '', resumen: 'La estrategia habla de **inventario**.', hipotesis: [], referencias: [{ id: 'recursos:bases/estrategia.md', motivo: 'Dice el tema' }], fuentes: [] };
    };
    ctx.workspace.profile('squai').write('bases', 'estrategia.md', '# Estrategia\n\nHablar de inventario.', 'archivos');
  });
  const card = (name: string) => page.getByRole('region', { name });
  const linesOf = (name: string) => async () => (await card(name).innerText()).split('\n').filter(Boolean);
  const say = async (text: string) => {
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await page.getByRole('log', { name: 'Mensajes' }).getByText(text, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };
  const shot = async (name: string) => {
    if (!captures) return;
    for (const [size, width, height] of [['escritorio', 1280, 800], ['movil', 390, 844]] as const) {
      await page.setViewportSize({ width, height });
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
        await page.screenshot({ path: join(captures, `${name}-${size}-${theme}.png`) });
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  };
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=chat&perfil=squai`);

  turn = (input) => useTool(input, 'proponer_especialista', { nombre: 'Lector de referencias', objetivo: 'Compara referencias.', instrucciones: 'Lee cada una.\n\nResume en tres frases.', web: false, explorador: true, skills: [] });
  await say('Crea un lector de referencias');
  const alta = 'Crear el especialista «lector-de-referencias»';
  await step('la tarjeta dice para qué es', [alta, 'Por confirmar', 'Compara referencias.'], async () => (await linesOf(alta)()).slice(0, 3));
  const whole = await openMore(card(alta));
  await step('el alta dice qué hace, dónde y con qué', true, async () => {
    const text = await whole.innerText();
    return ['Objetivo: Compara referencias.', 'Perfil: ', 'Herramientas permitidas:', 'Pide ayuda a', 'Resume en tres frases.', 'no publica'].every((part) => text.includes(part));
  });
  await closeMore(whole);
  await shot('01-alta');
  await card(alta).getByRole('button', { name: 'Crear especialista' }).focus();
  await page.keyboard.press('Enter');
  await step('queda confirmada', 'Confirmada', async () => (await linesOf(alta)())[1]);

  turn = (input) => useTool(input, 'encargar_a_especialista', { especialista: 'Lector de referencias', encargo: 'Resume la estrategia', referencias: [] });
  await say('Que el lector resuma la estrategia');
  const encargo = 'Encargo a «lector-de-referencias»';
  await step('el encargo espera en el hilo', [encargo, 'Espera turno', 'Empieza en un momento.'], async () => (await linesOf(encargo)()).slice(0, 3));
  await ctx.queue.work('encargo');
  await step('el resumen llega', [encargo, 'Listo', 'La estrategia habla de inventario. Ver más', 'Ver trabajo'], linesOf(encargo));
  const read = await openMore(card(encargo));
  await step('con la versión leída', true, async () => (await read.innerText()).includes('Estrategia, versión 2: Dice el tema'));
  await closeMore(read);
  await shot('02-resumen');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'cabe en el teléfono');
});
