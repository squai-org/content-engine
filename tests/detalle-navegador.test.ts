/**
 * Regresión del detalle de la pieza (#243): los formatos y los estados desde el mismo lugar, sin ventana y volviendo a donde se
 * estaba. Datos controlados, sin Claude y sin envíos. Se ejecuta sola: `node --test tests/detalle-navegador.test.ts`.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { channelId, type Format, principalOf, type Spec, type Status } from '../src/server/domain.ts';
import { linkedinAccount, PHOTO, reelProposal, slide } from './support.ts';
import { capture, closePiece, fillsPhone, openApp, openPiece, options, step } from './web-support.ts';

const NOW = new Date('2027-03-22T13:00:00Z');
/** Miércoles 24 de marzo a las 09:00 en Bogotá. */
const DATE = '2027-03-24T14:00:00.000Z';

const drawn: Spec = { template: '', script: '', slides: [slide, { ...slide, title: 'Decide solo' }] };
const filmed: Spec = { template: '', slides: [], script: reelProposal.script, tomas: reelProposal.tomas, propuesta: reelProposal.propuesta };

type Case = {
  title: string;
  format: Format;
  status: Status;
  spec?: Spec;
  assets?: string[];
  error?: string;
  /** Lo que se ve: cómo está, lo que se puede hacer sin abrir el menú y lo que hay en él, además de eliminar. */
  says: string;
  does: string[];
  menu: string[];
};

const CASES: Case[] = [
  { title: 'Idea de post', format: 'post', status: 'idea', says: 'Idea', does: ['Pedir un cambio', 'Producir'], menu: [] },
  { title: 'Guion de motion', format: 'motion', status: 'preproduccion', spec: filmed, says: 'Guion por aprobar', does: ['Pedir un cambio', 'Aprobar y producir'], menu: ['Escribir otro guion'] },
  { title: 'Reel sin grabar', format: 'reel', status: 'esperando-material', spec: filmed, says: 'Falta tu grabación', does: ['Pedir un cambio'], menu: ['Volver al guion'] },
  { title: 'Carrusel por aprobar', format: 'carrusel', status: 'revision', spec: drawn, assets: ['uno.jpg', 'dos.jpg'], says: 'Por aprobar', does: ['Pedir un cambio', 'Programar…'], menu: ['Reemplazar con mi archivo…', 'Rehacer desde cero', 'Publicar ahora…'] },
  { title: 'Carrusel con cambios', format: 'carrusel', status: 'ajustes', spec: drawn, assets: ['tres.jpg', 'cuatro.jpg'], says: 'Cambios por aplicar', does: ['Aplicar los cambios'], menu: [] },
  { title: 'Texto programado', format: 'texto', status: 'aprobada', spec: { ...drawn, slides: [] }, says: 'Programada', does: ['Pedir un cambio', 'Cambiar horario'], menu: ['Volver a revisión', 'Publicar ahora…'] },
  { title: 'Motion en la red', format: 'motion', status: 'publicada', spec: filmed, assets: ['motion.mp4'], says: 'Publicada', does: [], menu: [] },
  { title: 'Story con fallo', format: 'story', status: 'error', spec: { ...drawn, slides: [slide] }, assets: ['story.jpg'], error: 'Se cortó la conexión.', says: 'Con error', does: ['Pedir un cambio', 'Programar…', 'Reintentar'], menu: ['Reemplazar con mi archivo…', 'Volver a revisión', 'Publicar ahora…'] },
];

async function openCases(t: Parameters<typeof openApp>[0], cases: Case[]) {
  const ids = new Map<string, string>();
  const app = await openApp(t, [], { locale: 'es-CO' }, async (page, ctx, clock) => {
    clock.set(NOW.toISOString());
    await page.clock.setFixedTime(NOW);
    ctx.store.saveChannel('squai', 'instagram', { accountId: 'squai', username: 'squai', avatar: '', token: 'tok', expiresAt: null });
    ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
    for (const { id } of ctx.store.listHooks()) ctx.store.updateHook(id, { enabled: false });
    // Las imágenes no se guardan: basta con que se pidan.
    await page.route('**/media/*.jpg*', (route) => route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(PHOTO.split(',')[1], 'base64') }));
    for (const { title, format, status, spec = null, assets = [], error = null } of cases) {
      const { id } = ctx.store.createItem({ title, format, scheduled_at: DATE }, [{ profile_id: 'squai', network: format === 'texto' ? 'linkedin' : 'instagram' }]);
      const made = !['idea', 'preproduccion', 'esperando-material'].includes(status);
      ctx.store.updateItem(id, { spec, assets, iteration: made ? 1 : 0 });
      const [publication] = ctx.store.listPublications(id);
      if (spec) {
        const number = ctx.store.copies.add(publication, { copy: `El texto de ${title}.`, first_comment: '', base: null, author: 'agente', request: '', assignment_id: null });
        ctx.store.copies.use(publication, number, false);
      }
      if (status === 'publicada') ctx.store.updatePublication(id, publication.profile_id, publication.network, { status, permalink: 'https://www.instagram.com/p/x/' });
      ctx.store.setStatus(id, status, error);
      ids.set(title, id);
    }
  });
  app.page.setDefaultTimeout(10_000);
  return { ...app, id: (title: string) => ids.get(title) as string };
}

const detail = (page: Page, title: string) => page.getByRole('dialog', { name: title, exact: true });
/** Las acciones a la vista, sin las de la cabecera. */
const does = (page: Page, title: string) => async () => (await detail(page, title).locator('.sq-central-acciones').getByRole('button').allInnerTexts()).map((text) => text.trim());
const windows = (page: Page) => page.locator('.backdrop').count();

test('cada formato en cada estado dice cómo está y ofrece solo lo que se puede hacer', options, async (t) => {
  const { page, url, id } = await openCases(t, CASES);
  await page.goto(`${url}/?vista=principal&perfil=squai`);
  for (const { title, format, spec, assets = [], error, says, does: actions, menu } of CASES) {
    await openPiece(page, id(title));
    const piece = detail(page, title);
    await piece.getByText(says, { exact: true }).first().waitFor();
    await step(`${title}: lo que se puede hacer`, actions, does(page, title));
    // Lo que ya salió en todas partes no tiene canales que elegir.
    await step(`${title}: su fecha y sus canales`, [true, says === 'Publicada' ? 0 : format === 'texto' || format === 'story' ? 1 : 2], async () => [
      await piece.getByText(says === 'Publicada' ? 'Se publicó el' : 'Se publica el', { exact: true }).isVisible(),
      await piece.getByRole('region', { name: 'Canales' }).getByRole('switch').count(),
    ]);
    if (assets.length > 1) await step(`${title}: sus láminas`, true, () => piece.getByText(`1 de ${assets.length}`).isVisible());
    if (spec && !assets.length && format !== 'texto') await step(`${title}: su guion, en el lugar de la pieza`, true, () => piece.locator('.sq-visor-hoja').isVisible());
    if (error) await step(`${title}: por qué falló`, true, () => piece.getByText(error).isVisible());
    await piece.getByRole('button', { name: 'Más acciones' }).click();
    await step(`${title}: el menú`, [...menu, 'Eliminar la pieza…'], async () => (await page.getByRole('menuitem').allInnerTexts()).map((text) => text.trim()));
    await page.keyboard.press('Escape');
    await step(`${title}: lo que ya no está`, [0, 0, 0], async () => [await windows(page), await page.getByText('Ver registros').count(), await page.getByText('Abrir pieza').count()]);
    await capture(page, `243-${title.toLowerCase().replaceAll(' ', '-')}`);
    await closePiece(page);
    await piece.waitFor({ state: 'detached' });
  }
});

test('se abre desde Calendario, Producción y un enlace, y al cerrarla se vuelve a donde se estaba', options, async (t) => {
  const title = 'Carrusel por aprobar';
  const { page, url, id } = await openCases(t, CASES);
  const view = () => new URL(page.url()).searchParams.get('vista');
  const closes = async (from: string) => {
    await detail(page, title).waitFor();
    await closePiece(page);
    await step(`se vuelve a ${from}`, [from, 0], async () => [view(), await detail(page, title).count()]);
  };

  await page.goto(`${url}/?vista=calendario&perfil=squai`);
  // Ese día hay ocho: en la celda se ven dos, y las demás al abrir el día entero.
  await page.getByRole('button', { name: /^6 más el / }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Carrusel por aprobar/ }).click();
  await closes('calendario');

  await page.goto(`${url}/?vista=principal&perfil=squai`);
  await page.getByRole('complementary', { name: 'Producción', exact: true }).getByRole('button', { name: /^Carrusel por aprobar/ }).click();
  await closes('principal');

  // Un enlace a Revisión, que ya no existe, abre Producción.
  await page.goto(`${url}/?vista=revision&perfil=squai`);
  await page.getByRole('complementary', { name: 'Producción', exact: true }).getByRole('button', { name: /^Carrusel por aprobar/ }).click();
  await closes('principal');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${url}/?vista=principal&perfil=squai&pieza=${id(title)}`);
  await step('en el teléfono ocupa la pantalla', true, () => fillsPhone(detail(page, title)));
  await step('y no se desborda', true, () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture(page, '243-telefono');
});

test('pedir un cambio cita la lámina que se mira, y el texto de cada canal se guarda al salir del campo', options, async (t) => {
  const title = 'Carrusel por aprobar';
  const { page, url, id, ctx } = await openCases(t, CASES);
  await page.goto(`${url}/?vista=principal&perfil=squai&pieza=${id(title)}`);
  const piece = detail(page, title);

  const text = piece.getByRole('textbox', { name: 'Texto', exact: true });
  await text.fill('Lo escribí yo.');
  await text.blur();
  const stored = () => ctx.store.listPublications(id(title));
  await step('se guarda como una versión nueva', ['Lo escribí yo.', true], async () => [stored()[0].copy, (await piece.getByRole('button', { name: /^Versión del texto:/ }).innerText()).includes('en uso')]);

  await piece.getByRole('switch', { name: 'Squai en LinkedIn' }).click();
  await step('un canal nuevo empieza sin texto y deja pedirlo', ['', true], async () => [stored().find(({ network }) => network === 'linkedin')?.copy, await piece.getByRole('button', { name: 'Pedir el texto' }).isVisible()]);
  await piece.getByRole('switch', { name: 'Squai en LinkedIn' }).click();
  await step('al quitarlo, el otro sigue como estaba', [['squai/instagram', 'Lo escribí yo.']], async () => stored().map((entry) => [channelId(entry), entry.copy]));

  await piece.getByRole('button', { name: 'Ver la lámina 2' }).click();
  await piece.getByRole('button', { name: 'Pedir un cambio' }).click();
  const side = page.getByRole('complementary', { name: title, exact: true });
  await step('su chat se abre al lado, con la lámina citada y la pieza a la vista', [true, true], async () => [
    await side.locator('form').getByText(/Lámina 2/).isVisible(),
    await piece.isVisible(),
  ]);
  await side.getByRole('button', { name: 'Cerrar panel' }).click();
  await step('al cerrar el chat, el foco vuelve a la pieza', [0, true], async () => [await side.count(), await piece.evaluate((node) => node.contains(document.activeElement))]);
  assert.equal(await windows(page), 0);
});

test('los detalles avanzados llegan cerrados, y eliminar pide confirmarlo', options, async (t) => {
  const title = 'Carrusel por aprobar';
  const { page, url, id, ctx } = await openCases(t, CASES);
  await page.goto(`${url}/?vista=principal&perfil=squai&pieza=${id(title)}`);
  const piece = detail(page, title);
  const advanced = piece.getByRole('button', { name: 'Detalles avanzados' });
  await step('cerrados', 'false', () => advanced.getAttribute('aria-expanded'));
  await advanced.click();
  for (const section of ['Contenido de las láminas', 'Mensaje y formato', 'Historial']) await piece.getByRole('button', { name: section }).waitFor();

  await piece.getByRole('button', { name: 'Más acciones' }).click();
  await page.getByRole('menuitem', { name: 'Eliminar la pieza…' }).click();
  const confirm = page.getByRole('dialog', { name: '¿Eliminar esta pieza?' });
  await confirm.getByRole('button', { name: 'Cancelar' }).click();
  await step('cancelar la deja', true, async () => ctx.store.getItem(id(title)) !== null);
  await piece.getByRole('button', { name: 'Más acciones' }).click();
  await page.getByRole('menuitem', { name: 'Eliminar la pieza…' }).click();
  await confirm.getByRole('button', { name: 'Eliminar' }).click();
  await step('confirmar la borra y cierra su detalle', [true, 0], async () => [!ctx.store.getItem(id(title)), await piece.count()]);
});

test('una pieza derivada y su carrusel se abren una desde la otra, con el teclado y en el teléfono', options, async (t) => {
  const [source, derived] = ['Carrusel por aprobar', 'Texto programado'];
  const { page, url, id, ctx } = await openCases(t, CASES);
  const conversation_id = principalOf('squai');
  const { id: assignment } = ctx.store.coordination.assign(
    { profile_id: 'squai', conversation_id, message_id: 1, kind: 'texto', brief: 'Un texto', refs: [], target: null, source: { item_id: id(source), version: 1 } },
    () => ctx.store.enqueue('encargo', 'planner', null)!,
  );
  ctx.store.coordination.finish(assignment, { create: () => ctx.store.getItem(id(derived))!, note: '', used: [] });

  const linked = async (title: string) => {
    const piece = detail(page, title);
    await piece.getByRole('button', { name: 'Detalles avanzados' }).click();
    await piece.getByRole('button', { name: /^Piezas vinculadas/ }).click();
    return piece.getByRole('region', { name: 'Piezas vinculadas' });
  };
  await page.goto(`${url}/?vista=principal&perfil=squai&pieza=${id(derived)}`);
  const origin = await linked(derived);
  await origin.getByText('Origen, versión 1').waitFor();
  await origin.scrollIntoViewIfNeeded();
  await capture(page, '297-derivada');
  await origin.getByRole('button', { name: source }).press('Enter');
  await detail(page, source).waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  const back = await linked(source);
  await back.getByText('Sale de la versión 1').waitFor();
  await step('no se desborda', true, () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await back.scrollIntoViewIfNeeded();
  await capture(page, '297-origen-telefono');
  await back.getByRole('button', { name: derived }).click();
  await detail(page, derived).waitFor();
});
