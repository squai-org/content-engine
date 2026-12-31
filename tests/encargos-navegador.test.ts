import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { Executor, ExecutorInput } from '../src/server/agents.ts';
import { proposal, useTool } from './support.ts';
import { closeMore, closePiece, openApp, openMore, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = (page: Page, name: string) => captures && page.screenshot({ path: join(captures, `${name}.png`), fullPage: false });

const card = (page: Page, name: string | RegExp) => page.getByRole('region', { name });
const textOf = (page: Page, name: string | RegExp) => async () => (await card(page, name).innerText()).split('\n').filter(Boolean);

test('Encargar una idea en el chat, seguirla, abrir la pieza y confirmar una acción', options, async (t) => {
  let answer: (input: ExecutorInput) => Promise<unknown> = async () => ({});
  let release = () => {};
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => {
    const executor: Executor = (input) => (['coordinador', 'planner'].includes(input.agent) ? answer(input) : Promise.resolve(proposal));
    ctx.executor = executor;
    ctx.workspace.profile('squai').write('bases', 'estrategia.md', '# Estrategia\n\nHablar de inventario.', 'archivos');
  });
  const runs = async () => {
    await ctx.queue.work('chat');
    await ctx.queue.work('encargo');
  };
  const say = async (text: string) => {
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await page.getByRole('log', { name: 'Mensajes' }).getByText(text, { exact: true }).waitFor();
  };

  // El planner pregunta lo que falta.
  answer = async (input) => {
    if (input.agent === 'planner') return { aclaracion: '¿Para qué servicio es?', idea: null, motivo: '', referencias: [] };
    await useTool(input, 'encargar_idea', { encargo: 'Una idea sobre inventario', referencias: [] });
    return { respuesta: 'Se la encargué al planner.', piezas: [] };
  };
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await say('Dame una idea sobre inventario');
  await ctx.queue.work('chat');
  await step('el encargo aparece en el hilo', ['Idea nueva', 'Espera turno', 'Empieza en un momento.'], async () => (await textOf(page, 'Idea nueva')()).slice(0, 3));
  await ctx.queue.work('encargo');
  await step(
    'la pregunta llega sin recargar',
    ['Idea nueva', 'Falta un dato', '¿Para qué servicio es?', 'Responde en el chat para seguir.'],
    textOf(page, 'Idea nueva'),
  );
  await shot(page, '01-aclaracion');

  // La respuesta retoma el mismo encargo y termina en una pieza.
  answer = async (input) => {
    if (input.agent === 'coordinador') {
      const [{ id }] = ctx.store.coordination.assignments(ctx.store.conversations.list('squai')[0].id);
      await useTool(input, 'retomar_encargo', { encargo: id, aclaracion: 'Implementación' });
      return { respuesta: 'Listo, sigue con eso.', piezas: [] };
    }
    await new Promise<void>((done) => { release = done; });
    const { resultados } = await useTool(input, 'buscar', { texto: 'inventario', seccion: 'recursos' });
    await useTool(input, 'abrir', { id: resultados[0].id });
    return {
      aclaracion: '',
      idea: { title: 'Contar una sola vez', message: 'Una frase.', pillar: '', format: 'post', service: '', funnel: '', cta: '', hook: '', situation: '', scheduled_at: '', channels: [] },
      motivo: 'Muestra el problema que pediste.',
      referencias: [{ id: resultados[0].id, motivo: 'Dice de qué habla el perfil' }],
    };
  };
  await say('Para implementación');
  const working = runs();
  await step('el encargo está en marcha', true, async () => (await textOf(page, 'Idea nueva')())[1].startsWith('En curso'));
  await page.reload();
  await step('al recargar sigue ahí', true, async () => (await textOf(page, 'Idea nueva')())[1].startsWith('En curso'));
  release();
  await working;
  await step('la idea dice en qué va y por qué', ['Contar una sola vez', 'Lista', true, 'Muestra el problema que pediste.'], async () => {
    const [title, badge, stage, why] = await textOf(page, 'Contar una sola vez')();
    return [title, badge, /^Pieza en /.test(stage), why];
  });
  const used = await openMore(card(page, 'Contar una sola vez'));
  await step('aparte trae qué usó', true, async () => /^Estrategia, versión \d+: Dice de qué habla el perfil$/m.test(await used.innerText()));
  await closeMore(used);
  await shot(page, '02-idea-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '03-idea-oscuro');
  await page.emulateMedia({ colorScheme: 'light' });

  await card(page, 'Contar una sola vez').getByRole('button', { name: 'Ver detalle' }).click();
  await page.getByRole('button', { name: 'Detalles avanzados' }).click();
  await page.getByRole('button', { name: 'Origen de la idea' }).click();
  await step('la pieza explica de dónde salió', true, () => page.getByText('Dice de qué habla el perfil').last().isVisible());
  await shot(page, '04-origen');
  await closePiece(page);

  // Producir espera la confirmación. La pieza quieta: su preproducción automática no compite con la prueba.
  const piece = ctx.store.createItem({ title: 'Pieza por producir', format: 'post', profile_id: 'squai' });
  const productions = () => ctx.store.listJobs().filter(({ item_id, action }) => item_id === piece.id && action === 'produce').length;
  answer = async (input) => {
    await useTool(input, 'proponer_produccion', { pieza: piece.id });
    return { respuesta: 'Confírmala para empezar.', piezas: [] };
  };
  await say('Produce la pieza');
  await ctx.queue.work('chat');
  const title = 'Producir «Pieza por producir»';
  await step('la acción espera a la persona', [title, 'Por confirmar', 0], async () => [...(await textOf(page, title)()).slice(0, 2), productions()]);
  await shot(page, '05-propuesta');
  // Con teclado, y dos veces seguidas.
  const confirm = card(page, title).getByRole('button', { name: 'Producir' });
  await confirm.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  // La idea de antes ya está en la fila: sus textos van primero.
  await step('se ejecuta una sola vez', ['Espera turno', 'Empieza cuando termine «Contar una sola vez».', 1], async () => [...(await textOf(page, title)()).slice(1, 3), productions()]);

  // Si la pieza cambia antes de confirmar, no se ejecuta y se explica.
  const other = ctx.store.createItem({ title: 'Pieza que cambia', format: 'post', profile_id: 'squai' });
  answer = async (input) => {
    await useTool(input, 'proponer_produccion', { pieza: other.id });
    return { respuesta: 'Confírmala.', piezas: [] };
  };
  await say('Produce la otra');
  await ctx.queue.work('chat');
  const changing = 'Producir «Pieza que cambia»';
  await card(page, changing).waitFor();
  ctx.store.updateItem(other.id, { message: 'Otro mensaje' });
  await card(page, changing).getByRole('button', { name: 'Producir' }).click();
  await step('la propuesta vieja no se ejecuta', ['Desactualizada', true], async () => {
    const text = await card(page, changing).innerText();
    return [text.split('\n').filter(Boolean)[1], /Cambió desde que se preparó/.test(text)];
  });
  await shot(page, '06-desactualizada');

  // En un teléfono, la tarjeta cabe y sus botones se pueden tocar.
  await page.setViewportSize({ width: 390, height: 844 });
  await step('sin desborde horizontal en el teléfono', true, () =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  );
  const box = await card(page, 'Contar una sola vez').getByRole('button', { name: 'Ver detalle' }).boundingBox();
  assert.ok(box && box.height >= 40, `Alto del botón: ${box?.height}`);
  await shot(page, '07-telefono');
});
