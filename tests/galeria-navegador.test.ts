/**
 * La galería de piezas de la Biblioteca y lo que espera en su Memoria. Datos controlados, sin Claude y sin envíos. Se ejecuta
 * sola: `node --test tests/galeria-navegador.test.ts`. Con `CE_CAPTURAS=<carpeta>` deja capturas para revisar la interfaz.
 */
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { Format, Status } from '../src/server/domain.ts';
import { capture, closePiece, openApp, options, step } from './web-support.ts';

const NOW = new Date('2027-03-22T13:00:00Z');
const SIZE: Partial<Record<Format, [number, number]>> = { story: [1080, 1920], carrusel: [1080, 1080] };
const picture = (name: string) => {
  const [width, height] = SIZE[name.split('-')[0] as Format] ?? [1080, 1350];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#8a8ef9"/></svg>`;
};

type Piece = { title: string; format: Format; status: Status; day: string; profile?: string };
const PIECES: Piece[] = [
  { title: 'Sale el jueves', format: 'post', status: 'aprobada', day: '2027-03-25' },
  { title: 'Sale el miércoles', format: 'story', status: 'revision', day: '2027-03-24' },
  { title: 'Salió el sábado', format: 'carrusel', status: 'publicada', day: '2027-03-20' },
  { title: 'Solo palabras', format: 'texto', status: 'publicada', day: '2027-03-19' },
  { title: 'Una idea', format: 'post', status: 'idea', day: '2027-03-26' },
  { title: 'De Ana', format: 'post', status: 'publicada', day: '2027-03-18', profile: 'ana' },
  ...Array.from({ length: 40 }, (_, index): Piece => ({ title: `Anterior ${index + 1}`, format: 'post', status: 'publicada', day: `2027-01-${String(31 - (index % 28)).padStart(2, '0')}` })),
];

const open = (t: Parameters<typeof openApp>[0]) =>
  openApp(t, ['Ana'], { locale: 'es-CO' }, async (page, ctx, clock) => {
    clock.set(NOW.toISOString());
    await page.clock.setFixedTime(NOW);
    for (const { title, format, status, day, profile = 'squai' } of PIECES) {
      const network = format === 'texto' ? 'linkedin' : 'instagram';
      const { id } = ctx.store.createItem({ title, format, profile_id: profile, scheduled_at: `${day}T15:00:00.000Z` }, [{ profile_id: profile, network }]);
      const assets = status === 'idea' || format === 'texto' ? [] : [`${format}-${id}.svg`];
      ctx.store.updateItem(id, { assets, iteration: status === 'idea' ? 0 : 1 });
      ctx.store.setStatus(id, status, null);
      if (title === 'Sale el miércoles') ctx.store.addLearning({ text: 'Cierra con una pregunta.', profile_id: 'squai', status: 'pendiente', scope: { kind: 'global', value: '' }, item_id: id, reason: 'Lo pidió la corrección.' });
    }
    await page.route('**/media/*.svg*', (route) => route.fulfill({ contentType: 'image/svg+xml', body: picture(new URL(route.request().url()).pathname.split('/').at(-1)!) }));
  });

const titles = (page: Page, group: string) => async () =>
  page.getByRole('region', { name: group, exact: true }).locator('.sq-teja').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label')!.split(',')[0]));
const tab = (page: Page, name: string) => page.getByRole('group', { name: 'Vistas de la Biblioteca' }).getByRole('button', { name: new RegExp(`^${name}`) });
const inside = (page: Page) => page.locator('.sq-consulta-lado');

test('las piezas creadas se ven en grande, por orden de salida, se filtran y al cerrar una se vuelve al mismo punto', options, async (t) => {
  const { page, url } = await open(t);
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}/?vista=biblioteca&perfil=squai`);

  await step('lo que está por salir, lo más próximo primero', ['Sale el miércoles', 'Sale el jueves'], titles(page, 'Por salir'));
  await step('lo publicado, lo último primero, también lo que es solo texto', ['Salió el sábado', 'Solo palabras'], async () => (await titles(page, 'Publicadas')()).slice(0, 2));
  await step('cada una dice qué es y cómo va', 'Sale el miércoles, Story, En revisión, mié 24 mar, 10:00', async () => page.locator('.sq-teja').first().getAttribute('aria-label'));
  await step('una idea sin versión no sale, ni lo de otro perfil', [0, 0], async () => [await page.getByRole('button', { name: /^Una idea/ }).count(), await page.getByRole('button', { name: /^De Ana/ }).count()]);
  await step('ninguna se recorta', [], () =>
    page.locator('.sq-teja:has(img)').evaluateAll((tiles) =>
      tiles.flatMap((tile) => {
        const image = tile.querySelector('img')!;
        const { width, height } = tile.getBoundingClientRect();
        return image.complete && image.naturalWidth && Math.abs(width / height - image.naturalWidth / image.naturalHeight) > 0.02 ? [tile.getAttribute('aria-label')] : [];
      }),
    ));
  await capture(page, 'biblioteca-galeria-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await capture(page, 'biblioteca-galeria-oscuro');
  await page.emulateMedia({ colorScheme: 'light' });

  await page.getByRole('button', { name: 'Filtrar' }).click();
  const filters = page.getByRole('dialog', { name: 'Filtros' });
  await filters.getByRole('button', { name: 'Carrusel' }).click();
  await capture(page, 'biblioteca-filtros');
  await step('filtrar por tipo', 1, () => page.locator('.sq-teja').count());
  await step('el botón dice cuántos filtros hay', true, () => page.getByRole('button', { name: 'Filtrar: 1 activo' }).isVisible());
  await filters.getByRole('button', { name: 'Borrar filtros' }).click();
  await page.keyboard.press('Escape');
  // De a diez, con un enlace al final.
  const tiles = page.locator('.sq-teja');
  const more = page.getByRole('button', { name: 'Ver más', exact: true });
  await step('de entrada se ven diez', 10, () => tiles.count());
  await capture(page, 'biblioteca-ver-mas');
  await more.press('Enter');
  await step('«Ver más» suma diez y el foco sigue en la primera nueva', [20, true], async () => [await tiles.count(), await tiles.nth(10).evaluate((node) => node === document.activeElement)]);
  await more.click();
  await more.click();
  await more.click();
  await step('al final están todas y el enlace se va', [44, 0], async () => [await tiles.count(), await more.count()]);
  const last = page.getByRole('button', { name: /^Anterior 28,/ });
  await last.scrollIntoViewIfNeeded();
  const top = await inside(page).evaluate((node) => node.scrollTop);
  await last.click();
  await step('la pieza se abre en el centro', true, () => page.getByRole('dialog', { name: 'Anterior 28' }).isVisible());
  await closePiece(page);
  await step('siguen todas las que se habían pedido', 44, () => tiles.count());
  await step('al cerrarla se vuelve al mismo punto, con el foco en ella', [true, true], async () => [
    Math.abs((await inside(page).evaluate((node) => node.scrollTop)) - top) < 4,
    await last.evaluate((node) => node === document.activeElement),
  ]);

  await page.getByRole('searchbox', { name: 'Buscar en la Biblioteca' }).fill('palabras');
  await step('el buscador también encuentra piezas', ['Solo palabras'], titles(page, 'Publicadas'));
  await page.getByRole('button', { name: 'Borrar búsqueda' }).click();

  // Los filtros se conservan al volver de una pieza y no al entrar otra vez desde el menú.
  await page.getByRole('button', { name: 'Filtrar' }).click();
  await filters.getByRole('button', { name: 'Carrusel' }).click();
  await page.getByRole('button', { name: 'Filtrar: 1 activo' }).click();
  await step('el mismo botón cierra los filtros', false, () => filters.isVisible());
  await page.locator('.sq-teja').click();
  await closePiece(page);
  await step('al volver sigue filtrada', 1, () => page.locator('.sq-teja').count());
  await page.locator('.sq-teja').click();
  await page.getByRole('navigation', { name: 'Menú' }).getByRole('button', { name: 'Biblioteca' }).click();
  await step('desde el menú se empieza de nuevo', true, async () => (await page.locator('.sq-teja').count()) > 1);
});

test('General reúne las piezas de todos los perfiles y no cambia el activo', options, async (t) => {
  const { page, url } = await open(t);
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}/?vista=biblioteca&perfil=squai`);
  await page.getByRole('button', { name: 'Perfil: Squai' }).click();
  await page.getByRole('option', { name: 'General' }).click();
  await step('están las de Ana, y dice de quién son', true, () => page.getByRole('button', { name: /^De Ana, Post, Publicada, Ana,/ }).isVisible());
  await step('la marca y la memoria son de cada perfil', [0, 0], async () => [await tab(page, 'Marca').count(), await tab(page, 'Memoria').count()]);
  await page.getByRole('navigation', { name: 'Menú' }).getByRole('button', { name: /^Estudio/ }).click();
  await step('el perfil activo sigue siendo el mismo', true, () => page.getByRole('button', { name: 'Perfil: Squai' }).isVisible());
});

test('un aprendizaje pendiente se ve en Memoria con la pieza de donde sale y se decide en el chat', options, async (t) => {
  const { page, url } = await open(t);
  page.setDefaultTimeout(15_000);
  // El enlace a la pantalla que había.
  await page.goto(`${url}/?vista=aprendizajes&perfil=squai`);
  await step('abre en Memoria y dice cuántos esperan', ['true', true], async () => [await tab(page, 'Memoria').getAttribute('aria-pressed'), (await tab(page, 'Memoria').innerText()).includes('1')]);
  await page.getByRole('region', { name: 'Por aprobar' }).getByRole('button', { name: /^Cierra con una pregunta/ }).click();
  const detail = page.getByRole('article', { name: 'Cierra con una pregunta.' });
  await step('dice a qué llega, por qué y de dónde sale', [true, true, true], async () => [
    await detail.getByText('Todas las piezas de Squai').isVisible(),
    await detail.getByText('Lo pidió la corrección.').isVisible(),
    await detail.getByRole('button', { name: /^Sale el miércoles/ }).isVisible(),
  ]);
  await capture(page, 'biblioteca-pendiente');
  await detail.getByRole('button', { name: /^Sale el miércoles/ }).click();
  await closePiece(page);
  await step('al cerrar la pieza se vuelve al aprendizaje', true, () => detail.isVisible());
  await detail.getByRole('button', { name: 'Decidir en el chat' }).click();
  await step('el pedido queda escrito, sin enviarse', 'Decidamos este aprendizaje de Squai: «Cierra con una pregunta.». Alcance: todas las piezas de Squai.', () => page.getByRole('textbox', { name: 'Mensaje' }).inputValue());
});

test('la Biblioteca cabe en cualquier ancho, con el menú abierto o recogido y con Producción al lado', options, async (t) => {
  const { page, url } = await open(t);
  page.setDefaultTimeout(15_000);
  /** Lo que se sale por la derecha del centro, sin contar lo que se desliza a propósito. */
  const over = () =>
    page.evaluate(() => {
      const box = document.querySelector('.sq-biblioteca')!.getBoundingClientRect();
      return [...document.querySelectorAll('.sq-biblioteca :is(.sq-cabecera, .sq-biblioteca-barra, .sq-galeria, .sq-detalle-cabecera, .sq-detalle-acciones) > *')]
        .filter((node) => (node as HTMLElement).offsetParent && node.getBoundingClientRect().right > box.right + 1)
        .map((node) => node.className);
    });
  for (const [name, query] of [['galeria', ''], ['documento', '&seccion=marca']] as const) {
    for (const tasks of ['', '&trabajo=lista']) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${url}/?vista=biblioteca&perfil=squai${query}${tasks}`);
      if (query) {
        await page.locator('[data-entry="marca:skill/voz-y-tono"]').click();
        await page.getByRole('button', { name: 'Pedir un cambio en el chat' }).waitFor();
      } else await page.locator('.sq-teja').first().waitFor();
      for (const width of tasks ? [1440, 1240, 1100, 1024] : [1440, 1240, 1100, 1024, 900, 760, 640, 390]) {
        for (const folded of width >= 1024 ? [false, true] : [false]) {
          await page.setViewportSize({ width, height: 800 });
          const at = `${name}${tasks && ' con Producción'}, ${width} px${folded ? ', menú recogido' : ''}`;
          if (folded) await page.getByRole('button', { name: 'Recoger el menú' }).click();
          await step(`${at}: todo cabe`, [], over);
          await capture(page, `biblioteca-${at.replaceAll(/[ ,]+/g, '-')}`);
          if (folded) await page.getByRole('button', { name: 'Mostrar el menú' }).click();
        }
      }
      if (!query || tasks) continue;
      // En el teléfono el detalle ocupa el sitio de la lista y trae la flecha.
      await step('el detalle ocupa todo el ancho', 390, async () => Math.round((await page.getByRole('article', { name: 'Voz y tono' }).boundingBox())!.width));
      await page.getByRole('button', { name: 'Volver', exact: true }).click();
      await step('la flecha vuelve a la lista', true, () => page.locator('[data-entry="marca:skill/voz-y-tono"]').isVisible());
    }
  }
});
