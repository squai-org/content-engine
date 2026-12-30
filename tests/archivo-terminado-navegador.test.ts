/** Recorrido visible de programar un archivo terminado desde el chat (#231): adjuntarlo, completar lo que falta y confirmar. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { mediaTools } from '../src/server/engines.ts';
import { linkedinAccount, useTool } from './support.ts';
import { answered, openApp, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
const NOW = new Date('2027-03-29T13:00:00Z');

test('Un PNG para Instagram y LinkedIn: pide lo que falta, se confirma con teclado y queda en la agenda', options, async (t) => {
  let destinos: Record<string, unknown>[] = [];
  let piece = '';
  const { page, url, ctx } = await openApp(t, [], { viewport: { width: 1280, height: 860 } }, async (page, ctx, clock) => {
    clock.set(NOW);
    await page.clock.setFixedTime(NOW);
    // Medir y convertir se prueban con el navegador de verdad.
    const real = mediaTools(ctx.config);
    ctx.media.imageSize = real.imageSize;
    ctx.media.toJpeg = real.toJpeg;
    ctx.executor = async (input: ExecutorInput) => {
      const [, adjunto = ''] = /"id":"([\da-f-]{36})"/.exec(input.prompt.split('## Adjuntos del mensaje')[1] ?? '') ?? [];
      const result = await useTool(input, 'preparar_archivo', { pieza: piece, adjunto, titulo: 'Taller', cuando: '2027-03-30 16:00', destinos, quitar: [] });
      piece = result.pieza ?? piece;
      return { respuesta: result.error ?? (result.falta.length ? `¿Me pasas el copy o lo preparo yo? ${result.falta.join(' ')}` : 'Queda por confirmar.'), piezas: [] };
    };
    for (const network of ['instagram', 'linkedin'] as const) ctx.store.saveChannel('squai', network, { ...linkedinAccount(NOW), username: `squai-${network}` });
  });
  page.setDefaultTimeout(10_000);
  const shot = async (name: string) => {
    if (!captures) return;
    mkdirSync(captures, { recursive: true });
    await page.screenshot({ path: join(captures, `${name}.png`) });
  };
  const folder = mkdtempSync(join(tmpdir(), 'ce-final-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  // Un PNG de verdad, 1080 × 1350 y con una zona transparente.
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const pen = canvas.getContext('2d')!;
    pen.fillStyle = '#7033ff';
    pen.fillRect(0, 0, 1080, 675);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const png = join(folder, 'taller.png');
  writeFileSync(png, Buffer.from(data, 'base64'));

  const feed = page.getByRole('log', { name: 'Mensajes' });
  const send = async (message: string) => {
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(message);
    // Enviar se habilita cuando el adjunto terminó de subir.
    await step('se puede enviar', true, () => page.getByRole('button', { name: 'Enviar', exact: true }).isEnabled());
    await page.getByRole('textbox', { name: 'Mensaje' }).press('Enter');
    await feed.getByText(message).waitFor();
    await ctx.queue.work('chat');
    await answered(page);
  };
  const none = { formato: '', comentario_estado: 'igual', comentario: '', indicacion: '' };
  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await page.locator('input[type="file"]').first().setInputFiles(png);
  await page.getByText('taller.png').first().waitFor();
  const use = page.getByRole('button', { name: /^Uso/ }).first();
  await use.click();
  await page.getByRole('option', { name: 'Para publicar' }).click();
  destinos = [{ ...none, canal: 'instagram', copy_estado: 'pendiente', copy: '' }, { ...none, canal: 'linkedin', copy_estado: 'pendiente', copy: '' }];
  await send('Programa esta imagen para publicar en ig y linkedin para mañana a las 4 pm');
  await step('pregunta lo que falta y no ofrece confirmar', [true, 0], async () => [
    await feed.getByText(/¿Me pasas el copy o lo preparo yo\?/).isVisible(),
    await feed.getByRole('button', { name: 'Programar', exact: true }).count(),
  ]);

  destinos = [{ ...none, canal: 'instagram', copy_estado: 'dado', copy: 'Copy para Instagram' }, { ...none, canal: 'linkedin', copy_estado: 'dado', copy: 'Copy para LinkedIn', comentario_estado: 'dado', comentario: 'El enlace' }];
  await send('Estos son los textos');
  const card = feed.getByRole('region', { name: 'Taller', exact: true });
  const square = card.getByRole('img', { name: 'Taller' });
  /** El color de la tarjeta y si dice que su panel está abierto. */
  const marked = async () => [await card.evaluate((node) => getComputedStyle(node).backgroundColor), await card.getByRole('button', { name: 'Revisar' }).getAttribute('aria-expanded')];
  await step('la tarjeta lleva su imagen, en un cuadrado de 40', [40, 40, true], async () => {
    const box = await square.boundingBox();
    return [box?.width, box?.height, await square.evaluate((image: HTMLImageElement) => image.naturalWidth > 0)];
  });
  const [plain] = await marked();
  await step('la tarjeta dice solo dónde y cuándo sale, y en qué va', [true, true, true, 0, 0], async () => [
    await card.getByText('Por confirmar', { exact: true }).isVisible(),
    await card.getByText('Instagram y LinkedIn', { exact: true }).isVisible(),
    await card.getByText('mar, 30 mar, 16:00', { exact: true }).isVisible(),
    await card.getByText(/Copy para/).count(),
    await card.locator('.assets img').count(),
  ]);
  await step('solo se revisa o se descarta', ['Revisar', 'Descartar'], async () => card.getByRole('button').allInnerTexts());
  await card.scrollIntoViewIfNeeded();
  await shot('231-01-tarjeta-claro');
  await card.getByRole('button', { name: 'Revisar' }).click();
  const panel = page.getByRole('dialog', { name: 'Taller', exact: true });
  await step('el panel muestra el archivo, cada cuenta con su texto, la fecha y la zona, y dice cuál recibe un JPG', [true, true, true, true, true, true, 1, 1, 0], async () => [
    await panel.getByText('martes, 30 de marzo de 2027, 16:00').isVisible(),
    await panel.getByText('taller.png').isVisible(),
    await panel.getByRole('listitem').filter({ hasText: 'Squai en Instagram · squai-instagram' }).getByText('Copy para Instagram').isVisible(),
    await panel.getByRole('listitem').filter({ hasText: 'Squai en LinkedIn · squai-linkedin' }).getByText('Copy para LinkedIn').isVisible(),
    await panel.getByText('El enlace').isVisible(),
    await panel.getByText(/America\/Bogota/).isVisible(),
    await panel.locator('.assets img').count(),
    await panel.getByRole('listitem').filter({ hasText: 'Squai en Instagram' }).getByText(/La imagen sale como JPG/).count(),
    await panel.getByRole('listitem').filter({ hasText: 'Squai en LinkedIn' }).getByText(/JPG/).count(),
  ]);
  const { assets: [asset], final_file } = ctx.store.getItem(piece)!;
  assert.deepEqual(readFileSync(join(ctx.config.dataDir, 'media', asset)), readFileSync(png), 'el original no cambia');
  const jpg = join(ctx.config.dataDir, 'media', final_file!.jpeg!.asset);
  assert.deepEqual([jpg.endsWith('.jpg'), readFileSync(jpg).subarray(0, 3).toString('hex'), await ctx.media.imageSize(jpg)], [true, 'ffd8ff', { width: 1080, height: 1350 }]);
  await step('la tarjeta queda marcada mientras su panel está abierto', [true, 'true'], async () => [(await marked())[0] !== plain, (await marked())[1]]);
  await shot('231-02-panel-claro');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  const confirm = panel.getByRole('button', { name: 'Programar', exact: true });
  await confirm.scrollIntoViewIfNeeded();
  await shot('231-03-panel-telefono-oscuro');
  await step('en el teléfono cabe y sus botones se pueden tocar', [true, true], async () => [
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    (await Promise.all((await panel.locator('.sq-panel-acciones').getByRole('button').all()).map((button) => button.boundingBox()))).every((box) => box !== null && box.height >= 40),
  ]);
  // La confirmación llega con el teclado y se ve dónde está el foco.
  await panel.getByRole('button', { name: 'Pedir un cambio' }).focus();
  await page.keyboard.press('Tab');
  await step('el foco del teclado se ve', [true, true], async () => [
    await confirm.evaluate((node) => node === document.activeElement),
    await confirm.evaluate((node) => getComputedStyle(node).outlineStyle !== 'none' || getComputedStyle(node).boxShadow !== 'none'),
  ]);
  await page.keyboard.press('Enter');
  await step('queda programada a la hora que se vio', ['aprobada', '2027-03-30T21:00:00.000Z'], async () => [ctx.store.getItem(piece)!.status, ctx.store.getItem(piece)!.scheduled_at]);
  await step('el panel ya no la ofrece y el foco sigue en él', [true, 0, true], async () => [
    await panel.getByText('Programada', { exact: true }).isVisible(),
    await confirm.count(),
    await panel.evaluate((node) => node.contains(document.activeElement)),
  ]);
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  const whole = card.getByRole('button');
  await step('es la misma tarjeta, ahora programada, y toda ella abre el panel', [1, true], async () => [await whole.count(), /^Taller[\s\S]*Programada[\s\S]*Instagram y LinkedIn · mar, 30 mar, 16:00/.test(await whole.innerText())]);
  await shot('231-04-programada-telefono-oscuro');
  await whole.focus();
  await page.keyboard.press('Enter');
  await step('la abre también con el teclado', true, () => panel.getByRole('button', { name: 'Cambiar horario' }).isVisible());

  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(`${url}/?vista=calendario&perfil=squai`);
  await step('y está en la agenda', true, async () => /16:00/.test(await page.getByRole('button', { name: /Taller/ }).last().innerText()));
});
