/** El trabajo de la IA junto al chat: la tarjeta corta en el hilo y el panel de la derecha, en escritorio y en el teléfono. */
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

test('en escritorio el trabajo se ve a la derecha: la lista, su detalle, detenerlo y volver a correrlo', options, async (t) => {
  const { page, ctx, item, behind, card, emit, settled } = await scene(t);
  const list = page.getByRole('dialog', { name: 'Trabajo', exact: true });
  const detail = page.getByRole('dialog', { name: 'Año nuevo', exact: true });
  const group = (name: string) => list.getByRole('region', { name, exact: true });

  await step('el panel se abre solo, sin quitarle el foco a la caja del chat', [true, true], async () => [
    await group('En curso').getByRole('button', { name: /Año nuevo/ }).isVisible(),
    await page.getByRole('dialog').evaluateAll((panels) => panels.every((panel) => !panel.contains(document.activeElement))),
  ]);
  await step('dice detrás de cuál espera la otra', true, () => group('En espera').getByText('Empieza cuando termine «Año nuevo».').isVisible());
  await step('el chat sigue usable al lado', true, () => page.getByRole('textbox', { name: 'Mensaje' }).isEnabled());
  await shot(page, 'trabajo-01-lista-claro');

  emit(['tool', 'Read', { file_path: '/x' }], ['tool_result', '', 'texto'], ['tool', 'Skill', { skill: 'x' }]);
  await step('la tarjeta dice qué hace ahora', [true, 1], async () => [
    await card.getByText('Consultando una guía').first().isVisible(), await card.getByText('En curso', { exact: true }).count(),
  ]);
  await card.getByRole('button').click();
  await step('la tarjeta abre su detalle: qué hace, lo terminado y cómo detenerlo', [true, true, 1], async () => [
    await detail.getByText('Consultando una guía').isVisible(), await detail.getByText('Leyó los materiales').isVisible(), await detail.getByRole('button', { name: 'Detener' }).count(),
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
  const helper = page.getByRole('dialog', { name: 'Crítico', exact: true });
  emit(['tool_result', '', '- El título no se lee', { call: 'a' }]);
  await step('por dentro dice qué le pidieron, qué hizo y con qué volvió, y no se le puede escribir', [true, true, true, 0], async () => [
    await helper.getByText('Mira la pieza terminada').isVisible(), await helper.getByText('Leyó los materiales').isVisible(),
    await helper.getByRole('region', { name: 'Lo que encontró' }).getByText('El título no se lee').isVisible(), await helper.getByRole('textbox').count(),
  ]);
  await shot(page, 'trabajo-02b-subagente-claro');
  await helper.getByRole('button', { name: 'Volver', exact: true }).click();
  await detail.waitFor();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, 'trabajo-03-detalle-oscuro');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

  await detail.getByRole('button', { name: 'Volver', exact: true }).click();
  await list.waitFor();
  await group('En curso').getByRole('button', { name: /Año nuevo/ }).click();
  await detail.getByRole('button', { name: 'Detener' }).click();
  await settled;
  await step('al detenerlo lo dice y deja volver a correrlo', [true, 1], async () => [
    await detail.getByText('Detenido', { exact: true }).isVisible(), await detail.getByRole('button', { name: 'Volver a correr' }).count(),
  ]);
  await detail.getByRole('button', { name: 'Volver a correr' }).click();
  await step('vuelve a la cola, detrás de la que ya esperaba', true, () => detail.getByText('Empieza cuando termine «Tres errores».').isVisible());
  assert.equal(ctx.store.latestJob(item)?.status, 'queued');
  assert.equal(ctx.store.latestJob(behind)?.status, 'queued');

  await page.reload();
  await step('al recargar sigue abierto en el mismo trabajo', true, () => detail.isVisible());
  await detail.getByRole('button', { name: 'Cerrar panel' }).click();
  await step('cerrado, no se vuelve a abrir solo', [0, true], async () => [await page.getByRole('dialog').count(), await page.getByRole('button', { name: 'Trabajo · 2' }).isVisible()]);
  await page.reload();
  await page.getByRole('button', { name: 'Trabajo · 2' }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.getByRole('button', { name: 'Trabajo · 2' }).click();
  await step('el botón lo abre otra vez', true, () => list.isVisible());
});

test('en el teléfono el panel tapa el chat solo si se pide, y volver atrás lo cierra', options, async (t) => {
  const { page, card, finish } = await scene(t, { viewport: { width: 390, height: 844 }, hasTouch: true });
  const list = page.getByRole('dialog', { name: 'Trabajo', exact: true });
  const detail = page.getByRole('dialog', { name: 'Año nuevo', exact: true });
  await page.getByRole('button', { name: 'Trabajo · 2' }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0, 'no se abre solo');
  await shot(page, 'trabajo-04-telefono-chat');
  await card.getByRole('button').tap();
  await detail.waitFor();
  await step('nada se sale de la pantalla', true, () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await shot(page, 'trabajo-05-telefono-detalle');
  await page.goBack();
  await step('volver atrás lo cierra', 0, () => page.getByRole('dialog').count());
  await page.getByRole('button', { name: 'Trabajo · 2' }).tap();
  await list.waitFor();
  await list.getByRole('button', { name: 'Cerrar panel' }).tap();

  await finish(structuredClone(reelProposal));
  await step('al terminar, la tarjeta pide la aprobación sin recargar', 1, () => card.getByRole('button', { name: 'Aprobar y producir' }).count());
  await page.getByRole('button', { name: /^Trabajo/ }).tap();
  await step('y el panel la pone entre lo que espera a la persona', true, () => list.getByRole('region', { name: 'Te esperan' }).getByText(/Aprobar la preproducción/).isVisible());
  await shot(page, 'trabajo-06-telefono-te-esperan');
});
