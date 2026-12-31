/**
 * Regresión de la memoria en el hilo (#226): la tarjeta de un aprendizaje, dónde se guarda y cómo queda en Memoria, con dos
 * perfiles. Se ejecuta sola: `node --test tests/memoria-en-el-hilo-navegador.test.ts`.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { useTool } from './support.ts';
import { closeMore, openApp, openMore, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = (page: Page, name: string) => captures && page.screenshot({ path: join(captures, `${name}.png`), fullPage: true });

const WARM = 'Cerrar con una pregunta cercana.';
const SHORT = 'Usar frases cortas.';
const NEVER = 'Empezar siempre con una broma.';

test('Un aprendizaje se guarda, se descarta o se promueve en su hilo y se ve en Memoria del perfil', options, async (t) => {
  let rule = '';
  const { page, url, ctx } = await openApp(t, ['Lago'], { hasTouch: true }, async (_page, ctx) => {
    ctx.executor = async (input: ExecutorInput) => {
      await useTool(input, 'proponer_aprendizaje', { propuesta: '', texto: rule, alcance: 'formato', valor: 'carrusel', pieza: '', motivo: 'Lo pidió la persona.', destino: '' });
      return { respuesta: 'Decídelo en la tarjeta.', piezas: [] };
    };
    ctx.workspace.profile('squai').write('bases', 'voz-y-tono.md', '# Voz y tono\n\nTono formal.\n', 'archivos');
  });
  page.setDefaultTimeout(15_000);
  const card = page.getByRole('region', { name: 'Guardar aprendizaje' }).last();
  const text = () => card.innerText();
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const say = async (next: string) => {
    rule = next;
    await page.goto(`${url}/?vista=chat&perfil=squai`);
    await page.getByRole('textbox', { name: 'Mensaje' }).fill('Recuérdalo de aquí en adelante');
    await page.getByRole('button', { name: 'Enviar' }).click();
    await page.getByRole('log', { name: 'Mensajes' }).getByText('Recuérdalo de aquí en adelante', { exact: true }).waitFor();
    await ctx.queue.work('chat');
    await card.waitFor();
  };
  const memory = async (profile: string) => {
    await page.goto(`${url}/?vista=biblioteca&perfil=${profile}`);
    await page.getByRole('group', { name: 'Vistas de la Biblioteca' }).getByRole('button', { name: /^Memoria/ }).click();
  };
  const listed = (rule: string) => page.locator('.sq-consulta').getByText(rule).count();

  await say(WARM);
  await step('la tarjeta dice la regla y a qué llega', [true, true, true], async () => {
    const shown = await text();
    return [WARM, 'Alcance: solo las piezas de Squai de formato carrusel', 'Por confirmar'].map((part) => shown.includes(part));
  });
  const whole = await openMore(card);
  await step('aparte dice de dónde sale y por qué', [true, true], async () => {
    const shown = await whole.innerText();
    return ['Origen: lo que pediste en el chat', 'Motivo: Lo pidió la persona.'].map((part) => shown.includes(part));
  });
  await closeMore(whole);
  await shot(page, '01-propuesta-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '02-propuesta-oscuro');
  await page.emulateMedia({ colorScheme: 'light' });
  await card.getByRole('button', { name: 'Guardar', exact: true }).focus();
  await page.keyboard.press('Enter');
  await step('al guardar queda confirmada', [true, 0], async () => [(await text()).includes('Confirmada'), await card.getByRole('button', { name: 'Guardar', exact: true }).count()]);
  const kept = await openMore(card);
  await step('aparte dice desde cuándo rige', true, async () => (await kept.innerText()).includes('Desde el siguiente encargo'));
  await closeMore(kept);
  await page.reload();
  await step('al volver al hilo sigue confirmada, una sola vez', [true, 1], async () => [(await text()).includes('Confirmada'), await page.getByRole('region', { name: 'Guardar aprendizaje' }).count()]);
  await shot(page, '03-guardada');
  await memory('squai');
  await step('Memoria lo muestra', 1, () => listed(WARM));
  await page.locator('.sq-consulta').getByText(WARM).click();
  await step('con su procedencia', [true, true], async () => {
    const shown = await page.locator('.sq-consulta').innerText();
    return [shown.includes('Origen: lo que pediste en el chat'), shown.includes('Motivo: Lo pidió la persona.')];
  });
  await shot(page, '04-memoria');
  await memory('lago');
  await step('el otro perfil no lo tiene', 0, () => listed(WARM));

  await say(NEVER);
  await card.getByRole('button', { name: 'Descartar' }).click();
  await step('queda descartado', true, async () => (await text()).includes('Descartada'));
  await memory('squai');
  await step('Memoria no muestra lo descartado', 0, () => listed(NEVER));

  // En el teléfono y con el teclado, se elige un documento en la lista de la app.
  await page.setViewportSize({ width: 390, height: 844 });
  await say(SHORT);
  const where = card.getByRole('combobox', { name: 'Guardar en' }).or(card.getByRole('button', { name: /Guardar en/ })).first();
  await step('la tarjeta cabe en el teléfono', true, fits);
  for (const button of [where, card.getByRole('button', { name: 'Guardar', exact: true })]) {
    const box = await button.boundingBox();
    assert.ok(box && box.height >= 40, `Alto del control: ${box?.height}`);
  }
  await where.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: 'Guía de voz y tono' }).waitFor();
  await shot(page, '05-destino-telefono');
  const search = page.getByRole('combobox', { name: 'Buscar guardar en' });
  await step('el buscador de destinos recibe el foco', true, () => search.evaluate((node) => node === document.activeElement));
  await search.pressSequentially('Guía de voz y tono');
  await step('la búsqueda resalta la guía antes de confirmar', 'Guía de voz y tono', () =>
    search.evaluate((node) => document.getElementById(node.getAttribute('aria-activedescendant') ?? '')?.textContent?.trim()));
  await search.press('Enter');
  await step('queda elegido el documento', true, async () => (await where.innerText()).includes('Guía de voz y tono'));
  await shot(page, '06-destino-elegido');
  const save = card.getByRole('button', { name: 'Guardar', exact: true });
  const pending = new Promise<import('playwright-core').Route>((resolve) => {
    void page.route('**/proposals/*/confirm', (route) => resolve(route), { times: 1 });
  });
  await save.tap();
  const request = await pending;
  await step('mientras se guarda no se puede repetir ni descartar', [true, true], async () => [
    await save.isDisabled(), await card.getByRole('button', { name: 'Descartar' }).isDisabled(),
  ]);
  await request.fulfill({ status: 409, json: { error: 'No se pudo guardar el aprendizaje.' } });
  await step('el error permite volver a intentar', [true, true], async () => [
    (await text()).includes('No se pudo guardar el aprendizaje.'), await save.isEnabled(),
  ]);
  await save.tap();
  await step('queda confirmado en el documento', true, async () => (await text()).includes('Confirmada'));
  const settled = await openMore(card);
  await step('dice en qué documento quedó', true, async () => (await settled.innerText()).includes('Guardado en «Guía de voz y tono»'));
  assert.match(ctx.workspace.profile('squai').read('bases', 'voz-y-tono.md') ?? '', /Tono formal\.\n\n- Solo en piezas de formato carrusel: Usar frases cortas\.\n$/);
  assert.doesNotMatch(ctx.workspace.profile('lago').read('bases', 'voz-y-tono.md') ?? '', /frases cortas/);
});
