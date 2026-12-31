/**
 * Regresión de los archivos por chat: un cambio en un archivo General, su restauración y un adjunto que se guarda en la Biblioteca. Se
 * ejecuta sola: `node --test tests/archivos-por-chat-navegador.test.ts`.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { proposal, useTool } from './support.ts';
import { closeMore, openApp, openMore, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = (page: Page, name: string) => captures && page.screenshot({ path: join(captures, `${name}.png`), fullPage: true });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const RULES = Array.from({ length: 60 }, (_, index) => `Regla ${index + 1} de la red.`);
const edit = (archivo: string, fields: object) => ({ alcance: 'el copy de Instagram', conflicto: '', cambios: [{ archivo, seccion: '', anterior: '', instruccion: '', restaurar: 0, ...fields }] });

test('Un archivo General se cambia y se restaura desde el chat, y un adjunto queda en la Biblioteca', options, async (t) => {
  let call: (input: ExecutorInput) => Promise<unknown> = async () => null;
  const { page, url, ctx } = await openApp(t, ['Lago'], {}, async (_page, ctx) => {
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent !== 'coordinador') return proposal;
      await call(input);
      return { respuesta: 'Confírmalo en la tarjeta.', piezas: [] };
    };
    ctx.workspace.files(null).write('redes', 'instagram.md', `# Instagram\n\n${RULES.join('\n')}\n`, 'archivos');
  });
  page.setDefaultTimeout(15_000);
  const card = (name: RegExp) => page.getByRole('region', { name }).last();
  const has = async (name: RegExp, parts: string[]) => {
    const text = await card(name).innerText();
    return parts.map((part) => text.includes(part));
  };
  const send = async (text: string) => {
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
    await page.getByRole('button', { name: 'Enviar', exact: true }).click();
    await page.getByRole('log', { name: 'Mensajes' }).getByText(text, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };
  const say = async (text: string, tool: string, args: Record<string, unknown>) => {
    call = (input) => useTool(input, tool, args);
    await page.goto(`${url}/?vista=chat&perfil=squai`);
    await send(text);
  };
  const rules = () => ctx.workspace.files(null).read('redes', 'instagram.md') ?? '';

  // Un cambio largo: dice a quién afecta y deja la decisión a la vista.
  const change = /^Cambiar Reglas de la red instagram para todos los perfiles/;
  await say('Reescribe las reglas de Instagram', 'proponer_cambio', edit('redes/instagram.md', { anterior: RULES.join('\n'), instruccion: 'Una sola regla: frases cortas.' }));
  await step('la tarjeta dice que afecta a todos y qué dirá ahora', [true, true, true], () =>
    has(change, ['Por confirmar', 'Afecta a todos los perfiles', 'Una sola regla: frases cortas.']));
  await shot(page, '01-general-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '02-general-oscuro');
  await page.setViewportSize({ width: 390, height: 844 });
  await step('cabe en el teléfono', true, () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await step('un cambio largo no alarga la tarjeta', true, async () => (await card(change).boundingBox())!.height <= 844);
  await shot(page, '03-general-telefono');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await card(change).getByRole('button', { name: 'Cambiar para todos' }).focus();
  await page.keyboard.press('Enter');
  await step('queda confirmado', [true], () => has(change, ['Confirmada']));
  await step('el archivo cambió', '# Instagram\n\nUna sola regla: frases cortas.\n', async () => rules());

  // Volver a la versión anterior.
  const old = ctx.workspace.files(null).versions('redes', 'instagram.md')[1].id;
  const restore = /^Restaurar Reglas de la red instagram/;
  await say('Vuelve a las reglas de antes', 'proponer_cambio', edit('redes/instagram.md', { restaurar: old }));
  await step('la tarjeta dice a qué versión vuelve', [true, true], () => has(restore, [`Vuelve a la versión ${old}`, 'Regla 1 de la red.']));
  await card(restore).getByRole('button', { name: 'Restaurar' }).click();
  await step('queda restaurado', [true], () => has(restore, ['Confirmada']));
  await step('el archivo volvió', true, async () => rules().includes('Regla 60 de la red.'));

  // Un adjunto «Para la Biblioteca» se guarda al confirmarlo.
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await page.locator('form input[type=file]').setInputFiles([{ name: 'aula.png', mimeType: 'image/png', buffer: PNG }]);
  await page.getByRole('button', { name: 'Uso de aula.png: Referencia' }).click();
  await page.getByRole('listbox', { name: 'Uso de aula.png' }).getByRole('option', { name: 'Para la Biblioteca' }).click();
  call = async (input) => {
    const [, adjunto] = /"id":"([\da-f-]{36})","nombre":"aula\.png","uso":"recurso"/.exec(input.prompt) ?? assert.fail('El adjunto no llegó con su uso');
    return useTool(input, 'proponer_recurso', { adjunto, tipo: 'imagen', descripcion: '' });
  };
  await send('Guárdala para usarla después');
  const save = /^Guardar «aula\.png» en la Biblioteca/;
  await step('la tarjeta dice el tipo', [true], () => has(save, ['Entra como imagen.']));
  const whole = await openMore(card(save));
  await step('aparte dice el perfil', true, async () => (await whole.innerText()).includes('Perfil: Squai'));
  await closeMore(whole);
  await card(save).getByRole('button', { name: 'Guardar en la Biblioteca' }).click();
  await step('queda guardada', [true], () => has(save, ['Confirmada']));
  await shot(page, '04-recurso');
  await page.goto(`${url}/?vista=biblioteca&perfil=squai&seccion=recursos`);
  await page.locator('.sq-consulta').getByText('aula.png').first().waitFor();
});
