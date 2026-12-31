/** Una investigación con lista se reintenta desde Producción sin mostrar fuentes ni saldo. */
import { test } from 'node:test';
import type { BrowserContextOptions } from 'playwright-core';
import { InputError } from '../src/server/domain.ts';
import { useTool } from './support.ts';
import { capture, openApp, options, step } from './web-support.ts';

const [UNO, DOS, TRES] = ['https://uno.test/informe', 'https://dos.test/b', 'https://tres.test/c'];

const VIEWS: [string, BrowserContextOptions][] = [
  ['escritorio, claro', {}],
  ['teléfono, oscuro', { viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true, isMobile: true }],
];

for (const [name, context] of VIEWS) {
  test(`el panel no muestra fuentes ni saldo, y se vuelve a intentar con el teclado (${name})`, options, async (t) => {
    let fails = true;
    const { page, ctx, url } = await openApp(t, [], context, async (_page, ctx) => {
      ctx.readPage = async (address) => {
        if (address === DOS) throw new InputError('La página no existe.');
        return { url: address, title: address === UNO ? 'Informe de inventario' : '', text: 'Texto' };
      };
      ctx.executor = async (input) => {
        if (input.agent === 'coordinador') {
          await useTool(input, 'encargar_investigacion', { encargo: 'Qué dicen las tres', referencias: [], fuentes: [UNO, DOS, TRES] });
          return { respuesta: 'En marcha.', piezas: [] };
        }
        input.onUsage?.({ cost_usd: 1, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id: 's' });
        if (fails) throw new Error('Se cortó');
        return { aclaracion: '', resumen: 'Coinciden.', hipotesis: [], referencias: [], fuentes: [{ url: UNO, titulo: 'Informe', dato: 'La cifra' }] };
      };
    });
    page.setDefaultTimeout(10_000);
    await page.goto(`${url}/?vista=chat&perfil=squai`);
    const feed = page.getByRole('log', { name: 'Mensajes' });
    const composer = page.getByRole('textbox', { name: 'Mensaje' });
    await composer.fill(`Compara ${UNO}, ${DOS} y ${TRES}`);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await step('el mensaje llega', true, async () => ctx.store.activeJobs().length > 0);
    await ctx.queue.work('chat');
    await ctx.queue.work('encargo');
    await feed.getByRole('button', { name: /^Investigación/ }).click();

    const panel = page.getByRole('complementary', { name: 'Investigación', exact: true });
    const hidden = () => step('ni fuentes ni saldo en pantalla', 0, () => panel.getByText(/Saldo|Pendiente|uno\.test\/|No se pudo leer/).count());
    await hidden();
    while (await ctx.queue.work('encargo'));
    await panel.getByRole('button', { name: 'Reintentar' }).waitFor();
    await hidden();
    await capture(page, `investigacion-fallo-${name}`);

    fails = false;
    await panel.getByRole('button', { name: 'Reintentar' }).focus();
    await page.keyboard.press('Enter');
    await step('vuelve a la cola', true, async () => ctx.store.activeJobs().length > 0);
    await ctx.queue.work('encargo');
    await step('termina en el mismo encargo', true, () => panel.getByText('Terminado', { exact: true }).isVisible());
    // En el teléfono el panel ocupa la pantalla: el chat está en su pestaña.
    if (context.isMobile) await page.getByRole('button', { name: 'Estudio' }).click();
    await step('el chat sigue disponible', false, () => composer.isDisabled());
  });
}
