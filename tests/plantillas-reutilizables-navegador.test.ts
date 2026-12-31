/**
 * Plantillas reutilizables, de punta a punta desde el hilo (#221), en un post y en un carrusel: se guarda el diseño de una
 * pieza con su nombre y su contexto, otra parte de él, se guarda una versión nueva y se vuelve a la primera. El dibujo y el
 * navegador son de verdad; el productor y el coordinador, de mentira. Cada paso dice qué se esperaba y qué se vio.
 *
 * Con `CE_CAPTURAS=<carpeta>` deja una captura de cada estado.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Locator, Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Item } from '../src/server/domain.ts';
import { mediaFolder } from '../src/server/media.ts';
import { slidesRenderer } from '../src/server/render.ts';
import { copies, headlessShell, useTool } from './support.ts';
import { closeMore, look, near, openApp, openMore, options, step } from './web-support.ts';

const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = async (target: Page | Locator, name: string) => {
  if (captures) await target.screenshot({ path: join(captures, `${name}.png`) });
};

const CREAM = [250, 240, 215];
const NAVY = [16, 32, 96];
const GREEN = [20, 110, 70];
const css = (color: number[]) => `body{margin:0;height:100vh;display:grid;place-items:center;background:rgb(${color.join(',')});color:#c33;font:700 90px sans-serif}`;
/** Una composición con su hoja aparte, como la escribe un productor. */
function compose(dir: string, titles: string[], color: number[]) {
  mkdirSync(join(dir, 'estilos'), { recursive: true });
  writeFileSync(join(dir, 'estilos/base.css'), css(color));
  titles.forEach((title, index) => writeFileSync(join(dir, `lamina-${index + 1}.html`), `<!doctype html><html lang="es"><head><link rel="stylesheet" href="estilos/base.css"></head><body><h1>${title}</h1></body></html>`));
}
const CONTEXT = 'Sirve para una idea con contraste. Úsala si hay una sola idea por lámina. No la uses para datos.';

for (const format of ['post', 'carrusel'] as const) {
  test(`el diseño de un ${format} se guarda desde el hilo, sirve a otra pieza y tiene versiones`, options, async (t) => {
    let turn: [string, Record<string, unknown>];
    let reply: { error?: string; propuesta?: string } = {};
    let make: (dir: string, titles: string[]) => object | void = () => {};
    let prompt = '';
    const { page, ctx, url } = await openApp(t, ['Acme'], { hasTouch: true }, async (_page, ctx) => {
      ctx.renderSlides = slidesRenderer(headlessShell());
      // La producción la confirma la persona en el hilo.
      ctx.store.updateHook('producir-propuesta', { enabled: false });
      ctx.store.updateHook('aprobar-preproduccion', { enabled: true });
      ctx.executor = async (input: ExecutorInput) => {
        if (input.agent === 'coordinador') {
          reply = await useTool(input, ...turn);
          return { respuesta: reply.error ?? 'Queda por confirmar.', piezas: [] };
        }
        const item = ctx.store.listItems().find(({ id }) => input.prompt.includes(id) || input.writable?.includes(id));
        const titles = (format === 'post' ? ['Uno'] : ['Uno', 'Dos', 'Tres', 'Cuatro']).map((title) => `${item?.title ?? ''} ${title}`.trim());
        const texts = { copies: copies('Un copy.', 'acme/instagram'), rules: [], slides: titles.map((title) => ({ title, body: '', note: '', source: '' })), script: '' };
        if (!input.writable) return texts;
        prompt = input.prompt;
        return { ...texts, revision: 'Lista.', no_se_pudo: '', ...make(input.writable, ctx.store.getItem(item?.id ?? '')?.spec?.slides.map((slide) => slide.title) ?? titles) };
      };
    });
    page.setDefaultTimeout(10_000);
    await page.goto(`${url}/?vista=chat&perfil=acme`);
    const files = ctx.workspace.profile('acme');
    assert.deepEqual(files.templatesFor({ format }), [], 'Acme empieza sin plantillas');
    const feed = page.getByRole('log', { name: 'Mensajes' });
    const ask = async (text: string, tool: string, args: Record<string, unknown>) => {
      turn = [tool, args];
      await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
      await page.getByRole('button', { name: 'Enviar' }).click();
      await feed.getByText(text, { exact: true }).waitFor();
      await ctx.queue.work('chat');
    };
    const piece = (id: string) => ctx.store.getItem(id) as Item;
    const bytes = (id: string) => piece(id).assets.map((asset) => readFileSync(mediaFolder(ctx.config).path(asset)).toString('base64'));
    const produce = async (title: string, message: string, how: typeof make) => {
      make = how;
      const { id } = ctx.store.createItem({ title, message, format, profile_id: 'acme' });
      await ask(`Produce ${title}`, 'proponer_produccion', { pieza: id });
      if (reply.error) return id;
      await feed.getByRole('region', { name: `Producir «${title}»` }).getByRole('button', { name: 'Producir' }).click();
      await step(`se encola ${title}`, true, async () => ctx.store.latestJob(id) !== null);
      while (await ctx.queue.work('produccion'));
      await step(`${title} queda en revisión`, 'revision', async () => piece(id).error ?? piece(id).status);
      return id;
    };
    const corner = async (id: string) => {
      const image = page.locator('body').getByRole('img', { name: 'medida' });
      await page.evaluate((src) => {
        document.querySelector('img[alt="medida"]')?.remove();
        document.body.append(Object.assign(document.createElement('img'), { alt: 'medida', src }));
      }, `data:image/jpeg;base64,${bytes(id)[0]}`);
      const seen = await look(image);
      await image.evaluate((node) => node.remove());
      return seen.corner;
    };
    const saving = (pieza: string, more: object = {}) => ({ pieza, version: 0, nombre: 'Idea con contraste', contexto: CONTEXT, formatos: [], reemplaza: '', ...more });
    /** Copia las láminas de una plantilla guardada y cambia solo sus textos. */
    const from = (folder: string) => (dir: string, titles: string[]) => {
      titles.forEach((title, index) => writeFileSync(join(dir, `lamina-${index + 1}.html`), readFileSync(join(dir, 'plantillas', folder, `lamina-${index + 1}.html`), 'utf8').replace(/<h1>.*<\/h1>/, `<h1>${title}</h1>`)));
      return { plantillas: [`plantilla:${folder}`] };
    };

    const first = await produce('Primera', '', (dir, titles) => compose(dir, titles, CREAM));
    ctx.store.setStatus(first, 'aprobada', null);
    const approved = [piece(first), bytes(first)];

    await ask('Guarda este diseño como «Idea con contraste»', 'proponer_plantilla', saving(first));
    const card = feed.getByRole('region', { name: 'Guardar la plantilla «Idea con contraste»' });
    const whole = await openMore(card);
    await step('la tarjeta dice aparte perfil, formato, procedencia y contexto', [true, true, true, true], async () =>
      Promise.all(['Perfil: Acme', `Formatos: ${format}`, '«Primera», versión 1', CONTEXT].map((text) => whole.getByText(text).isVisible())));
    await closeMore(whole);
    const sample = card.getByRole('img', { name: 'Lámina 1 del diseño' });
    await step('se ve el diseño que se va a guardar', true, async () => near((await look(sample)).corner, CREAM));
    await step('nada se guarda sin confirmar', null, async () => files.read('templates', 'idea-con-contraste.html'));
    await shot(page, `221-${format}-01-tarjeta-claro`);
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await shot(page, `221-${format}-02-tarjeta-oscuro`);
    await page.setViewportSize({ width: 390, height: 844 });
    await card.scrollIntoViewIfNeeded();
    await step('en un teléfono la tarjeta no desborda', true, async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (format === 'carrusel') {
      const strip = card.getByRole('group', { name: 'Vista previa' });
      await strip.focus();
      await page.keyboard.press('ArrowRight');
      await step('la tira se recorre con las flechas', true, async () => strip.evaluate((node) => node.scrollLeft > 0));
    }
    await shot(page, `221-${format}-03-tarjeta-movil`);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await card.getByRole('button', { name: 'Guardar plantilla' }).focus();
    await page.keyboard.press('Enter');
    await step('queda guardada en su perfil', true, async () => card.getByText('quedó en la Biblioteca de Acme, versión 1').isVisible());
    await step('la aprobada sigue igual', approved, async () => [piece(first), bytes(first)]);

    // Otra pieza, con la plantilla nombrada en su versión.
    const exact = await produce('Segunda', 'Usa exactamente plantilla:idea-con-contraste-v1', from('idea-con-contraste-v1'));
    await step('la nueva sale con ese diseño y sus propios textos', [true, ['plantilla:idea-con-contraste-v1']], async () => [near(await corner(exact), CREAM), piece(exact).spec?.templates]);

    // Mismo nombre: no se sobrescribe; se pide una versión nueva.
    const other = await produce('Tercera', 'Mantén el mensaje y cambia todo el diseño', (dir, titles) => compose(dir, titles, NAVY));
    await step('otra composición, sin plantilla', [true, undefined], async () => [near(await corner(other), NAVY), piece(other).spec?.templates]);
    await ask('Guárdala también como «idea con  contraste»', 'proponer_plantilla', saving(other, { nombre: 'idea con  contraste' }));
    await step('avisa que el nombre ya existe', true, async () => feed.getByText(/Ya hay una plantilla «Idea con contraste»/).first().isVisible());
    await ask('Que sea una versión nueva', 'proponer_plantilla', saving(other, { reemplaza: 'plantilla:idea-con-contraste-v1' }));
    const renewed = feed.getByRole('region', { name: 'Guardar una versión nueva de la plantilla «Idea con contraste»' });
    await renewed.getByRole('button', { name: 'Guardar versión nueva' }).tap();
    await step('queda como versión 2', true, async () => renewed.getByText('versión 2').isVisible());

    // La versión previa sigue sirviendo, junto a la vigente y a otra con el orden del catálogo invertido.
    files.write('templates', 'zeta.html', (files.read('templates', 'idea-con-contraste.html') as string).replace('content="Idea con contraste"', 'content="A primera vista"'), 'archivos');
    const inspired = await produce('Cuarta', 'Inspírate en plantilla:idea-con-contraste-v1 y plantilla:zeta-v1', (dir, titles) => {
      assert.deepEqual(readdirSync(join(dir, 'plantillas')).sort(), ['idea-con-contraste-v1', 'idea-con-contraste-v2', 'zeta-v1']);
      compose(dir, titles, GREEN);
      return { plantillas: ['plantilla:idea-con-contraste-v1', 'plantilla:zeta-v1'] };
    });
    assert.match(prompt, new RegExp(`plantilla «Idea con contraste», \`plantilla:idea-con-contraste-v2\`\\. Contexto: ${CONTEXT.slice(0, 20)}`));
    await step('combina rasgos de las dos y dice cuáles', [true, ['plantilla:idea-con-contraste-v1', 'plantilla:zeta-v1']], async () => [near(await corner(inspired), GREEN), piece(inspired).spec?.templates]);
    const again = await produce('Quinta', 'Usa exactamente plantilla:idea-con-contraste-v1', from('idea-con-contraste-v1'));
    await step('la versión 1 se ve como antes', true, async () => near(await corner(again), CREAM));

    // Retirada: lo que nadie conserva se pregunta; no se cambia por otra.
    const missing = await produce('Sexta', 'Usa plantilla:inexistente-v1', () => assert.fail('No se compone'));
    await step('falta la base: se resuelve en el hilo', ['idea', true], async () => [piece(missing).status, await feed.getByText(/pide la plantilla plantilla:inexistente-v1/).first().isVisible()]);
    await step('la aprobada sigue igual al final', approved, async () => [piece(first), bytes(first)]);

    // En la Biblioteca se lee para qué sirve, y se vuelve a la versión anterior desde el chat.
    await page.goto(`${url}/?vista=biblioteca&perfil=acme&seccion=marca`);
    await page.getByText('Idea con contraste', { exact: true }).first().click();
    await step('la Biblioteca muestra su contexto y sus láminas', [true, true], async () => [
      await page.getByRole('heading', { name: 'Para qué sirve' }).isVisible(), await page.locator('iframe').first().isVisible(),
    ]);
    await shot(page, `221-${format}-04-biblioteca`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await step('en un teléfono la plantilla no desborda', true, async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot(page, `221-${format}-06-biblioteca-movil-oscuro`);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await page.getByRole('button', { name: 'Pedir un cambio en el chat' }).click();
    await step('el pedido queda escrito, sin enviarse', true, async () => (await page.getByRole('textbox', { name: 'Mensaje' }).inputValue()).startsWith('Quiero cambiar la plantilla «Idea con contraste»'));
    await ask('Corrige para qué sirve', 'proponer_contexto_de_plantilla', { plantilla: 'plantilla:idea-con-contraste-v2', nombre: '', contexto: 'Sirve para abrir una serie.' });
    const context = feed.getByRole('region', { name: 'Cambiar el contexto de la plantilla «Idea con contraste»' });
    await step('la corrección muestra la plantilla', true, async () => near((await look(context.getByRole('img', { name: 'Lámina 1 del diseño' }))).corner, NAVY));
    await context.getByRole('button', { name: 'Guardar contexto' }).click();
    await step('se guarda el contexto', true, async () => (files.read('templates', 'idea-con-contraste.html') ?? '').includes('Sirve para abrir una serie.'));
    await ask('Vuelve a la primera versión de la plantilla', 'proponer_cambio', { alcance: 'La plantilla', conflicto: '', cambios: [{ archivo: 'recursos:templates/idea-con-contraste.html', anterior: '', seccion: '', instruccion: '', restaurar: 1, borrar: false }] });
    const restore = feed.getByRole('region', { name: 'Restaurar la plantilla «Idea con contraste» de Acme' });
    await step('muestra a qué diseño vuelve, sin su código', [true, 0], async () => [near((await look(restore.getByRole('img', { name: 'Lámina 1 del diseño' }))).corner, CREAM), await restore.getByText('<meta').count()]);
    await shot(page, `221-${format}-05-restaurar`);
    await restore.getByRole('button', { name: 'Restaurar' }).click();
    await step('la plantilla vuelve a la versión 1', files.version('templates', 'idea-con-contraste.html', 1)?.content, async () => files.read('templates', 'idea-con-contraste.html'));
  });
}
