/**
 * Un carrusel por láminas, de punta a punta desde el hilo (#220): dos perfiles, uno sin plantillas y otro con las suyas.
 * Claude es de prueba y compone lo que diga cada paso; las láminas las dibuja el render de verdad, sin red. Cada paso dice
 * qué se esperaba y qué se observó. Con `CE_CAPTURAS=<carpeta>` deja capturas para revisar la interfaz.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Locator, Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { ChannelKey, Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { slidesRenderer } from '../src/server/render.ts';
import { copies, headlessShell, useTool } from './support.ts';
import { closePiece, fillsPhone, look, near, openApp, openPiece, options, step } from './web-support.ts';

const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (!captures) return;
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map(({ finished }) => finished)));
  await page.screenshot({ path: join(captures, `${name}.png`) });
};

const COPY = 'Delegar empieza por decir qué esperas.';
const [CREAM, NAVY, ROSE, MOSS, GOLD, SKY] = [[250, 240, 215], [16, 32, 96], [200, 30, 60], [40, 90, 50], [240, 190, 40], [130, 200, 240]];
const FOUR = [CREAM, NAVY, ROSE, MOSS];
const slidesOf = (count: number) => Array.from({ length: count }, (_, index) => ({ title: `Idea ${index + 1}`, body: '', note: '', source: '' }));
const html = (color: number[], text: string) => `<!doctype html><html lang="es"><head><link rel="stylesheet" href="comun.css">
<style>body{background:rgb(${color.join(',')})}</style></head><body><h1>${text}</h1></body></html>`;

type Compose = (dir: string) => object | void;

/** La app con un productor que compone lo que diga `compose`, el render de verdad y un coordinador que usa una herramienta. */
async function scene(t: Parameters<typeof openApp>[0], profile: string, start: Compose) {
  let turn: [string, Record<string, unknown>];
  let compose = start;
  const prompts: string[] = [];
  const { page, url, ctx } = await openApp(t, ['Acme'], { hasTouch: true }, async (_page, ctx) => {
    ctx.renderSlides = slidesRenderer(headlessShell());
    // La producción la confirma la persona en el hilo. Crear la idea no debe encolarla antes.
    ctx.store.updateHook('producir-propuesta', { enabled: false });
    ctx.store.updateHook('aprobar-preproduccion', { enabled: true });
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent === 'coordinador') {
        prompts.push(input.prompt);
        await useTool(input, ...turn);
        return { respuesta: 'Queda por confirmar.', piezas: [] };
      }
      const texts = { copies: [...copies(COPY, `${profile}/instagram`), ...copies(COPY, `${profile}/linkedin`)], rules: [], slides: slidesOf(4), script: '' };
      if (!input.writable) return texts;
      return { ...texts, revision: 'Lista.', cambia: 'composicion', learning: '', learning_scope: 'formato', ...compose(input.writable) };
    };
  });
  page.setDefaultTimeout(10_000);
  const feed = page.getByRole('log', { name: 'Mensajes' });
  const work = async () => { while (await ctx.queue.work()); };
  const piece = (id: string) => ctx.store.getItem(id) as Item;
  /** Lo pide en el hilo o, con `side`, en el chat de la pieza que está al lado. */
  const ask = async (text: string, tool: string, args: Record<string, unknown>, side?: Locator) => {
    turn = [tool, args];
    const place = side ?? page.getByRole('main');
    await place.getByRole('textbox', { name: side ? 'Escribe sobre esta pieza' : 'Mensaje' }).fill(text);
    await place.getByRole('button', { name: 'Enviar' }).click();
    await (side ?? feed).getByText(text, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };
  await page.goto(`${url}/?vista=chat&perfil=${profile}`);
  return {
    page, ctx, feed, ask, work, piece, prompts,
    composes: (next: Compose) => { compose = next; },
    /** Produce un carrusel del perfil y deja su tarjeta en el hilo. */
    async make(title: string, networks: ChannelKey['network'][]) {
      const { id } = lifecycle.create(ctx, { title, format: 'carrusel', profile_id: profile }, networks.map((network) => ({ profile_id: profile, network })));
      await step(`${title} espera a que la persona confirme la producción`, 'idea', async () => piece(id).status);
      await ask(`Haz ${title}`, 'proponer_produccion', { pieza: id });
      const card = feed.getByRole('region', { name: `Producir «${title}»` });
      await card.getByRole('button', { name: 'Producir' }).click();
      await step(`se encola ${title}`, true, async () => ctx.store.latestJob(id) !== null);
      await work();
      await step(`${title} queda en revisión`, 'revision', async () => piece(id).status);
      return { id, card };
    },
    /** Los archivos de las láminas que la pieza tiene ahora. */
    files: (id: string) => piece(id).assets.map((asset) => readFileSync(mediaFolder(ctx.config).path(asset))),
  };
}

test('Un carrusel se recorre, se corrige una lámina, se compara, se rehace entero y se vuelve al primero', options, async (t) => {
  const { page, ctx, feed, ask, work, piece, prompts, composes, make, files } = await scene(t, 'acme', (dir) => {
    writeFileSync(join(dir, 'comun.css'), 'body{margin:0;height:100vh;display:grid;place-items:center;color:white;font:700 110px sans-serif}');
    FOUR.forEach((color, index) => writeFileSync(join(dir, `lamina-${index + 1}.html`), html(color, `Idea ${index + 1}`)));
  });
  assert.deepEqual(ctx.workspace.profile('acme').templatesFor({ format: 'carrusel' }), [], 'Acme no tiene plantillas');
  const { id, card } = await make('Delegar', ['instagram', 'linkedin']);
  const panel = page.getByRole('dialog', { name: 'Delegar' });
  const image = (number: number) => panel.getByRole('img', { name: `Lámina ${number}`, exact: true });
  const thumb = (number: number) => panel.getByRole('button', { name: `Ver la lámina ${number}` });
  const where = () => panel.getByText(/^Lámina \d+ de \d+$/).innerText();
  const text = () => panel.getByRole('textbox', { name: 'Texto', exact: true }).inputValue();
  const painted = async (number: number, color: number[]) => near((await look(image(number))).corner, color);
  /** La lámina que ocupa la tira, no solo la que está en la página. */
  const inView = (number: number) => image(number).evaluate((node) => {
    const [box, strip] = [node.getBoundingClientRect(), node.closest('.sq-laminas-tira')!.getBoundingClientRect()];
    return box.width > 0 && box.left >= strip.left - 1 && box.right <= strip.right + 1;
  });
  const choose = async (label: string, option: string | RegExp) => {
    await panel.getByRole('button', { name: new RegExp(`^${label}:`) }).click();
    await page.getByRole('option', { name: option }).click();
  };

  // Recorrer las láminas.
  await card.getByRole('button', { name: 'Revisar pieza' }).click();
  await step('el visor abre en la portada, a su medida y con el copy', ['Lámina 1 de 4', true, [1080, 1350], COPY], async () => [
    await where(), await painted(1, CREAM), (await look(image(1))).size, await text(),
  ]);
  /** Lo que mide la lámina y el alto que tiene para ella. */
  const room = async () => {
    const [seen, last, frame] = await Promise.all([image(1).boundingBox(), panel.getByText('Lámina 1 de 4').boundingBox(), panel.boundingBox()]);
    return { width: seen!.width, height: seen!.height, below: frame!.y + frame!.height - last!.y - last!.height, frame: frame!.height };
  };
  await step('la lámina ocupa el alto que haya y sus miniaturas quedan a la vista', [true, true, true], async () => {
    const { width, height, below, frame } = await room();
    return [height > frame * 0.6, Math.abs(width / height - 0.8) < 0.01, below >= 0 && below < 64];
  });
  const { width: narrow } = await room();
  await panel.getByRole('button', { name: 'Ampliar la pieza' }).click();
  await step('ampliada se ve más grande, con las miniaturas a la vista', [true, true], async () => [(await room()).width > narrow * 1.2, (await room()).below >= 0]);
  await panel.getByRole('button', { name: 'Ver los datos' }).click();
  await step('y vuelve a su tamaño, con sus datos al lado', [true, COPY], async () => [Math.abs((await room()).width - narrow) < 1, await text()]);
  await thumb(1).focus();
  await page.keyboard.press('ArrowRight');
  await step('con el teclado se pasa a la siguiente, y el foco va con ella', ['Lámina 2 de 4', true, true, 'true'], async () => [
    await where(), await inView(2), await thumb(2).evaluate((node) => node === document.activeElement), await thumb(2).getAttribute('aria-current'),
  ]);
  await page.keyboard.press('End');
  await step('Fin lleva a la última y de ahí no se pasa', ['Lámina 4 de 4', true], async () => {
    await page.keyboard.press('ArrowRight');
    return [await where(), await inView(4)];
  });
  await thumb(3).click();
  await step('una miniatura lleva a su lámina', ['Lámina 3 de 4', true, true], async () => [await where(), await inView(3), await painted(3, ROSE)]);
  await shot(page, '220-01-recorrer-claro');

  // Corregir solo la que se mira.
  await panel.getByRole('button', { name: 'Pedir un cambio' }).click();
  const side = page.getByRole('complementary', { name: 'Delegar', exact: true });
  const about = side.getByRole('textbox', { name: 'Escribe sobre esta pieza' });
  await step('su chat se abre al lado de la pieza, con la lámina citada y listo para escribir', [true, true, true], async () => [
    await side.locator('form').getByText('Lámina 3', { exact: true }).isVisible(), await about.evaluate((node) => node === document.activeElement), await panel.isVisible(),
  ]);
  const before = files(id);
  composes((dir) => {
    // Quien compone se sale de lo pedido: cambia también otra lámina.
    writeFileSync(join(dir, 'lamina-3.html'), html(GOLD, 'Idea 3'));
    writeFileSync(join(dir, 'lamina-1.html'), html(SKY, 'Otra portada'));
  });
  await ask('Fondo dorado', 'proponer_ajuste', { pieza: id, indicacion: 'Fondo dorado', laminas: [3] }, side);
  assert.match(prompts.at(-1)!, /"lamina_citada":3/);
  const one = side.getByRole('region', { name: 'Ajustar la lámina 3 de «Delegar»' });
  await step('la tarjeta sale ahí mismo y dice qué no se toca', true, () => one.getByText(/Las demás láminas y el copy siguen igual/).isVisible());
  await one.getByRole('button', { name: 'Ajustar la pieza' }).click();
  await step('el ajuste se encola', 'ajustes', async () => piece(id).status);
  await work();
  await step('cambia la tercera y nada más', ['Lámina 3 de 4', true, true], async () => [await where(), await inView(3), await painted(3, GOLD)]);
  await step('las demás láminas y el copy son los de antes', [true, false, COPY], async () => {
    const after = files(id);
    return [[0, 1, 3].every((index) => after[index].equals(before[index])), after[2].equals(before[2]), await text()];
  });

  // Comparar las dos versiones de la misma lámina.
  await choose('Comparar láminas con', 'Frente a la versión 1');
  const [old, now] = [panel.getByRole('img', { name: 'Lámina 3, versión 1' }), panel.getByRole('img', { name: 'Lámina 3, versión 2 · en uso' })];
  await step('se ve la tercera en las dos versiones, una junto a la otra', [true, true, true], async () => [
    near((await look(old)).corner, ROSE), near((await look(now)).corner, GOLD), (await old.boundingBox())!.x + (await old.boundingBox())!.width <= (await now.boundingBox())!.x,
  ]);
  await shot(page, '220-02-comparar-claro');
  await choose('Comparar láminas con', 'Sin comparar');

  // Rehacer el carrusel entero.
  await closePiece(page);
  composes((dir) => {
    [SKY, GOLD, NAVY].forEach((color, index) => writeFileSync(join(dir, `lamina-${index + 1}.html`), html(color, `Nueva ${index + 1}`)));
    return { cambia: 'estructura', slides: slidesOf(3), copies: copies('Otro copy.', 'acme/instagram') };
  });
  await ask('Reorganiza todo el carrusel en tres', 'proponer_ajuste', { pieza: id, indicacion: 'Reorganiza todo el carrusel en tres láminas', laminas: [] });
  const all = feed.getByRole('region', { name: 'Ajustar todo el carrusel «Delegar»' });
  await step('la tarjeta avisa de que puede cambiar cuántas son y su orden', true, () => all.getByText(/cuántas láminas son y su orden/).isVisible());
  await all.getByRole('button', { name: 'Ajustar la pieza' }).click();
  await step('el segundo ajuste se encola', 'ajustes', async () => piece(id).status);
  await work();
  await openPiece(page, id);
  await thumb(3).click();
  await step('ahora son tres, con otro diseño y el mismo copy', ['Lámina 3 de 3', true, 3, COPY], async () => [await where(), await painted(3, NAVY), piece(id).assets.length, await text()]);
  await thumb(3).focus();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, '220-03-rehecho-oscuro');

  // El documento de LinkedIn.
  await panel.getByRole('button', { name: 'LinkedIn', exact: true }).click();
  const link = panel.getByRole('link', { name: /^Documento PDF de 3 páginas/ });
  await step('el PDF de LinkedIn lleva las imágenes de Instagram en el mismo orden', ['application/pdf', 3, true], async () => {
    const response = await page.request.get(new URL((await link.getAttribute('href'))!, page.url()).href);
    const pdf = await response.body();
    const positions = files(id).map((image) => pdf.indexOf(image));
    const ordered = positions.every((offset, index) => offset > (positions[index - 1] ?? -1));
    return [response.headers()['content-type'], pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0, ordered];
  });
  await panel.getByRole('button', { name: 'Instagram', exact: true }).click();
  await step('en Instagram no hay documento', 0, () => link.count());

  // Volver a la primera versión.
  await choose('Versión de las láminas', /^Versión 1$/);
  await step('la primera se mira entera sin cambiar la pieza', ['Lámina 3 de 4', true, true, 3, 0], async () => [
    await where(), await painted(3, ROSE), await panel.getByText('Si la usas, vuelven también sus textos y su copy.').isVisible(), piece(id).assets.length,
    await panel.getByRole('button', { name: 'Pedir un cambio' }).count(),
  ]);
  await panel.getByRole('button', { name: 'Usar esta versión' }).click();
  await step('la vuelta se encola', 'produciendo', async () => piece(id).status);
  await work();
  await step('vuelven las cuatro láminas como versión nueva', [4, 4, [true, true, true, true]], async () => [
    piece(id).assets.length, piece(id).iteration, await Promise.all(FOUR.map((color, index) => painted(index + 1, color))),
  ]);

  // Una corrección que no se puede dibujar.
  await closePiece(page);
  composes((dir) => { writeFileSync(join(dir, 'lamina-2.html'), '<img src="https://fuera.test/a.png">'); });
  await ask('Ponle la foto de este enlace', 'proponer_ajuste', { pieza: id, indicacion: 'Usa la foto de https://fuera.test/a.png', laminas: [2] });
  const failed = feed.getByRole('region', { name: 'Ajustar la lámina 2 de «Delegar»' });
  await failed.getByRole('button', { name: 'Ajustar la pieza' }).click();
  await step('el tercer ajuste se encola', 'ajustes', async () => piece(id).status);
  await work();
  await step('la tarjeta dice por qué', true, async () => (await failed.getByRole('alert').innerText()).length > 0);
  await openPiece(page, id);
  await step('las láminas de antes siguen ahí', true, () => painted(2, NAVY));
  await shot(page, '220-04-error-oscuro');

  // En un teléfono.
  // Su chat, abierto al lado, la taparía.
  await side.getByRole('button', { name: 'Cerrar panel' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await step('en un teléfono ocupa la pantalla y cabe entera', [true, true], async () => [
    await fillsPhone(panel), await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ]);
  await thumb(1).click();
  await step('se ve la portada', ['Lámina 1 de 4', true], async () => [await where(), await inView(1)]);
  await image(1).scrollIntoViewIfNeeded();
  const box = (await image(1).boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  // Arrastrar el dedo desde el borde derecho hasta el izquierdo y soltarlo, también en Chromium de escritorio. Se
  // levanta quieto: soltado en marcha es un lanzamiento, y sin pantalla Chromium a veces lo deja a medias.
  const finger = (type: 'touchStart' | 'touchMove', x: number) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x: box.x + box.width * x, y: box.y + box.height / 2 }] });
  await finger('touchStart', 0.9);
  for (const x of [0.7, 0.5, 0.3, 0.1]) await finger('touchMove', x);
  await page.waitForTimeout(100);
  await finger('touchMove', 0.09);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await step('con el dedo se pasa a la siguiente', ['Lámina 2 de 4', true, 'true'], async () => [await where(), await inView(2), await thumb(2).getAttribute('aria-current')]);
  // Soltar la sesión antes corta el deslizamiento a medias.
  await touch.detach();
  await shot(page, '220-05-telefono-oscuro');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await shot(page, '220-06-telefono-claro');
  await page.keyboard.press('Escape');
  await step('al cerrar se sigue en el hilo', 0, () => panel.count());

  // Lo citado lleva a su lámina.
  await feed.getByRole('list', { name: 'Piezas citadas' }).getByRole('button', { name: /Lámina 3/ }).click();
  await step('la cita del mensaje abre el visor en su lámina', ['Lámina 3 de 4', true], async () => [await where(), await inView(3)]);
});

test('Un perfil con plantillas corrige una lámina de un carrusel sin tocar la plantilla ni las piezas que la usan', options, async (t) => {
  const { page, ctx, feed, ask, work, piece, composes, make, files } = await scene(t, 'squai', (dir) => {
    writeFileSync(join(dir, 'comun.css'), 'body{margin:0;height:100vh}');
    // Una mezcla: la portada parte de una plantilla del perfil y las demás tienen composición propia.
    const own = readFileSync(join(dir, 'plantillas/cita.html'), 'utf8').replace('{{title}}', 'Portada');
    FOUR.forEach((color, index) => writeFileSync(join(dir, `lamina-${index + 1}.html`), index ? html(color, `Idea ${index + 1}`) : own));
  });
  const profile = ctx.workspace.profile('squai');
  const template = `<!doctype html><html lang="es"><head><meta name="size" content="1080x1350"><meta name="formats" content="carrusel">
<style>body{margin:0;height:100vh;background:rgb(${SKY.join(',')})}</style></head><body><h1>{{title}}</h1></body></html>`;
  profile.write('templates', 'cita.html', template, 'archivos');
  const { id: first, card } = await make('Primera', ['instagram']);
  const { id: second } = await make('Segunda', ['instagram']);
  const [mine, other] = [files(first), files(second)];

  await card.getByRole('button', { name: 'Revisar pieza' }).click();
  const panel = page.getByRole('dialog', { name: 'Primera' });
  const cover = panel.getByRole('img', { name: 'Lámina 1', exact: true });
  await step('la portada sale de su plantilla', [true, [1080, 1350]], async () => {
    const { corner, size } = await look(cover);
    return [near(corner, SKY), size];
  });
  await closePiece(page);
  composes((dir) => { writeFileSync(join(dir, 'lamina-1.html'), html(GOLD, 'Portada')); });
  await ask('Cambia solo la portada', 'proponer_ajuste', { pieza: first, indicacion: 'Otra composición para la portada, sin la plantilla', laminas: [1] });
  await feed.getByRole('region', { name: 'Ajustar la lámina 1 de «Primera»' }).getByRole('button', { name: 'Ajustar la pieza' }).click();
  await step('el ajuste se encola', 'ajustes', async () => piece(first).status);
  await work();
  await openPiece(page, first);
  await step('cambia la portada; sus demás láminas, la plantilla y la otra pieza siguen igual', [true, true, true, true], async () => [
    near((await look(cover)).corner, GOLD),
    files(first).slice(1).every((file, index) => file.equals(mine[index + 1])),
    profile.read('templates', 'cita.html') === template,
    files(second).every((file, index) => file.equals(other[index])),
  ]);

  // La reinterpretación completa de la misma base, y la vuelta.
  await closePiece(page);
  const local = files(first);
  composes((dir) => {
    [NAVY, ROSE, MOSS].forEach((color, index) => writeFileSync(join(dir, `lamina-${index + 1}.html`), html(color, `Nueva ${index + 1}`)));
    return { cambia: 'estructura', slides: slidesOf(3), copies: copies(COPY, 'squai/instagram') };
  });
  await ask('Reorganiza todo el carrusel', 'proponer_ajuste', { pieza: first, indicacion: 'Tres láminas, sin la plantilla', laminas: [] });
  await feed.getByRole('region', { name: 'Ajustar todo el carrusel «Primera»' }).getByRole('button', { name: 'Ajustar la pieza' }).click();
  await step('el rediseño se encola', 'ajustes', async () => piece(first).status);
  await work();
  const untouched = () => profile.read('templates', 'cita.html') === template && files(second).every((file, index) => file.equals(other[index]));
  await step('se rehace entera sin tocar la plantilla ni la otra pieza', [3, true], async () => [piece(first).assets.length, untouched()]);

  await openPiece(page, first);
  await panel.getByRole('button', { name: 'Versión de las láminas' }).click();
  await page.getByRole('option', { name: /^Versión 2$/ }).click();
  await panel.getByRole('button', { name: 'Usar esta versión' }).click();
  await step('la vuelta se encola', 'produciendo', async () => piece(first).status);
  await work();
  await step('vuelven las láminas de antes del rediseño, y la otra pieza sigue igual', [4, true, true], async () => {
    const back = files(first);
    return [back.length, back.every((file, index) => file.equals(local[index])), untouched()];
  });
});
