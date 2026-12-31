/**
 * Una story de foto, de punta a punta desde el hilo (#222): la foto llega después de pedirla, dañada, equivocada, repetida
 * y cambiada por otra. Claude es de prueba; la imagen la dibuja el render de verdad, sin red. Cada paso dice qué se
 * esperaba y qué se observó. Con `CE_CAPTURAS=<carpeta>` deja capturas para revisar la interfaz.
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import type { Locator, Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Context } from '../src/server/context.ts';
import type { Item } from '../src/server/domain.ts';
import { mediaTools } from '../src/server/engines.ts';
import { slidesRenderer } from '../src/server/render.ts';
import { copies, headlessShell, useTool } from './support.ts';
import { closeMore, closePiece, fillsPhone, openApp, openMore, openPiece, options, step } from './web-support.ts';

const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (!captures) return;
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map(({ finished }) => finished)));
  await page.screenshot({ path: join(captures, `${name}.png`) });
};

const TOOL = 'proponer_story_de_foto';
const GREEN = [40, 96, 72];
const CLAY = [168, 84, 60];
const FIRST = 'Así trabajamos';
const SHORT = 'Trabajamos juntos';

/** Una foto de un solo color: basta para saber cuál quedó en la imagen. */
function photo(color: number[], [width, height] = [600, 800]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: width }, () => Buffer.from(color)))]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}
const png = (name: string, buffer: Buffer) => ({ name, mimeType: 'image/png', buffer });

/** Lo que mide la imagen que ve la persona y el color de su esquina. */
const look = (image: Locator) =>
  image.evaluate(async (node) => {
    const img = node as HTMLImageElement;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    context.drawImage(img, 0, 0);
    return { size: [img.naturalWidth, img.naturalHeight], corner: [...context.getImageData(8, 8, 1, 1).data.slice(0, 3)] };
  });
const near = (seen: number[], color: number[]) => seen.every((value, index) => Math.abs(value - color[index]) <= 4);

test('Pedir una story de foto, entregar la foto, corregir el texto, cambiar la foto y volver a la primera', options, async (t) => {
  let turn: Record<string, unknown> = {};
  let tool = TOOL;
  let text = FIRST;
  const { page, url, ctx } = await openApp(t, ['Acme'], { hasTouch: true }, async (_page, ctx: Context) => {
    ctx.renderSlides = slidesRenderer(headlessShell());
    ctx.media.opensImage = mediaTools(ctx.config).opensImage;
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent === 'coordinador') {
        // El adjunto se nombra por su archivo; el coordinador lo encuentra en el mensaje, como lo haría Claude.
        const id = [...input.prompt.matchAll(/"id":"([^"]+)","nombre":"([^"]+)"/g)].findLast(([, , name]) => name === turn.adjunto)?.[1];
        const result = await useTool(input, tool, { ...turn, ...(id ? { adjunto: id } : {}) });
        return { respuesta: result.error ?? 'Queda por confirmar.', piezas: [] };
      }
      const dir = input.writable as string;
      const written = { copies: copies('El equipo.', 'acme/instagram'), rules: [], script: '', slides: [{ title: text, body: '', note: '', source: '' }] };
      const [file] = readdirSync(join(dir, 'foto'));
      writeFileSync(join(dir, 'lamina-1.html'), `<!doctype html><html lang="es"><head><style>body{margin:0;height:100vh;display:grid;place-items:center;font:700 110px sans-serif;color:#fff}
img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}h1{position:relative;margin:0 120px;padding:40px;background:#111;font:inherit;text-align:center}</style></head><body><img src="foto/${file}" alt=""><h1>${text}</h1></body></html>`);
      return 'slides' in (input.schema as { properties: object }).properties ? { ...written, revision: 'Lista.', cambia: 'texto', learning: '', learning_scope: 'formato' } : { revision: 'Lista.' };
    };
  });
  page.setDefaultTimeout(10_000);
  const feed = page.getByRole('log', { name: 'Mensajes' });
  const box = page.getByRole('textbox', { name: 'Mensaje' });
  const card = (name: string) => feed.getByRole('region', { name }).last();
  // La confirmación abre la foto en otro Chromium. Evaluar la tarjeta cuando la API haya terminado de leerla.
  const confirmPhoto = async (act: () => void | Promise<void>) => {
    await Promise.all([page.waitForResponse('**/proposals/*/confirm', { timeout: 30_000 }), act()]);
  };
  const send = async (message: string, args: Record<string, unknown>, file?: ReturnType<typeof png>, using = TOOL) => {
    [turn, tool] = [args, using];
    if (file) {
      await page.getByRole('main').locator('form input[type=file]').setInputFiles([file]);
      await page.getByRole('button', { name: `Uso de ${file.name}: Referencia` }).waitFor();
    }
    await box.fill(message);
    await page.getByRole('main').getByRole('button', { name: 'Enviar', exact: true }).click();
    await feed.getByText(message, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };
  const work = async () => { while (await ctx.queue.work()); };
  const items = () => ctx.store.listItems();
  const piece = () => items()[0] as Item;
  const story = (args: Record<string, unknown> = {}) => ({ pieza: '', adjunto: '', titulo: 'El equipo', encargo: 'Presenta al equipo.', ...args });
  const HACER = 'Hacer la story «El equipo»';
  const CAMBIAR = 'Cambiar la foto de «El equipo»';
  await page.goto(`${url}/?vista=chat&perfil=acme`);

  await send('Haz una story del equipo', story());
  await step('sin foto solo se pide la foto', [true, 0, 0], async () => [await feed.getByText(/Falta la foto/).isVisible(), await feed.getByRole('region').count(), items().length]);

  await send('Usa este', story({ adjunto: 'guia.md' }), { name: 'guia.md', mimeType: 'text/markdown', buffer: Buffer.from('Tono: cercano') });
  await step('un archivo que no es una foto no prepara nada, ni como otro formato', [true, 0, 0], async () => [
    await feed.getByText(/«guia\.md» no sirve: una story de foto lleva una imagen/).isVisible(), await feed.getByRole('region').count(), items().length,
  ]);

  const good = photo(GREEN);
  await send('Aquí está la foto', story({ adjunto: 'rota.png' }), png('rota.png', good.subarray(0, Math.floor(good.length * 0.6))));
  await confirmPhoto(() => card(HACER).getByRole('button', { name: 'Hacer la story' }).click());
  await step('una foto dañada se dice al confirmar y no deja una pieza', [true, true, 0], async () => [
    /«rota\.png» no se puede abrir/.test(await card(HACER).getByRole('alert').innerText()), await card(HACER).getByRole('button', { name: 'Hacer la story' }).isEnabled(), items().length,
  ]);
  await shot(page, '222-01-foto-danada-claro');
  await card(HACER).getByRole('button', { name: 'Descartar' }).click();

  await send('Era esta', story({ adjunto: 'equipo.png' }), png('equipo.png', good));
  await step('la tarjeta dice qué foto y qué se pidió', [true, true], async () => {
    const seen = await card(HACER).innerText();
    return [seen.includes('Foto: equipo.png'), seen.includes('Presenta al equipo.')];
  });
  const whole = await openMore(card(HACER));
  await step('aparte dice dónde sale', true, async () => (await whole.innerText()).includes('story de Acme en Instagram'));
  await closeMore(whole);
  await card(HACER).getByRole('button', { name: 'Hacer la story' }).focus();
  await confirmPhoto(() => page.keyboard.press('Enter'));
  await step('una sola confirmación la pone en marcha, como story de foto', [true, 'story', 'foto'], async () => [
    await card(HACER).getByText('Espera turno', { exact: true }).isVisible(), piece()?.format, piece()?.story_material,
  ]);
  await work();
  await card(HACER).getByRole('button', { name: 'Revisar pieza' }).focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('dialog', { name: 'El equipo' });
  const image = panel.getByRole('img', { name: 'Lámina 1' });
  const words = panel.getByRole('region', { name: 'Texto de la story' });
  await step('el visor muestra la story entera, con la foto, su texto y su cuenta', [[1080, 1920], true, FIRST, true], async () => {
    const { size, corner } = await look(image);
    return [size, near(corner, GREEN), await words.innerText(), await panel.getByRole('switch', { name: 'Acme en Instagram' }).isVisible()];
  });
  await step('no ofrece revisar un copy que no se publica', [0, 0], async () => [await panel.getByRole('textbox', { name: 'Texto', exact: true }).count(), await panel.getByText(/La escribió el agente/).count()]);
  await shot(page, '222-02-revisar-claro');

  await panel.getByRole('button', { name: 'Pedir un cambio' }).click();
  const side = page.getByRole('complementary', { name: 'El equipo', exact: true });
  const about = side.getByRole('textbox', { name: 'Escribe sobre esta pieza' });
  await step('pedir un cambio abre su chat al lado, cita la story y deja escribir', [true, true], async () => [
    await side.getByRole('button', { name: 'Quitar El equipo' }).isVisible(), await about.evaluate((node) => node === document.activeElement),
  ]);
  await closePiece(page);
  text = SHORT;
  const { id } = piece();
  await send('Di que trabajamos juntos', { pieza: id, indicacion: `Cambia solo el texto: «${SHORT}». Conserva la foto y la composición.` }, undefined, 'proponer_ajuste');
  await card('Ajustar «El equipo»').getByRole('button', { name: 'Ajustar la pieza' }).click();
  await step('el cambio se encola', 'ajustes', async () => piece().status);
  await work();
  await openPiece(page, id);
  await step('cambia el texto y la foto sigue', [SHORT, true, 2], async () => [await words.innerText(), near((await look(image)).corner, GREEN), piece().iteration]);

  await closePiece(page);
  await send('Ponle esta foto', story({ pieza: id, adjunto: 'equipo.png', encargo: '' }), png('equipo.png', good));
  await step('la misma foto no rehace la story', [true, 0, 2], async () => [
    await feed.getByText('«El equipo» ya tiene esa foto.').isVisible(), await feed.getByRole('region', { name: CAMBIAR }).count(), piece().iteration,
  ]);

  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await send('Mejor esta otra', story({ pieza: id, adjunto: 'oficina.png', encargo: '' }), png('oficina.png', photo(CLAY)));
  await shot(page, '222-03-cambiar-foto-oscuro');
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/confirm', async (route) => { await held; await route.continue(); });
  await card(CAMBIAR).getByRole('button', { name: 'Cambiar la foto' }).click();
  await step('mientras se confirma no se puede repetir ni descartar', [true, true], async () => [
    await card(CAMBIAR).getByRole('button', { name: 'Cambiar la foto' }).isDisabled(), await card(CAMBIAR).getByRole('button', { name: 'Descartar' }).isDisabled(),
  ]);
  await confirmPhoto(release);
  await step('el cambio de foto se encola', 'ajustes', async () => piece().status);
  await work();
  await openPiece(page, id);
  await step('entra la foto nueva con el mismo texto', [true, SHORT], async () => [near((await look(image)).corner, CLAY), await words.innerText()]);
  await shot(page, '222-04-foto-nueva-oscuro');

  await closePiece(page);
  await send('Vuelve a la primera', { pieza: id, version: 1 }, undefined, 'proponer_version_visual');
  await card('Volver a la versión 1 de «El equipo»').getByRole('button', { name: 'Usar esta versión' }).click();
  await step('la vuelta se encola', 'produciendo', async () => piece().status);
  await work();
  await openPiece(page, id);
  await step('vuelven la foto y el texto de la primera, como versión nueva', [true, FIRST, 4], async () => [near((await look(image)).corner, GREEN), await words.innerText(), piece().iteration]);

  // Su chat, abierto al lado, la taparía.
  await side.getByRole('button', { name: 'Cerrar panel' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await step('en un teléfono la story se ve entera y nada se sale del ancho', [true, true], async () => {
    const seen = (await image.boundingBox())!;
    return [seen.x >= 0 && seen.x + seen.width <= 390 && Math.abs(seen.width / seen.height - 9 / 16) < 0.01, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)];
  });
  await step('ocupa la pantalla y tiene el foco', true, () => fillsPhone(panel));
  await shot(page, '222-05-telefono-oscuro');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await shot(page, '222-06-telefono-claro');
  await panel.getByRole('button', { name: 'Pedir un cambio' }).tap();
  await step('tocar «Pedir un cambio» pone su chat encima, listo para escribir, y la pieza no se transparenta debajo', [true, true, false], async () => [await side.isVisible(), await about.evaluate((node) => node === document.activeElement), await image.isVisible()]);

  await step('todo quedó en una sola pieza: ni reel, ni story de video', [['story', 'foto', '']], async () => items().map(({ format, story_material, music_id }) => [format, story_material, music_id ?? '']));
  await step('y su archivo es una imagen', true, async () => piece().assets.length === 1 && /\.(?:jpe?g|png)$/.test(piece().assets[0]));
});
