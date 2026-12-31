/**
 * Un post con la identidad de su perfil, de punta a punta desde el hilo (#219): dos perfiles, uno sin plantillas y otro con
 * varias. Claude es de prueba y escribe siempre lo mismo; la imagen la dibuja el render de verdad, sin red. Cada paso dice
 * qué se esperaba y qué se observó. Con `CE_CAPTURAS=<carpeta>` deja capturas para revisar la interfaz.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Context } from '../src/server/context.ts';
import type { Item } from '../src/server/domain.ts';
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

const TITLE = 'Delegar no es soltar';
const COPY = 'Delegar empieza por decir qué esperas.';
const NO_QR = 'Dos cosas que no pude hacer como pediste:\n1. El titular no cabe en dos renglones. El tamaño mínimo de título que permite el sistema de diseño es 116 px, y a ese tamaño «Prohibiste la IA por correo y tu equipo» ocupa tres renglones. Dejé tres renglones.\n2. La foto no cambia porque es la única que tiene el perfil.';
const CREAM = [250, 240, 215];
const NAVY = [16, 32, 96];
const rgb = (color: number[]) => `rgb(${color.join(',')})`;
const slide = (background: number[], ink: number[], size = '1080x1080') => `<!doctype html><html lang="es"><head><meta name="size" content="${size}">
<style>body{margin:0;height:100vh;display:grid;place-items:center;background:${rgb(background)};color:${rgb(ink)};font:700 110px sans-serif}</style></head><body><h1>${TITLE}</h1></body></html>`;

/** La app con un productor que compone lo que diga `compose`, el render de verdad y un coordinador que usa una herramienta. */
async function scene(t: Parameters<typeof openApp>[0], profile: string, compose: (dir: string, turn: number) => object | void) {
  let turn: [string, Record<string, unknown>];
  let composed = 0;
  const { page, url, ctx } = await openApp(t, ['Acme'], {}, async (_page, ctx) => {
    ctx.renderSlides = slidesRenderer(headlessShell());
    ctx.store.updateHook('aprobar-preproduccion', { enabled: true });
    ctx.executor = async (input: ExecutorInput) => {
      if (input.agent === 'coordinador') {
        await useTool(input, ...turn);
        return { respuesta: 'Queda por confirmar.', piezas: [] };
      }
      const texts = { copies: copies(COPY, `${profile}/instagram`), rules: [], slides: [{ title: TITLE, body: '', note: '', source: '' }], script: '' };
      return input.writable ? { ...texts, revision: 'Lista.', ...compose(input.writable, ++composed) } : texts;
    };
  });
  page.setDefaultTimeout(10_000);
  const feed = page.getByRole('log', { name: 'Mensajes' });
  const ask = async (text: string, tool: string, args: Record<string, unknown>) => {
    turn = [tool, args];
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await feed.getByText(text, { exact: true }).waitFor();
    await ctx.queue.work('chat');
  };
  const work = async () => { while (await ctx.queue.work()); };
  await page.goto(`${url}/?vista=chat&perfil=${profile}`);
  return { page, ctx, feed, ask, work };
}

const piece = (ctx: Context, id: string) => ctx.store.getItem(id) as Item;

test('Un perfil sin plantillas pide su post, lo revisa junto al hilo, le cambia el fondo y vuelve al primero', options, async (t) => {
  const { page, ctx, feed, ask, work } = await scene(t, 'acme', (dir, turn) => {
    writeFileSync(join(dir, 'lamina-1.html'), turn === 1 ? slide(CREAM, NAVY) : slide(NAVY, CREAM));
    return turn === 1 ? {} : { cambia: 'composicion', no_se_pudo: NO_QR, slides: [{ title: 'Otro titular', body: '', note: '', source: '' }], learning: '', learning_scope: 'formato' };
  });
  assert.deepEqual(ctx.workspace.profile('acme').templatesFor({ format: 'post' }), [], 'Acme no tiene plantillas');
  const { id } = ctx.store.createItem({ title: 'Mandar un correo que prohíbe la IA no cambia lo que tu equipo pega en el chat', format: 'post', profile_id: 'acme' });
  const panel = page.getByRole('dialog', { name: 'Mandar un correo que prohíbe la IA no cambia lo que tu equipo pega en el chat' });
  const image = panel.getByRole('img', { name: 'Lámina 1' });

  await ask('Haz el post de delegar', 'proponer_produccion', { pieza: id });
  const made = feed.getByRole('region', { name: 'Producir «Mandar un correo que prohíbe la IA no cambia lo que tu equipo pega en el chat»' });
  await made.getByRole('button', { name: 'Producir' }).focus();
  await page.keyboard.press('Enter');
  await step('mientras trabaja, la tarjeta lo dice y no hay nada que revisar', [true, 0], async () => [
    await made.getByText('Espera turno', { exact: true }).isVisible(),
    await made.getByRole('button', { name: 'Revisar pieza' }).count(),
  ]);
  await work();
  await step('al terminar, la tarjeta lo dice sin recargar', [true, 'revision'], async () => [await made.getByText('Pieza en revisión', { exact: true }).isVisible(), piece(ctx, id).status]);
  await made.getByRole('button', { name: 'Revisar pieza' }).focus();
  await page.keyboard.press('Enter');
  await step('el visor dice la cuenta y muestra el copy y la imagen, a la medida que dijo la composición', [true, COPY, [1080, 1080], true], async () => {
    const { size, corner } = await look(image);
    return [await panel.getByRole('switch', { name: 'Acme en Instagram' }).isVisible(), await panel.getByRole('textbox', { name: 'Texto', exact: true }).inputValue(), size, near(corner, CREAM)];
  });
  await step('la imagen se ve entera en el panel', true, async () => {
    const [box, frame] = [(await image.boundingBox())!, (await panel.boundingBox())!];
    return box.x >= frame.x && box.x + box.width <= frame.x + frame.width && Math.abs(box.width - box.height) <= 1;
  });
  await shot(page, '219-01-revisar-claro');

  await closePiece(page);
  await ask('Fondo azul y un código QR', 'proponer_ajuste', { pieza: id, indicacion: 'Cambia la composición: fondo azul y un código QR. Conserva el mensaje.' });
  const changed = feed.getByRole('region', { name: 'Ajustar «Mandar un correo que prohíbe la IA no cambia lo que tu equipo pega en el chat»' });
  await changed.getByRole('button', { name: 'Ajustar la pieza' }).click();
  await step('el ajuste se encola', 'ajustes', async () => piece(ctx, id).status);
  await work();
  await changed.getByRole('button', { name: 'Ver más' }).waitFor();
  const lone = (name: string) => changed.screenshot({ path: `${process.env.CE_CAPTURAS}/${name}.png`, scale: 'css' });
  await page.mouse.move(5, 5);
  await lone('sola-claro');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.waitForTimeout(500);
  await lone('sola-oscuro');
  await changed.getByRole('button', { name: 'Ver más' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${process.env.CE_CAPTURAS}/abierta.png` });
  await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await changed.scrollIntoViewIfNeeded();
  await shot(page, '219-02-ajuste-oscuro');
  await openPiece(page, id);
  await step('cambia el fondo y el mensaje sigue igual', [true, TITLE, COPY], async () => [
    near((await look(image)).corner, NAVY),
    piece(ctx, id).spec?.slides[0].title ?? '',
    await panel.getByRole('textbox', { name: 'Texto', exact: true }).inputValue(),
  ]);
  await closePiece(page);

  await ask('Vuelve al primero', 'proponer_version_visual', { pieza: id, version: 1 });
  const back = feed.getByRole('region', { name: 'Volver a la versión 1 de «Mandar un correo que prohíbe la IA no cambia lo que tu equipo pega en el chat»' });
  await back.getByRole('button', { name: 'Usar esta versión' }).click();
  await step('la vuelta se encola', 'produciendo', async () => piece(ctx, id).status);
  await work();
  await openPiece(page, id);
  await step('vuelve la primera imagen como versión nueva', [true, 3], async () => [near((await look(image)).corner, CREAM), piece(ctx, id).iteration]);

  await page.setViewportSize({ width: 390, height: 844 });
  await step('en un teléfono el visor cabe entero', [true, true], async () => {
    const box = (await image.boundingBox())!;
    return [box.x >= 0 && box.x + box.width <= 390, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)];
  });
  await shot(page, '219-03-telefono-oscuro');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await shot(page, '219-04-telefono-claro');
  await step('en un teléfono ocupa la pantalla y tiene el foco', true, () => fillsPhone(panel));
  await page.keyboard.press('Escape');
  await step('y al cerrarlo se sigue en el hilo', [0, true], async () => [await panel.count(), await page.getByRole('textbox', { name: 'Mensaje' }).isVisible()]);
  await back.scrollIntoViewIfNeeded();
  await shot(page, '219-05-hilo-telefono');
});

test('Un perfil con plantillas adapta la suya en una pieza sin tocar la plantilla ni las demás', options, async (t) => {
  let broken = false;
  const { page, ctx, feed, ask, work } = await scene(t, 'squai', (dir, turn) => {
    // Parte de la plantilla del perfil que dejaron en la carpeta; al corregir, la deja atrás.
    const own = readFileSync(join(dir, 'plantillas/cita.html'), 'utf8').replace('{{title}}', TITLE);
    writeFileSync(join(dir, 'lamina-1.html'), broken ? '<img src="https://fuera.test/a.png">' : turn < 3 ? own : slide(NAVY, CREAM, '1080x1350'));
  });
  const files = ctx.workspace.profile('squai');
  const template = `${slide([200, 30, 60], CREAM, '1080x1350').replace(TITLE, '{{title}}').replace('</head>', '<meta name="formats" content="post"></head>')}`;
  files.write('templates', 'cita.html', template, 'archivos');
  assert.ok(files.templatesFor({ format: 'post' }).length > 1, 'Squai tiene varias plantillas');
  const [first, second] = ['Primera', 'Segunda'].map((title) => ctx.store.createItem({ title, format: 'post', profile_id: 'squai' }).id);
  for (const id of [first, second]) {
    await ask(`Produce ${piece(ctx, id).title}`, 'proponer_produccion', { pieza: id });
    await feed.getByRole('region', { name: `Producir «${piece(ctx, id).title}»` }).getByRole('button', { name: 'Producir' }).click();
    await step(`se encola ${piece(ctx, id).title}`, true, async () => ctx.store.latestJob(id) !== null);
    await work();
  }
  const bytes = (id: string) => readFileSync(mediaFolder(ctx.config).path(piece(ctx, id).assets[0]));
  const untouched = bytes(second);
  await feed.getByRole('region', { name: 'Producir «Primera»' }).getByRole('button', { name: 'Revisar pieza' }).click();
  const panel = page.getByRole('dialog', { name: 'Primera' });
  const image = panel.getByRole('img', { name: 'Lámina 1' });
  await step('sale con el diseño de su plantilla y en su cuenta', [true, [1080, 1350], true], async () => {
    const { size, corner } = await look(image);
    return [near(corner, [200, 30, 60]), size, await panel.getByRole('switch', { name: 'Squai en Instagram' }).isVisible()];
  });

  await closePiece(page);
  await ask('Otra composición, sin la plantilla', 'proponer_ajuste', { pieza: first, indicacion: 'Cambia toda la composición. Conserva el mensaje.' });
  const adjusted = feed.getByRole('region', { name: 'Ajustar «Primera»' });
  await adjusted.first().getByRole('button', { name: 'Ajustar la pieza' }).click();
  await step('el ajuste se encola', 'ajustes', async () => piece(ctx, first).status);
  await work();
  await openPiece(page, first);
  await step('cambia esta pieza; la plantilla y la otra siguen igual', [true, true, true], async () => [
    near((await look(image)).corner, NAVY), files.read('templates', 'cita.html') === template, bytes(second).equals(untouched),
  ]);

  broken = true;
  await closePiece(page);
  await ask('Ponle la foto de este enlace', 'proponer_ajuste', { pieza: first, indicacion: 'Usa la foto de https://fuera.test/a.png' });
  await adjusted.last().getByRole('button', { name: 'Ajustar la pieza' }).click();
  await step('el segundo ajuste se encola', 'ajustes', async () => piece(ctx, first).status);
  await work();
  await step('si no se puede dibujar, la tarjeta dice por qué', true, async () => /no (?:hay|tiene) red/.test(await adjusted.last().getByRole('alert').innerText()));
  await adjusted.last().scrollIntoViewIfNeeded();
  await shot(page, '219-06-error');
  await openPiece(page, first);
  await step('y la imagen de antes sigue ahí', true, async () => near((await look(image)).corner, NAVY));
});
