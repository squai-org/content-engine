/**
 * Regresión de la identidad, la voz y el tono de un perfil: se consultan en Marca y solo cambian al confirmar una
 * propuesta en el chat. Se ejecuta sola: `node --test tests/marca-por-chat-navegador.test.ts`.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { proposal, useTool } from './support.ts';
import { openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = (page: Page, name: string) => captures && page.screenshot({ path: join(captures, `${name}.png`), fullPage: true });

const VOICE = '# Voz y tono\n\nTono formal.\n\nEscribe en español.\n';
const TOKENS = ":root {\n  --fondo: #0b0b0f;\n  --acento: #7c8cff;\n  --fuente: 'Inter', sans-serif;\n}\n";
const PALETTE = { grass: '#0B9D4A', river: '#3F6BB4', red: '#EB4E1B', sunshine: '#EEC626', panther: '#1F2227' };
const edit = (archivo: string, anterior: string, instruccion: string) => ({ archivo, seccion: '', anterior, instruccion, restaurar: 0 });

test('La identidad, la voz y el tono se consultan en Marca y cambian al confirmar en el chat', options, async (t) => {
  let call: [string, Record<string, unknown>] = ['', {}];
  const { page, url, ctx } = await openApp(t, ['Lago'], {}, async (_page, ctx) => {
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent !== 'coordinador') return proposal;
      await useTool(input, ...call);
      return { respuesta: 'Confírmalo en la tarjeta.', piezas: [] };
    };
    for (const id of ['squai', 'lago']) {
      const files = ctx.workspace.profile(id);
      files.write('bases', 'voz-y-tono.md', VOICE, 'archivos');
      files.write('templates', 'tokens.css', TOKENS, 'archivos');
      files.write('bases', 'DESIGN.md', '---\ncolors: {}\n---\n\n# Marca de video\n', 'archivos');
    }
  });
  page.setDefaultTimeout(15_000);
  const main = page.locator('.sq-consulta');
  const card = (name: RegExp) => page.getByRole('region', { name }).last();
  const visible = (text: string | RegExp) => main.getByText(text).first().isVisible();
  const openSkill = async (skill: string, profile = 'squai') => {
    await page.goto(`${url}/?vista=biblioteca&perfil=${profile}`);
    await page.getByRole('group', { name: 'Vistas de la Biblioteca' }).getByRole('button', { name: /^Marca/ }).click();
    await main.locator(`[data-entry="marca:skill/${skill}"]`).click();
  };
  const say = async (text: string, next: typeof call) => {
    call = next;
    await page.goto(`${url}/?vista=chat&perfil=squai`);
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await page.getByRole('log', { name: 'Mensajes' }).getByText(text, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  await openSkill('identidad-visual');
  await step('Identidad visual muestra sus valores vigentes', [true, true, true, true], () =>
    Promise.all(['Logo', 'Paleta', 'Tipografía', 'Composición'].map((name) => main.getByRole('region', { name, exact: true }).isVisible())));
  await step('la paleta y la tipografía son las del perfil', [true, true], async () => [await visible('#7c8cff · Imágenes'), await visible("'Inter', sans-serif")]);
  await step('la skill no se edita', [0, 0], async () => [
    await main.locator('input, textarea, select, [contenteditable]').count(),
    await main.getByRole('button', { name: /Guardar|Editar|Eliminar|Restaurar|Subir/ }).count(),
  ]);
  await shot(page, '01-identidad-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '02-identidad-oscuro');
  await page.setViewportSize({ width: 390, height: 844 });
  await step('cabe en el teléfono', true, fits);
  await shot(page, '03-identidad-telefono');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });

  await openSkill('voz-y-tono');
  await step('Voz y tono dice cómo habla el perfil', true, () => visible('Tono formal.'));
  await main.getByRole('button', { name: 'Pedir un cambio en el chat' }).click();
  await step('el cambio se pide en el chat, sin enviarlo', 'Quiero cambiar la voz y el tono de Squai: ', () =>
    page.getByRole('textbox', { name: 'Mensaje' }).inputValue());

  // Un cambio de la marca espera la confirmación; descartarlo no cambia nada.
  const tone: typeof call = ['proponer_cambio', {
    alcance: 'todas las piezas', conflicto: 'La guía pedía un tono formal; queda reemplazado.',
    cambios: [edit('bases/voz-y-tono.md', 'Tono formal.', 'Tono directo.')],
  }];
  const title = /^Cambiar Guía de voz y tono de Squai/;
  await say('Cambia la marca a un tono directo', tone);
  await step('la tarjeta dice qué cambia, el conflicto y el efecto', [true, true, true, true], async () => {
    const text = await card(title).innerText();
    return ['Por confirmar', 'Tono directo.', 'Choca con la guía', 'Las piezas en curso no cambian.'].map((part) => text.includes(part));
  });
  await card(title).getByRole('button', { name: 'Ver cambios' }).click();
  await step('el texto exacto y el alcance se abren aparte', [true, true, true], async () => {
    const text = await page.getByRole('dialog').innerText();
    return [/Sale:\s*Tono formal\./, /Entra:\s*Tono directo\./, /Alcance: todas las piezas/].map((part) => part.test(text));
  });
  await shot(page, '04-cambios');
  await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
  await step('al cerrarlo se vuelve a la tarjeta', 'Ver cambios', () => page.evaluate(() => document.activeElement?.textContent ?? ''));
  await shot(page, '04-propuesta');
  await card(title).getByRole('button', { name: 'Descartar' }).click();
  await step('la propuesta queda descartada', true, async () => (await card(title).innerText()).includes('Descartada'));
  await openSkill('voz-y-tono');
  await step('descartar conserva la voz', true, () => visible('Tono formal.'));

  // Confirmarlo con el teclado cambia solo ese perfil y sigue ahí al recargar.
  await say('Ahora sí, tono directo', tone);
  await card(title).getByRole('button', { name: 'Cambiar', exact: true }).focus();
  await page.keyboard.press('Enter');
  await step('la propuesta queda confirmada', true, async () => (await card(title).innerText()).includes('Confirmada'));
  await page.reload();
  await step('al recargar sigue confirmada', true, async () => (await card(title).innerText()).includes('Confirmada'));
  await openSkill('voz-y-tono');
  await step('la marca muestra el tono nuevo', [true, false], async () => [await visible('Tono directo.'), await visible('Tono formal.')]);
  await openSkill('voz-y-tono', 'lago');
  await step('el otro perfil conserva el suyo', true, () => visible('Tono formal.'));

  // «Solo en esta pieza» acompaña a la pieza y no toca la marca.
  const piece = ctx.store.createItem({ title: 'Clase de inventario', format: 'post', profile_id: 'squai' });
  await say('Solo en esta usa otro acento', ['proponer_ajuste', { pieza: piece.id, indicacion: 'Usa un acento verde.' }]);
  const only = /^Ajustar «Clase de inventario»/;
  await step('la tarjeta dice que solo cambia la pieza', true, async () => (await card(only).innerText()).includes('Solo cambia esta pieza'));
  await card(only).getByRole('button', { name: 'Ajustar la pieza' }).click();
  await step('el ajuste queda confirmado', true, async () => (await card(only).innerText()).includes('Confirmada'));
  await shot(page, '05-ajuste');
  await openSkill('identidad-visual');
  await step('la paleta sigue igual', true, () => visible('#7c8cff · Imágenes'));

  // Una propuesta que quedó vieja se explica y no se aplica.
  const accent = (value: string): typeof call => ['proponer_cambio', {
    alcance: 'todas las piezas', conflicto: '', cambios: [edit('templates/tokens.css', '--acento: #7c8cff;', `--acento: ${value};`)],
  }];
  const palette = /^Cambiar los colores de Squai/;
  await say('Acento naranja', accent('#ff5500'));
  await card(palette).waitFor();
  ctx.workspace.profile('squai').write('templates', 'tokens.css', TOKENS.replace('#0b0b0f', '#111111'), 'marca');
  await card(palette).getByRole('button', { name: 'Cambiar', exact: true }).click();
  await step('la propuesta vieja no se aplica', true, async () => (await card(palette).innerText()).includes('Cambió desde que se preparó'));
  await shot(page, '06-desactualizada');
  await openSkill('identidad-visual');
  await step('la paleta conserva el acento', true, () => visible('#7c8cff · Imágenes'));

  // La paleta se reconoce por sus colores: el código de los documentos no aparece.
  await say('Usa estos cinco colores', ['proponer_cambio', {
    alcance: 'todas las piezas nuevas, imágenes y video', conflicto: '',
    cambios: [
      edit('templates/tokens.css', ':root {', `:root {\n${Object.entries(PALETTE).map(([name, value]) => `  --color-${name}: ${value};`).join('\n')}`),
      edit('bases/DESIGN.md', 'colors: {}', `colors:\n${Object.entries(PALETTE).map(([name, value]) => `  ${name}: "${value}"`).join('\n')}`),
    ],
  }]);
  await step('la tarjeta muestra la paleta y la resume', [5, true, true, false], async () => {
    const text = await card(palette).innerText();
    return [await card(palette).locator('.sq-cambio-color').count(), text.includes('5 colores nuevos en imágenes y video'), text.includes('grass, river, red, sunshine y panther'), text.includes('#')];
  });
  await shot(page, '08-paleta-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '09-paleta-oscuro');
  await page.emulateMedia({ colorScheme: 'light' });
  for (const width of [390, 700, 900, 1100]) {
    await page.setViewportSize({ width, height: 844 });
    await step(`la paleta cabe a ${width} px`, true, fits);
    await shot(page, `10-paleta-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await card(palette).getByRole('button', { name: 'Cambiar', exact: true }).click();
  await step('confirmada se puede deshacer', true, async () => (await card(palette).innerText()).includes('Confirmada'));
  await shot(page, '11-paleta-confirmada');
  await card(palette).getByRole('button', { name: 'Deshacer' }).click();
  await step('deshecha lo dice', true, async () => (await card(palette).innerText()).includes('Deshecha'));
  await shot(page, '12-paleta-deshecha');

  // En el teléfono, la tarjeta cabe y sus botones se pueden tocar.
  await page.setViewportSize({ width: 390, height: 844 });
  await say('Acento naranja, otra vez', accent('#ff5500'));
  await card(palette).waitFor();
  await step('la conversación cabe en el teléfono', true, fits);
  const box = await card(palette).getByRole('button', { name: 'Cambiar', exact: true }).boundingBox();
  assert.ok(box && box.height >= 40, `Alto del botón: ${box?.height}`);
  await shot(page, '07-telefono');
});
