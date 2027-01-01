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
        // El guion, la música y lo demás los responde el productor de prueba.
        if (!input.writable) return videoAnswer(ctx.store, ctx.config.dataDir, input, null);
        made += 1;
        writeFileSync(join(input.writable, 'index.html'), VIDEO_HTML);
        return { copies: copies('Copy'), revision: made === 1 ? 'Abrí con el dato del faro.' : 'El cierre dura un segundo menos.', learning: '', learning_scope: 'formato' };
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
    await capture(page, `ver-trabajo-${size}-02-hilo`);
    await work.getByRole('button', { name: 'Ver versiones anteriores' }).click();
    await step('y se abre ahí mismo, con lo que se pidió entonces', [true, true], async () => [
      await work.getByText('Abrí con el dato del faro.').isVisible(), await work.getByText('Cómo orienta un faro').isVisible(),
    ]);
    await dark(page, `ver-trabajo-${size}-03-versiones-oscuro`);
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
    await capture(page, `ver-trabajo-${size}-04-pieza`);
    await center.getByRole('button', { name: 'Ver trabajo' }).click();
    await work.waitFor();
    await back();
    await step('desde la pieza, a la pieza', [0, true], async () => [await work.count(), await center.getByRole('button', { name: 'Ver trabajo' }).isVisible()]);
    await closePiece(page);

    if (size !== 'amplia') await page.getByRole('button', { name: /^Producción/ }).first().click();
    const row = list.getByRole('region', { name: 'Por aprobar' });
    await row.getByRole('button', { name: `Ver trabajo: ${TITLE}` }).waitFor();
    await capture(page, `ver-trabajo-${size}-05-produccion`);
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
