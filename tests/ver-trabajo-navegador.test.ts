/** «Ver trabajo»: desde la tarjeta, la pieza y Producción se llega al mismo hilo del productor, y volver lleva a donde se abrió. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { activate, copies, produceNew, useTool, VIDEO_HTML, videoAnswer } from './support.ts';
import { capture, closePiece, openApp, openPiece, options, step } from './web-support.ts';

const TITLE = 'Faro azul';
const ORDER = `Mira la pieza terminada como alguien que la ve por primera vez.\n${'Anota lo que no se entiende, lo que no se alcanza a leer y lo que sobra. '.repeat(6)}`;
const FOUND = ['El título no se alcanza a leer.', ...Array.from({ length: 8 }, (_, index) => `Detalle ${index + 1}: el texto pasa muy rápido para leerlo completo en un teléfono.`), 'El resto funciona.'].join('\n\n');
const REPORT = ['El cierre dura un segundo menos.', ...Array.from({ length: 8 }, (_, index) => `Revisión ${index + 1}: comprobé el ritmo, el tamaño del texto y el audio en ese tramo.`), 'Nada más cambió.'].join('\n\n');
const SIZES = [
  ['amplia', { width: 1440, height: 900 }],
  ['mediana', { width: 900, height: 900 }],
  ['teléfono', { width: 390, height: 844 }],
] as const;

for (const [size, viewport] of SIZES) {
  test(`en una ventana ${size}, el hilo del productor se abre desde los tres sitios y dice qué se pidió y qué hizo`, options, async (t) => {
    let made = 0;
    let piece = '';
    const { page, url, ctx } = await openApp(t, [], { viewport }, async (_page, ctx, clock) => {
      activate(ctx);
      ctx.executor = async (input: ExecutorInput) => {
        if (input.agent === 'coordinador') {
          await useTool(input, 'proponer_ajuste', { pieza: piece, indicacion: 'Cierre más corto', laminas: [], instantes: [], version: 0, guion: 'igual' });
          return { respuesta: 'Lo corrijo.', piezas: [] };
        }
        if (/¿Por qué abriste/.test(input.prompt)) return { respuesta: 'Porque el dato detiene el dedo.', cambia: [] };
        // El guion, la música y lo demás los responde el productor de prueba.
        if (!input.writable) return videoAnswer(ctx.store, ctx.config.dataDir, input, null);
        input.onSession?.(input.session?.resume ?? 'productor-1');
        made += 1;
        if (made === 2) {
          const emit = (kind: 'tool' | 'tool_result', name: string, body: unknown, of = {}) => input.onEvent?.({ kind, name, body: typeof body === 'string' ? body : JSON.stringify(body), ...of });
          emit('tool', 'Read', { file_path: '/x' });
          emit('tool_result', '', 'texto');
          for (const [call, name] of [['toolu_01a', 'critico'], ['toolu_01b', 'foto']]) {
            emit('tool', 'Agent', { subagent_type: name, prompt: ORDER }, { call });
            emit('tool', `${name} · Read`, {}, { call: `${call}1`, helper: call });
            emit('tool_result', '', 'texto', { call: `${call}1`, helper: call });
            emit('tool_result', '', FOUND, { call });
          }
        }
        writeFileSync(join(input.writable, 'index.html'), VIDEO_HTML);
        return { copies: copies('Copy'), revision: made === 1 ? 'Abrí con el dato del faro.' : REPORT, learning: '', learning_scope: 'formato' };
      };
      piece = lifecycle.create(ctx, { title: TITLE, format: 'motion', message: 'Cómo orienta un faro', profile_id: 'squai' }).id;
      const first = await produceNew(ctx, piece);
      assert.equal(first.status, 'revision', first.error ?? '');
      // Lo que se pida desde aquí es posterior a su aprobación.
      clock.advance(60_000);
    });
    page.setDefaultTimeout(10_000);
    const feed = page.getByRole('log', { name: 'Mensajes' });
    const work = page.getByRole('complementary', { name: TITLE, exact: true });
    const list = page.getByRole('complementary', { name: 'Producción', exact: true });
    const back = () => work.getByRole('button', { name: 'Volver', exact: true }).click();
    const shown = () => page.getByRole('complementary').count();

    await page.goto(`${url}/?vista=principal&perfil=squai`);
    await page.getByRole('textbox', { name: 'Mensaje' }).fill('Acorta el cierre');
    await page.getByRole('button', { name: 'Enviar' }).click();
    await feed.getByText('Acorta el cierre', { exact: true }).waitFor();
    await ctx.queue.work('chat');
    const card = feed.getByRole('region', { name: `Ajustar el video «${TITLE}»` });
    await card.getByRole('button').first().click();
    await step('se pone a corregir', 'ajustes', async () => ctx.store.getItem(piece)?.status);
    await ctx.queue.work();
    const done = ctx.store.getItem(piece);
    assert.deepEqual([done?.status, done?.iteration], ['revision', 2], done?.error ?? '');

    const see = card.getByRole('button', { name: /^Ver trabajo/ });
    await see.waitFor();
    await capture(page, `ver-trabajo-${size}-01-tarjeta`);
    await see.click();
    await step('dice qué se pidió, quién lo encargó y qué contó el productor', [true, true, true, true], async () => [
      await work.getByText('Cierre más corto').first().isVisible(), await work.getByText('Lo encargó el coordinador.').isVisible(),
      await work.getByText('El cierre dura un segundo menos.').isVisible(), await work.getByText('Versión 2', { exact: true }).first().isVisible(),
    ]);
    await step('lo de antes no se ve de entrada', 0, () => work.getByText('Abrí con el dato del faro.').count());
    await step('lo que hizo va cerrado en una línea, y dice que tuvo ayuda', [1, 0], async () => [
      await work.getByRole('button', { name: /^Trabajó \d+ s con 2 subagentes$/ }).count(), await work.getByRole('button', { name: /^Crítico/ }).count(),
    ]);
    await step('de un informe largo se ve el principio', ['false', false], async () => [
      await work.getByRole('button', { name: 'Ver más' }).getAttribute('aria-expanded'), await work.getByText('Nada más cambió.').evaluate((node) => node.getBoundingClientRect().top < node.closest('.sq-extenso')!.getBoundingClientRect().bottom),
    ]);
    await capture(page, `ver-trabajo-${size}-02-hilo`);
    await work.getByRole('button', { name: /^Trabajó/ }).click();
    await step('abierta, los subagentes son una línea más', [true, 2], async () => [await work.getByText('Leyó los materiales').isVisible(), await work.getByRole('list', { name: 'Lo que hizo' }).getByRole('button').count()]);
    await capture(page, `ver-trabajo-${size}-08-pasos`);
    await dark(page, `ver-trabajo-${size}-08-pasos-oscuro`);
    await work.getByRole('button', { name: /^Crítico/ }).click();
    const helper = page.getByRole('complementary', { name: 'Crítico', exact: true });
    await step('un subagente se ve igual por dentro', [1, 2, true], async () => [
      await helper.getByRole('button', { name: /^Trabajó/ }).count(), await helper.getByRole('button', { name: 'Ver más' }).count(), await helper.getByText('El título no se alcanza a leer.').isVisible(),
    ]);
    await capture(page, `ver-trabajo-${size}-09-subagente`);
    await helper.getByRole('button', { name: 'Ver más' }).first().click();
    await step('y lo largo se abre en su sitio', 1, () => helper.getByRole('button', { name: 'Ver menos' }).count());
    await page.goBack();
    await step('atrás en el navegador vuelve al productor', [true, 0], async () => [await work.isVisible(), await helper.count()]);
    await work.getByRole('button', { name: /^Trabajó/ }).click();
    await work.getByRole('button', { name: /^Crítico/ }).click();
    await page.reload();
    await step('al recargar sigue abierto el subagente', true, () => helper.isVisible());
    await helper.getByRole('button', { name: 'Volver', exact: true }).click();
    await step('y su «Volver» también', true, () => work.isVisible());
    await work.getByRole('button', { name: 'Ver versiones anteriores' }).click();
    await step('y se abre ahí mismo, con lo que se pidió entonces', [true, true], async () => [
      await work.getByText('Abrí con el dato del faro.').isVisible(), await work.getByText('Cómo orienta un faro').isVisible(),
    ]);
    await dark(page, `ver-trabajo-${size}-03-versiones-oscuro`);
    // Al productor se le escribe ahí mismo, y responde sin pasar por el chat.
    const box = work.getByRole('textbox', { name: 'Escribe al productor' });
    await box.fill('¿Por qué abriste con un dato?');
    await work.getByRole('button', { name: 'Enviar', exact: true }).click();
    await step('espera la respuesta', true, () => work.getByText('Esperando respuesta').isVisible());
    await ctx.queue.work('chat');
    await step('responde en el hilo, y el chat queda como estaba', [true, 0], async () => [
      await work.getByText('Porque el dato detiene el dedo.').isVisible(), await feed.getByText('¿Por qué abriste con un dato?').count(),
    ]);
    await capture(page, `ver-trabajo-${size}-04-respuesta`);
    await step('nada se sale de la pantalla', true, () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

    await work.getByRole('button', { name: 'Ver en el chat' }).click();
    await step('el origen es el mensaje del chat', true, () => feed.getByText('Acorta el cierre', { exact: true }).isVisible());
    await page.goBack();
    await work.waitFor();
    await back();
    await step('volver lleva a donde se abrió desde la tarjeta', size === 'amplia' ? [1, true] : [0, true], async () => [await shown(), await see.isVisible()]);

    await openPiece(page, piece);
    const center = page.getByRole('dialog', { name: TITLE, exact: true });
    await center.getByRole('button', { name: 'Ver trabajo' }).waitFor();
    await capture(page, `ver-trabajo-${size}-05-pieza`);
    await center.getByRole('button', { name: 'Ver trabajo' }).click();
    await work.waitFor();
    await back();
    await step('desde la pieza, a la pieza', [0, true], async () => [await work.count(), await center.getByRole('button', { name: 'Ver trabajo' }).isVisible()]);
    // Lo que se señala de la pieza va al coordinador, y la caja dice quién lo lee.
    await center.getByRole('button', { name: 'Pedir un cambio', exact: true }).click();
    await step('la caja es la del coordinador', [true, true], async () => [
      await work.getByText('Lo lee el coordinador.').isVisible(), await work.getByRole('textbox', { name: 'Escribe sobre esta pieza' }).isVisible(),
    ]);
    await capture(page, `ver-trabajo-${size}-07-pedir`);
    await work.getByRole('button', { name: 'Escribir al productor' }).click();
    await step('y se puede pasar a la del productor', true, () => box.isVisible());
    await back();
    await closePiece(page);

    if (size !== 'amplia') await page.getByRole('button', { name: /^Producción/ }).first().click();
    const row = list.getByRole('region', { name: 'Por aprobar' });
    await row.getByRole('button', { name: `Ver trabajo: ${TITLE}` }).waitFor();
    await capture(page, `ver-trabajo-${size}-06-produccion`);
    await row.getByRole('button', { name: `Ver trabajo: ${TITLE}` }).click();
    await work.waitFor();
    await back();
    await step('desde Producción, a la lista', true, () => list.isVisible());
    await row.getByRole('button', { name: new RegExp(`^${TITLE}`) }).click();
    await step('y la fila sigue abriendo la pieza', true, () => center.isVisible());
  });
}

async function dark(page: Page, name: string) {
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await capture(page, name);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
}
