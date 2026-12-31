import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { type Consent, fakeLinkedIn } from './linkedin-support.ts';
import { proposal, useTool } from './support.ts';
import { openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
async function shot(page: Page, name: string) {
  if (!captures) return;
  mkdirSync(captures, { recursive: true });
  await page.screenshot({ path: join(captures, `208-${name}.png`) });
}

/** La pantalla de LinkedIn: cada enlace es una decisión de la persona y vuelve a la app como lo hace LinkedIn. */
const provider = (back: string, state: string) => {
  const link = (name: string, query: Record<string, string>) => `<p><a href="${back}?${new URLSearchParams({ ...query, state }).toString().replaceAll('&', '&amp;')}">${name}</a></p>`;
  return `<!doctype html><title>LinkedIn</title><h1>Autorizar</h1>${[
    link('Aceptar las páginas', { code: 'dos' }),
    link('Aceptar las páginas otra vez', { code: 'otra-vez' }),
    link('Aceptar sin publicar', { code: 'corta' }),
    link('Cancelar', { error: 'user_cancelled_authorize', error_description: 'The user cancelled' }),
  ].join('')}`;
};

const PAGES: Consent = { pages: [['42', 'Squai'], ['77', 'Squai Learn']] };

test('Conectar LinkedIn desde el hilo, cancelar, elegir la página, cambiarla y reconectarla', options, async (t) => {
  const { page, session, url, ctx } = await openApp(t, ['Ana'], { hasTouch: true }, async (_page, ctx) => {
    fakeLinkedIn(ctx, { dos: PAGES, 'otra-vez': PAGES, corta: { ...PAGES, scope: 'r_basicprofile' } });
    ctx.executor = async (input) => {
      if (input.agent !== 'coordinador') return proposal;
      await useTool(input, 'mostrar_conexion', { red: 'linkedin' });
      return { respuesta: 'La cuenta se autoriza en LinkedIn.', piezas: [] };
    };
  });
  page.setDefaultTimeout(10_000);
  await session.route('https://www.linkedin.com/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: provider(`${url}/api/connections/linkedin/callback`, new URL(route.request().url()).searchParams.get('state') ?? ''),
    }),
  );
  const card = page.locator('section[aria-label="LinkedIn de Squai"]');
  const badge = async () => (await card.locator('.sq-tarjeta-titulo').innerText()).split('\n').at(-1)?.trim();
  const button = (name: string) => card.getByRole('button', { name, exact: true });
  const says = (text: string | RegExp) => () => card.getByText(text).isVisible();
  const authorize = async (from: string, decision: string) => {
    await button(from).click();
    await page.getByRole('link', { name: decision, exact: true }).click();
    await card.waitFor();
  };
  const place = () => {
    const query = new URL(page.url()).searchParams;
    return Promise.resolve([query.get('vista'), query.get('perfil'), query.get('hilo') === thread]);
  };
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  const chooser = card.getByRole('button', { name: /^Cuenta:/ });
  const next = async () => {
    await chooser.focus();
    await page.keyboard.press('Enter');
    // La lista toma el foco al abrirse: hasta entonces la flecha todavía es del botón.
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'listbox');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
  };

  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await page.getByRole('textbox').last().fill('Conecta LinkedIn');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await page.getByText('Conecta LinkedIn').last().waitFor();
  await ctx.queue.work('chat');
  await step('muestra que no hay cuenta', 'Sin conectar', badge);
  const thread = new URL(page.url()).searchParams.get('hilo');
  await step('dice que es una página y qué permisos se piden', true, says(/^Página de empresa\. Se piden permisos para publicar piezas/));

  await authorize('Conectar LinkedIn', 'Cancelar');
  await step('cancelar vuelve al hilo de origen', ['chat', 'squai', true], place);
  await step('cancelar lo dice en la tarjeta', true, says('Se canceló la autorización en LinkedIn.'));
  await step('cancelar deja la cuenta como estaba', 'Sin conectar', badge);

  await authorize('Conectar LinkedIn', 'Aceptar las páginas');
  await step('volver abre el hilo de origen', ['chat', 'squai', true], place);
  await step('la cuenta espera confirmación', 'Por confirmar', badge);
  await step('propone la primera página', 'Cuenta: Squai', () => chooser.getAttribute('aria-label'));
  await next();
  await step('elige otra página con el teclado', 'Cuenta: Squai Learn', () => chooser.getAttribute('aria-label'));
  await shot(page, '01-elegir-claro');
  await button('Usar esta cuenta').focus();
  await page.keyboard.press('Enter');
  await step('confirma con el teclado', 'Conectada', badge);
  await step('muestra qué permite', true, says(/^Página de empresa\. Permite publicar piezas, leer métricas y escribir el primer comentario\.$/));
  await step('la conexión sirve para publicar', 'Squai Learn', async () => ctx.store.getChannel('squai', 'linkedin')?.username);

  await authorize('Reconectar LinkedIn', 'Aceptar sin publicar');
  await step('sin permiso para publicar lo explica', true, says(/no dio permiso para publicar piezas/));
  await step('sin permiso conserva la cuenta', 'Conectada', badge);

  await authorize('Reconectar LinkedIn', 'Aceptar las páginas otra vez');
  await step('propone primero la página actual', 'Cuenta: Squai Learn', () => chooser.getAttribute('aria-label'));
  await chooser.tap();
  await page.getByRole('option', { name: 'Squai', exact: true }).tap();
  await step('avisa a cuál reemplaza', true, says(/Reemplaza a Squai Learn, que conserva su historial\./));
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '02-reemplazar-oscuro');
  await page.setViewportSize({ width: 390, height: 844 });
  await step('sin desborde horizontal en el teléfono', true, fits);
  await shot(page, '03-reemplazar-movil');
  await button('Descartar').tap();
  await step('descartar con un toque conserva la conexión', 'Conectada', badge);
  await step('descartar conserva la página', true, says('Squai Learn'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });

  ctx.store.disconnectChannel('squai', 'linkedin');
  await page.reload();
  await step('una cuenta sin acceso pide reconectar', 'Por reconectar', badge);
  await step('dice que no tiene acceso', true, says(/La cuenta no tiene acceso\./));
  assert.deepEqual(ctx.store.listChannels('ana'), []);
});
