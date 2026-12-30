/**
 * Regresión de las guías de marca: se entregan en el chat, rigen al confirmarlas y su original se consulta en Marca.
 * Se ejecuta sola: `node --test tests/guias-de-marca-navegador.test.ts`. Con `CE_CAPTURAS=<carpeta>` guarda las capturas.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { PNG } from './chat-support.ts';
import { pdf, proposal, useTool } from './support.ts';
import { openApp, options, step } from './web-support.ts';

const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const COMPLETE = '# Marca\n\nColor #0055ff. Tipografía Inter. Tono sereno.\n';
type File = { name: string; mimeType: string; buffer: Buffer };
const file = (name: string, mimeType: string, content: Buffer | string): File => ({ name, mimeType, buffer: Buffer.from(content) });

test('Una guía de marca se entrega en el chat, se confirma y su original se consulta en Marca', options, async (t) => {
  /** Lo que hace y dice el coordinador en el siguiente turno, y lo que recibió. */
  let act: (input: ExecutorInput) => Promise<string> = async () => 'Listo.';
  let seen = '';
  const { page, url, ctx, session } = await openApp(t, ['Lago'], {}, async (_page, ctx) => {
    ctx.executor = async (input: ExecutorInput) => {
      seen = input.prompt;
      return input.agent === 'coordinador' ? { respuesta: await act(input), piezas: [] } : proposal;
    };
  });
  page.setDefaultTimeout(15_000);
  const shot = async (name: string) => { if (captures) await page.screenshot({ path: join(captures, `${name}.png`), fullPage: true }); };
  const main = page.locator('.sq-consulta');
  const card = (name: RegExp) => page.getByRole('region', { name }).last();
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const log = page.getByRole('log', { name: 'Mensajes' });
  const say = async (text: string, files: File[], next: typeof act) => {
    act = next;
    await page.goto(`${url}/?vista=chat&perfil=squai`);
    if (files.length) {
      await page.locator('input[type=file]').first().setInputFiles(files);
      await step(`${text}: termina la carga`, files.length, async () => page.getByRole('button', { name: /^Quitar / }).count());
    }
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await log.getByText(text, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };
  /** Propone como guía los adjuntos del último mensaje. */
  const guide = (contenido: string, answer: string): typeof act => async (input) => {
    const [message] = ctx.store.conversations.list('squai').map(({ id }) => ctx.store.conversations.messages(id).at(-1));
    await useTool(input, 'proponer_guia', { adjuntos: message?.attachments.map(({ id }) => id), contenido });
    return answer;
  };
  const openGuide = async (profile = 'squai') => {
    await page.goto(`${url}/?vista=biblioteca&perfil=${profile}`);
    await page.getByRole('group', { name: 'Vistas de la Biblioteca' }).getByRole('button', { name: /^Marca/ }).click();
    await main.locator('[data-entry="marca:skill/identidad-visual"]').waitFor();
    const entry = main.locator('[data-entry="marca:bases/guia-de-marca.md"]');
    if (!(await entry.count())) return false;
    await entry.click();
    return true;
  };
  const originals = main.getByRole('region', { name: 'Archivos originales' });
  const names = () => originals.getByRole('link').evaluateAll((links) => links.map((link) => link.firstChild?.textContent));

  await step('un perfil sin manual no tiene guía', false, () => openGuide());
  await say('Hola, no tengo manual', [], async () => 'Partamos de tu logo y tu sitio.');
  await step('sin manual la conversación sigue', true, () => log.getByText('Partamos de tu logo y tu sitio.').isVisible());

  await say('Mi guía rota', [file('protegida.pdf', 'application/pdf', pdf('/Encrypt 5 0 R'))], async (input) => {
    const problem = /No se puede leer: [^"]+/.exec(input.prompt)?.[0] ?? 'sin aviso';
    await useTool(input, 'proponer_guia', { adjuntos: [/"id":"([\da-f-]{36})"/.exec(input.prompt)?.[1]], contenido: 'x' }).catch(() => {});
    return problem;
  });
  await step('el archivo ilegible se identifica', true, () => log.getByText('No se puede leer: el PDF está protegido con contraseña.').isVisible());
  await step('y no se propone como guía', 0, () => page.getByRole('region', { name: /como guía de marca/ }).count());

  const first = /^Usar «completa\.md» como guía de marca de Squai/;
  await say('Esta es mi guía', [file('completa.md', 'text/markdown', COMPLETE)], guide('Color #0055ff. Tono sereno.', 'No falta nada.'));
  await card(first).waitFor();
  await shot('01-propuesta');
  await step('sin confirmar no rige', false, () => openGuide());
  await say('Otra vez: esta es mi guía', [file('completa.md', 'text/markdown', COMPLETE)], guide('Color #0055ff. Tono sereno.', 'No falta nada.'));
  const confirm = card(first).getByRole('button', { name: 'Usar esta guía' });
  await confirm.focus();
  await page.keyboard.press('Enter');
  await step('se confirma con el teclado', true, async () => (await card(first).innerText()).includes('Confirmada'));
  await step('Marca muestra la guía', true, () => openGuide());
  await step('con su archivo original', ['completa.md'], names);
  await step('en solo lectura', 0, () => main.locator('input, textarea, select, [contenteditable]').count());
  const link = await originals.getByRole('link').getAttribute('href');
  await step('el original se abre sin cambios', COMPLETE, async () => (await session.request.get(new URL(link ?? '', url).href)).text());
  await step('otro perfil no la recibe', false, () => openGuide('lago'));

  const both = /^Usar «manual\.pdf», «muestra\.png» como guía de marca de Squai/;
  const pair = [file('manual.pdf', 'application/pdf', pdf()), file('muestra.png', 'image/png', PNG)];
  await say('Mejor estos', pair, guide('Color #ff5500.', 'Tu guía no dice el tono. ¿Cómo debe hablar la marca?'));
  await step('solo pregunta por el tono', true, () => log.getByText('Tu guía no dice el tono.').isVisible());
  await step('la tarjeta nombra la guía que sustituye', true, async () => (await card(both).innerText()).includes('«completa.md»'));
  await card(both).getByRole('button', { name: 'Descartar' }).click();
  await step('la propuesta queda descartada', true, async () => (await card(both).innerText()).includes('Descartada'));
  await openGuide();
  await step('cancelar conserva la anterior', ['completa.md'], names);

  await page.setViewportSize({ width: 390, height: 844 });
  await say('Ahora sí, estos', pair, guide('Color #ff5500.', '¿Y el tono?'));
  await step('la conversación cabe en el teléfono', true, fits);
  await card(both).getByRole('button', { name: 'Usar esta guía' }).click();
  await step('la guía nueva queda confirmada', true, async () => (await card(both).innerText()).includes('Confirmada'));
  await openGuide();
  await step('Marca muestra el PDF y la imagen', ['manual.pdf', 'muestra.png'], names);
  await step('la ficha cabe en el teléfono', true, fits);
  await shot('02-guia-telefono');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('03-guia-telefono-oscuro');
  await page.setViewportSize({ width: 1440, height: 900 });
  await shot('04-guia-oscuro');
  await page.emulateMedia({ colorScheme: 'light' });
  await shot('05-guia-claro');

  await say('¿Qué guía rige?', [], async () => 'La nueva.');
  assert.match(seen, /marca:bases\/guia-de-marca\.md/, 'el siguiente turno sabe que hay guía');
  await openGuide();
  await originals.getByRole('button', { name: 'Pedir un cambio en el chat' }).click();
  await step('el cambio se pide en el chat', 'Quiero cambiar la guía de marca de Squai: ', () => page.getByRole('textbox', { name: 'Mensaje' }).inputValue());
});
