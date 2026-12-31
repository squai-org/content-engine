/** Producción junto al chat: la tarjeta corta en el hilo y el panel de la derecha, en escritorio y en el teléfono. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { BrowserContextOptions, Page } from 'playwright-core';
import type { AgentEvent, ExecutorInput } from '../src/server/agents.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { activate, reelProposal, useTool } from './support.ts';
import { openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (captures) await page.screenshot({ path: join(captures, `${name}.png`) });
};

/** Un hilo donde ya se pidió producir «Año nuevo», y otra pieza que espera detrás. El productor trabaja hasta que se le suelta. */
async function scene(t: TestContext, context: BrowserContextOptions = {}) {
  let input: ExecutorInput;
  let release: (answer: unknown) => void = () => {};
  let turn: [string, Record<string, unknown>] = ['', {}];
  const { page, url, ctx } = await openApp(t, [], context, async (_page, ctx) => {
    activate(ctx);
    ctx.store.updateHook('aprobar-preproduccion', { enabled: false });
    ctx.executor = async (received: ExecutorInput) => {
      if (received.agent === 'coordinador') {
        await useTool(received, ...turn);
        return { respuesta: 'El productor se encarga.', piezas: [] };
      }
      input = received;
      return new Promise((resolve, reject) => {
        release = resolve;
        received.signal?.addEventListener('abort', () => reject(new Error('cortado')));
      });
    };
  });
  page.setDefaultTimeout(10_000);
  const item = ctx.store.createItem({ title: 'Año nuevo', format: 'motion', profile_id: 'squai' }).id;
  const feed = page.getByRole('log', { name: 'Mensajes' });
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  turn = ['proponer_produccion', { pieza: item }];
  await page.getByRole('textbox', { name: 'Mensaje' }).fill('Haz el video de Año nuevo');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await feed.getByText('Haz el video de Año nuevo', { exact: true }).waitFor();
  await ctx.queue.work('chat');
  await feed.getByRole('button', { name: 'Producir', exact: true }).click();
  const card = feed.getByRole('region', { name: 'Guion y propuesta de «Año nuevo»' });
  await card.waitFor();
  const behind = lifecycle.create(ctx, { title: 'Tres errores', format: 'motion', profile_id: 'squai' }).id;
  const settled = ctx.queue.work();
  await step('el productor empieza', true, async () => !!input);
  const emit = (...events: [AgentEvent['kind'], string, object | string, Pick<AgentEvent, 'call' | 'helper'>?][]) => {
    for (const [kind, name, body, of = {}] of events) input.onEvent?.({ kind, name, body: typeof body === 'string' ? body : JSON.stringify(body), ...of });
  };
  return { page, ctx, item, behind, feed, card, emit, finish: async (answer: unknown) => { release(answer); await settled; }, settled };
}

test('en escritorio Producción va a la derecha: la lista, un trabajo por dentro, escribirle, detenerla y volver a correrla', options, async (t) => {
  const { page, ctx, item, behind, card, emit, settled } = await scene(t);
  const list = page.getByRole('complementary', { name: 'Producción', exact: true });
  const detail = page.getByRole('complementary', { name: 'Año nuevo', exact: true });
  const group = (name: string) => list.getByRole('region', { name, exact: true });
  const composer = page.getByRole('textbox', { name: 'Mensaje' });

  await step('el panel está a la vista, sin quitarle el foco a la caja del chat', [true, false], async () => [
    await group('En curso').getByRole('button', { name: /^Año nuevo/ }).isVisible(),
    await list.evaluate((panel) => panel.contains(document.activeElement)),
  ]);
  await step('dice detrás de cuál espera la otra', true, () => group('En curso').getByText('Empieza cuando termine «Año nuevo».').isVisible());
  await step('el chat sigue usable al lado', true, () => composer.isEnabled());
  await shot(page, 'trabajo-01-lista-claro');

  emit(['tool', 'Read', { file_path: '/x' }], ['tool_result', '', 'texto'], ['tool', 'Skill', { skill: 'x' }]);
  await step('la tarjeta dice qué hace ahora', [true, 1], async () => [
    await card.getByText('Consultando una guía').first().isVisible(), await card.getByText('En curso', { exact: true }).count(),
  ]);
  await card.getByRole('button').click();
  await step('la tarjeta abre su tarea: qué hace, lo terminado y cómo detenerla', [true, true, 1], async () => [
    await detail.getByText('Consultando una guía').isVisible(), await detail.getByText('Leyó los materiales').isVisible(), await detail.getByRole('button', { name: 'Detener' }).count(),
  ]);

  // Escribirle a quien trabaja, sin detenerlo.
  const write = detail.getByRole('textbox', { name: 'Escribe al productor' });
  await write.fill('Con la foto de la terraza');
  await write.press('Enter');
  await step('lo escrito queda en la tarea, y dice que todavía no lo lee', [true, true, ''], async () => [
    await detail.getByText('Con la foto de la terraza', { exact: true }).isVisible(), await detail.getByText('Lo lee al terminar este paso').isVisible(), await write.inputValue(),
  ]);

  emit(
    ['tool', 'Agent', { subagent_type: 'critico', prompt: 'Mira la pieza terminada' }, { call: 'a' }],
    ['tool', 'critico · Read', {}, { call: 'a1', helper: 'a' }],
    ['tool_result', '', 'texto', { call: 'a1', helper: 'a' }],
  );
  const helpers = detail.getByRole('region', { name: 'Subagentes' });
  await step('quien ayuda tiene su fila', true, () => helpers.getByRole('button', { name: /Crítico.*Revisando lo que encontró/s }).isVisible());
  await shot(page, 'trabajo-02-detalle-claro');
  await helpers.getByRole('button', { name: /Crítico/ }).click();
  const helper = page.getByRole('complementary', { name: 'Crítico', exact: true });
  emit(['tool_result', '', '- El título no se lee', { call: 'a' }]);
  await step('por dentro es un chat: qué le pidieron, qué hizo y con qué volvió', [true, 'Trabajó', true], async () => [
    await helper.getByText('Mira la pieza terminada').isVisible(), (await helper.getByRole('button', { name: /^Trabajó/ }).innerText()).slice(0, 7),
    await helper.getByRole('region', { name: 'Lo que encontró' }).getByText('El título no se lee').isVisible(),
  ]);
  await helper.getByRole('button', { name: /^Trabajó/ }).click();
  await step('los pasos se abren en su sitio', true, () => helper.getByText('Leyó los materiales').isVisible());
  await helper.getByRole('textbox', { name: 'Escribe al productor sobre esto' }).fill('Hazlo más grande');
  await helper.getByRole('button', { name: 'Enviar', exact: true }).click();
  await helper.getByText('Hazlo más grande', { exact: true }).waitFor();
  await shot(page, 'trabajo-02b-subagente-claro');
  await helper.getByRole('button', { name: 'Volver', exact: true }).click();
  await step('en la tarea, lo escrito dice de quién se habla', true, () => detail.getByText('Sobre Crítico', { exact: true }).isVisible());
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, 'trabajo-03-detalle-oscuro');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

  await detail.getByRole('button', { name: 'Volver', exact: true }).click();
  await list.waitFor();
  await group('En curso').getByRole('button', { name: /^Año nuevo/ }).click();
  await detail.getByRole('button', { name: 'Detener' }).click();
  await settled;
  await step('al detenerla lo dice y deja volver a correrla', [true, 1], async () => [
    await detail.getByText('Detenido', { exact: true }).isVisible(), await detail.getByRole('button', { name: 'Volver a correr' }).count(),
  ]);
  await detail.getByRole('button', { name: 'Volver a correr' }).click();
  await step('vuelve a la cola, detrás de la que ya esperaba', true, () => detail.getByText('Empieza cuando termine «Tres errores».').first().isVisible());
  assert.equal(ctx.store.latestJob(item)?.status, 'queued');
  assert.equal(ctx.store.latestJob(behind)?.status, 'queued');

  await page.reload();
  await step('al recargar sigue abierta la misma tarea', true, () => detail.isVisible());

  // El ancho se arrastra, se mueve con el teclado y se recuerda.
  const edge = page.getByRole('separator', { name: 'Ancho de Producción' });
  const width = async () => Math.round((await detail.boundingBox())!.width);
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 100, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await step('arrastrar el borde lo ensancha', 500, width);
  await edge.focus();
  await page.keyboard.press('ArrowRight');
  await step('las flechas también lo mueven', 476, width);
  await page.reload();
  await step('al recargar conserva el ancho', 476, width);
  await edge.dblclick();
  await step('con doble clic vuelve al de siempre', 400, width);

  await detail.getByRole('button', { name: 'Cerrar panel' }).click();
  const reopen = page.getByRole('button', { name: /^Producción/ });
  await step('cerrado, no se vuelve a abrir solo', [0, true], async () => [await page.getByRole('complementary').count(), await reopen.isVisible()]);
  await page.reload();
  await reopen.waitFor();
  assert.equal(await page.getByRole('complementary').count(), 0);
  await reopen.click();
  await step('el botón lo abre otra vez', [true, 0], async () => [await list.isVisible(), await reopen.count()]);

  // El menú se recoge en íconos y también se recuerda.
  const menu = page.getByRole('navigation', { name: 'Menú' });
  await menu.getByRole('button', { name: 'Recoger el menú' }).click();
  await page.reload();
  await step('recogido, quedan los íconos con su nombre', [64, true, 0], async () => [
    Math.round((await menu.boundingBox())!.width), await menu.getByRole('button', { name: /^Estudio/ }).isVisible(), await menu.getByRole('region').count(),
  ]);
  await shot(page, 'trabajo-07-menu-recogido');
});

test('en el teléfono Producción es una pestaña, y volver atrás cierra lo que se abrió', options, async (t) => {
  const { page, card, finish } = await scene(t, { viewport: { width: 390, height: 844 }, hasTouch: true });
  const list = page.getByRole('complementary', { name: 'Producción', exact: true });
  const detail = page.getByRole('complementary', { name: 'Año nuevo', exact: true });
  const tab = (name: RegExp) => page.getByRole('navigation', { name: 'Menú' }).getByRole('button', { name });
  await card.waitFor();
  assert.equal(await page.getByRole('complementary').count(), 0, 'no se abre solo');
  await shot(page, 'trabajo-04-telefono-chat');
  await card.getByRole('button').tap();
  await detail.waitFor();
  await step('nada se sale de la pantalla', true, () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await shot(page, 'trabajo-05-telefono-detalle');
  await page.goBack();
  await step('volver atrás la cierra', 0, () => page.getByRole('complementary').count());
  await tab(/^Producción/).tap();
  await list.waitFor();
  await tab(/^Estudio/).tap();
  await step('la otra pestaña lleva a su vista', 0, () => page.getByRole('complementary').count());
  await page.goBack();
  await list.waitFor();
  await page.goBack();
  await step('y volver atrás devuelve al chat', [0, true], async () => [await page.getByRole('complementary').count(), await card.isVisible()]);

  await finish(structuredClone(reelProposal));
  await step('al terminar, la tarjeta pide la aprobación sin recargar', 1, () => card.getByRole('button', { name: 'Aprobar y producir' }).count());
  await tab(/^Producción 1 te espera$/).tap();
  const waiting = list.getByRole('region', { name: 'Guion por aprobar' });
  await step('y Producción la pone entre lo que espera a la persona', true, () => waiting.getByRole('button', { name: /^Año nuevo.*(Reel|Motion)/s }).isVisible());
  await shot(page, 'trabajo-06-telefono-te-esperan');

  // La pieza se abre en el centro desde su fila y se cierra donde se estaba.
  await waiting.getByRole('button', { name: /^Año nuevo/ }).tap();
  const piece = page.getByRole('dialog', { name: 'Año nuevo' });
  await step('muestra el guion y deja aprobarlo', [reelProposal.script, 1], async () => [await piece.getByRole('textbox', { name: 'Guion' }).inputValue(), await piece.getByRole('button', { name: /^Aprobar/ }).count()]);
  await shot(page, 'trabajo-08-telefono-pieza');
  await piece.getByRole('button', { name: 'Cerrar la pieza' }).tap();
  await step('al cerrarla se sigue en la lista', [0, true], async () => [await piece.count(), await list.isVisible()]);

  // Sin nadie trabajando, lo que se escribe en su chat le llega al coordinador en el hilo que está en el centro, con la pieza citada.
  await waiting.getByRole('button', { name: /^Año nuevo/ }).tap();
  await piece.getByRole('button', { name: 'Pedir un cambio' }).tap();
  await detail.getByRole('textbox', { name: 'Escribe sobre esta pieza' }).fill('¿Cuánto dura?');
  await detail.getByRole('button', { name: 'Enviar', exact: true }).tap();
  await step('queda en la tarea, esperando respuesta', true, () => detail.getByText('Esperando respuesta').isVisible());
  const seen = new URL(page.url());
  await page.goto(`${seen.origin}/?vista=chat&perfil=squai&hilo=${seen.searchParams.get('hilo')}`);
  const feed = page.getByRole('log', { name: 'Mensajes' });
  await step('y en el hilo, con la pieza citada', [true, true], async () => [
    await feed.getByText('¿Cuánto dura?', { exact: true }).isVisible(), await feed.getByRole('list', { name: 'Piezas citadas' }).getByText('Año nuevo').isVisible(),
  ]);
});
