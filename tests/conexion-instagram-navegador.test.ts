import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { graphInstagram } from '../src/server/instagram.ts';
import { fakeMeta, META } from './instagram-support.ts';
import { proposal, reach, useTool } from './support.ts';
import { openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
async function shot(page: Page, name: string) {
  if (!captures) return;
  mkdirSync(captures, { recursive: true });
  await page.screenshot({ path: join(captures, `207-${name}.png`) });
}

/** La pantalla de Instagram: cada enlace es una decisión de la persona y vuelve a la app como lo hace Meta. */
const provider = (back: string, state: string) => {
  const link = (name: string, query: Record<string, string>) => `<p><a href="${back}?${new URLSearchParams({ ...query, state }).toString().replaceAll('&', '&amp;')}">${name}</a></p>`;
  return `<!doctype html><title>Instagram</title><h1>Autorizar</h1>${[
    link('Aceptar una cuenta', { code: 'una' }),
    link('Aceptar dos cuentas', { code: 'dos' }),
    link('Aceptar sin publicar', { code: 'corta' }),
    link('Cancelar', { error: 'access_denied', error_reason: 'user_denied', error_description: 'Permissions error.' }),
  ].join('')}`;
};

test('Conectar Instagram desde el hilo, cancelar, elegir la cuenta, cambiarla y reconectarla', options, async (t) => {
  const { page, session, url, ctx } = await openApp(t, ['Ana'], { hasTouch: true }, async (_page, ctx) => {
    ctx.networks.instagram = graphInstagram({
      ...ctx,
      fetch: fakeMeta({
        una: { accounts: [['178', 'heysquai']] },
        dos: { accounts: [['178', 'heysquai'], ['200', 'squaieducacion']] },
        corta: { accounts: [['200', 'squaieducacion']], scopes: ['instagram_basic'] },
      }),
    });
    const compose = ctx.executor;
    ctx.executor = async (input) => {
      if (input.writable) return compose(input);
      if (input.agent !== 'coordinador') return proposal;
      await useTool(input, 'mostrar_conexion', { red: 'instagram' });
      return { respuesta: 'La cuenta se autoriza en Instagram.', piezas: [] };
    };
  }, META);
  page.setDefaultTimeout(10_000);
  await session.route('https://www.facebook.com/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: provider(`${url}/api/connections/instagram/callback`, new URL(route.request().url()).searchParams.get('state') ?? ''),
    }),
  );
  const card = page.locator('section[aria-label="Instagram de Squai"]');
  const badge = async () => (await card.locator('.sq-tarjeta-titulo').innerText()).split('\n').at(-1)?.trim();
  const button = (name: string) => card.getByRole('button', { name, exact: true });
  const says = (text: string | RegExp) => () => card.getByText(text).isVisible();
  const authorize = async (from: string, decision: string) => {
    await button(from).click();
    await page.getByRole('link', { name: decision }).click();
    await card.waitFor();
  };
  const place = () => {
    const query = new URL(page.url()).searchParams;
    return Promise.resolve([query.get('vista'), query.get('perfil'), query.get('hilo') === thread]);
  };
  const inView = () => card.evaluate((node) => {
    const { top, bottom } = node.getBoundingClientRect();
    return top < window.innerHeight && bottom > 0;
  });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await page.getByRole('textbox').last().fill('Conecta Instagram');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await page.getByText('Conecta Instagram').last().waitFor();
  await ctx.queue.work('chat');
  await step('muestra que no hay cuenta', 'Sin conectar', badge);
  const thread = new URL(page.url()).searchParams.get('hilo');
  await step('dice qué permisos se piden', true, says(/Se piden permisos para publicar piezas/));

  await authorize('Conectar Instagram', 'Cancelar');
  await step('cancelar vuelve al hilo de origen', ['chat', 'squai', true], place);
  await step('cancelar lo dice en la tarjeta', true, says('Se canceló la autorización en Instagram.'));
  await step('cancelar deja la cuenta como estaba', 'Sin conectar', badge);

  await authorize('Conectar Instagram', 'Aceptar una cuenta');
  await step('volver abre el hilo de origen', ['chat', 'squai', true], place);
  await step('la tarjeta queda a la vista', true, inView);
  await step('la cuenta espera confirmación', 'Por confirmar', badge);
  await step('muestra la cuenta autorizada', true, says('@heysquai'));
  await shot(page, '01-confirmar-claro');
  await button('Usar esta cuenta').focus();
  await page.keyboard.press('Enter');
  await step('confirma con el teclado', 'Conectada', badge);
  await step('muestra qué permite', true, says(/^Permite publicar piezas, leer métricas y escribir el primer comentario\.$/));
  await step('la conexión sirve para publicar', '@heysquai', async () => `@${ctx.store.getChannel('squai', 'instagram')?.username}`);

  await authorize('Reconectar Instagram', 'Aceptar sin publicar');
  await step('sin permiso para publicar lo explica', true, says(/no dio permiso para publicar piezas/));
  await step('sin permiso conserva la cuenta', 'Conectada', badge);

  // Volver con el botón del navegador no deja la tarjeta bloqueada.
  await button('Reconectar Instagram').click();
  await page.getByRole('heading', { name: 'Autorizar' }).waitFor();
  await page.goBack();
  await step('volver atrás permite intentarlo de nuevo', true, () => button('Reconectar Instagram').isEnabled());

  await reach(ctx, 'aprobada');
  await authorize('Reconectar Instagram', 'Aceptar dos cuentas');
  const chooser = card.getByRole('button', { name: /^Cuenta:/ });
  await step('propone primero la cuenta actual', 'Cuenta: @heysquai', () => chooser.getAttribute('aria-label'));
  await chooser.focus();
  await page.keyboard.press('Enter');
  // La lista toma el foco al abrirse: hasta entonces la flecha todavía es del botón.
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'listbox');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await step('elige otra cuenta con el teclado', 'Cuenta: @squaieducacion', () => chooser.getAttribute('aria-label'));
  await step('avisa a cuál reemplaza', true, says(/Reemplaza a @heysquai, que conserva su historial\./));
  await step('avisa que lo aprobado para la otra no sale solo', true, says(/1 publicación pendiente no saldrá hasta que confirmes su pieza otra vez\./));
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '02-elegir-oscuro');
  await page.setViewportSize({ width: 390, height: 844 });
  await step('sin desborde horizontal en el teléfono', true, fits);
  await shot(page, '03-elegir-movil');
  await button('Descartar').tap();
  await step('descartar con un toque conserva la conexión', 'Conectada', badge);
  await step('descartar conserva la cuenta', true, says('@heysquai'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });

  ctx.store.disconnectChannel('squai', 'instagram');
  await page.reload();
  await step('una cuenta sin acceso pide reconectar', 'Por reconectar', badge);
  await step('dice que no tiene acceso', true, says(/La cuenta no tiene acceso\./));
  await shot(page, '04-reconectar');
  assert.deepEqual(ctx.store.listChannels('ana'), []);
});
