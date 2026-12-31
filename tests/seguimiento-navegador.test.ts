/** El seguimiento de un trabajo en su tarea: se abre con el teclado, dice lo que se sabe y lo que falta, y lleva a donde se pidió. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BrowserContextOptions } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { retry } from '../src/server/assignments.ts';
import { start } from '../src/server/chat.ts';
import { activate, useTool } from './support.ts';
import { capture, openApp, options, step } from './web-support.ts';

const SIZES: Record<string, BrowserContextOptions> = {
  escritorio: { viewport: { width: 1440, height: 900 } },
  telefono: { viewport: { width: 390, height: 844 }, hasTouch: true },
};

for (const [size, context] of Object.entries(SIZES)) {
  test(`el seguimiento de un encargo sin pieza, en ${size}`, options, async (t) => {
    let tries = 0;
    let assignment = '';
    const { page, url } = await openApp(t, [], context, async (_page, ctx) => {
      activate(ctx);
      ctx.executor = async (input: ExecutorInput) => {
        if (input.agent === 'coordinador') {
          await useTool(input, 'encargar_idea', { encargo: 'Una idea sobre inventario', referencias: [] });
          return { respuesta: 'En marcha.', piezas: [] };
        }
        tries += 1;
        input.onTrace?.({
          model: 'claude-sonnet-5-6', version: '2.1.358', retries: 0, cache_minutes: 5, helpers: [{ id: 'a', agent: 'critico' }],
          calls: [{ at_ms: 1, input: 1000, cache_read: 0, cache_write: 0 }, { at_ms: 2, input: 500, cache_read: 0, cache_write: 0, helper: 'a' }],
        });
        if (tries === 1) throw new Error('SENUELO-ERROR');
        input.onUsage?.({ cost_usd: 0.15, input_tokens: 1500, output_tokens: 20, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1200, session_id: 's' });
        return { aclaracion: '¿Para qué red?', idea: { title: 'x', message: 'x', pillar: '', format: 'post', service: '', funnel: '', cta: '', hook: '', situation: '', scheduled_at: '', channels: [] }, motivo: '', referencias: [] };
      };
      const thread = start(ctx, 'squai', { text: 'Dame una idea', key: crypto.randomUUID(), refs: [] });
      await ctx.queue.work('chat');
      const [made] = ctx.store.coordination.assignments(thread.id);
      assignment = made.id;
      await ctx.queue.work('encargo');
      retry(ctx, 'squai', made.id);
      await ctx.queue.work('encargo');
    });
    page.setDefaultTimeout(10_000);
    await page.goto(`${url}/?vista=principal&perfil=squai&trabajo=encargo-${assignment}`);
    const trail = page.getByRole('region', { name: 'Seguimiento', exact: true });
    const toggle = trail.getByRole('button', { name: 'Seguimiento', exact: true });
    await toggle.focus();
    await page.keyboard.press('Enter');
    const run = (name: string) => trail.getByRole('region', { name, exact: true }).getByRole('region', { name: 'Intento 1', exact: true });
    const [first, second] = [run('Encargo del chat (1 de 2)'), run('Encargo del chat (2 de 2)')];
    await step('cada ejecución dice cómo cerró, y lo que no se informó no es cero', [true, true, true, true], async () => [
      await first.getByText('Falló', { exact: true }).isVisible(),
      await first.getByText('Gasto desconocido', { exact: false }).isVisible(),
      await second.getByText('Terminó', { exact: true }).isVisible(),
      await second.getByText(/Crítico: 1 llamada/).isVisible(),
    ]);
    await step('el total avisa que falta información', true, () => trail.getByText(/Falta información: pudo ser más/).isVisible());
    assert.equal(await trail.getByText(/Entregó|SENUELO/).count(), 0, 'no inventa una entrega ni muestra el error');
    await step('nada se sale de la pantalla', true, () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      await toggle.scrollIntoViewIfNeeded();
      await capture(page, `seguimiento-${size}-${theme}`);
    }
    const asked = trail.getByRole('button', { name: 'Ver dónde se pidió' });
    await asked.focus();
    await page.keyboard.press('Enter');
    await step('lleva al mensaje donde se pidió', true, () => page.getByRole('log', { name: 'Mensajes' }).getByText('Dame una idea', { exact: true }).isVisible());
  });
}
