import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { capture, openApp, options, step } from './web-support.ts';

/** La app en la Biblioteca, donde el perfil activo se ve y se cambia arriba, junto a lo General. En Estudio, cambiarlo abre otra conversación. */
async function open(...how: Parameters<typeof openApp>) {
  const app = await openApp(...how);
  await app.page.goto(`${app.url}/?vista=biblioteca`);
  await app.page.getByRole('button', { name: /^Perfil:/ }).waitFor();
  return app;
}

const trigger = (page: Page, label: 'Perfil') => page.getByRole('button', { name: new RegExp(`^${label}:`) });
const chosen = (page: Page, label: 'Perfil') => async () => trigger(page, label).getAttribute('aria-label');

/** Cómo se ve la app: los controles nuevos y las vistas de antes tienen que coincidir. */
const look = (page: Page) => async () =>
  page.evaluate(() => {
    // Con el foco del teclado un botón invierte sus colores, y al cerrar un menú el foco vuelve a él un momento después.
    (document.activeElement as HTMLElement).blur();
    const light = (element: Element) => {
      const [red, green, blue] = getComputedStyle(element).color.match(/[\d.]+/g)!.map(Number);
      return red + green + blue > 382;
    };
    const texts = [document.querySelector('main')!, document.querySelector('button[aria-label^="Perfil:"]')!].map(light);
    return texts.map((text) => (text ? 'oscuro' : 'claro')).join(' y ');
  });

test('el tema se elige entre sistema, claro y oscuro, y se conserva al volver a abrir', options, async (t) => {
  const { page, session, url } = await open(t);
  const requests: string[] = [];
  page.on('request', (request) => request.method() !== 'GET' && requests.push(request.url()));

  const theme = (on: Page) => async () => on.getByRole('group', { name: 'Tema' }).getByRole('button', { pressed: true }).getAttribute('aria-label');
  const settings = (on: Page) => on.getByRole('button', { name: 'Ajustes', exact: true }).click();
  const done = (on: Page) => on.getByRole('button', { name: 'Cerrar Ajustes' }).click();

  await settings(page);
  await step('abrir por primera vez', 'Sistema', theme(page));
  await step('el sistema está en claro', 'claro y claro', look(page));
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('el sistema pasa a oscuro', 'oscuro y oscuro', look(page));
  await capture(page, 'ajustes-escritorio-oscuro');

  await page.getByRole('button', { name: 'Claro', exact: true }).click();
  await step('elegir Claro con el sistema en oscuro', 'claro y claro', look(page));
  await capture(page, 'ajustes-escritorio-claro');

  await page.reload();
  await step('recargar conserva el aspecto', 'claro y claro', look(page));
  await step('recargar conserva la elección', 'Claro', theme(page));

  await page.getByRole('button', { name: 'Oscuro', exact: true }).click();
  await done(page);
  await page.emulateMedia({ colorScheme: 'light' });
  const reopened = await session.newPage();
  await reopened.goto(url);
  await step('abrir la app en otra pestaña', 'oscuro y oscuro', look(reopened));

  await settings(reopened);
  await reopened.getByRole('button', { name: 'Sistema', exact: true }).click();
  await step('volver a seguir al sistema', 'claro y claro', look(reopened));
  assert.deepEqual(requests, [], 'cambiar de aspecto no guarda nada en el servidor');
});

const list = (page: Page) => page.getByRole('listbox', { name: 'Perfil' });
const optionNames = (page: Page) => async () => list(page).getByRole('option').allTextContents();
const isOpen = (page: Page) => async () => list(page).isVisible();
const focused = (page: Page) => async () =>
  page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName);

test('el perfil se alterna y queda activo al volver a abrir', options, async (t) => {
  const { page, session, url, ctx } = await open(t, ['Ana Ruiz']);
  const before = ctx.store.listProfiles();
  await step('abrir por primera vez', 'Perfil: Squai', chosen(page, 'Perfil'));

  await trigger(page, 'Perfil').click();
  await step('la lista tiene los dos perfiles y lo General', ['Ana Ruiz', 'General', 'Squai'], async () => (await optionNames(page)()).sort());
  await step('la elegida se anuncia', 'Squai', async () => list(page).getByRole('option', { selected: true }).textContent());
  await step('con dos perfiles no hay búsqueda', 0, async () => page.getByRole('combobox', { name: 'Buscar perfil' }).count());
  await page.getByRole('option', { name: 'Ana Ruiz' }).click();
  await step('elegir a Ana', 'Perfil: Ana Ruiz', chosen(page, 'Perfil'));
  await step('la lista se cierra', false, isOpen(page));
  await step('el foco vuelve al botón', 'Perfil: Ana Ruiz', focused(page));

  await page.getByRole('navigation').getByRole('button', { name: 'Biblioteca' }).click();
  await step('la Biblioteca abre en el perfil activo', '?vista=biblioteca&perfil=ana-ruiz', async () => new URL(page.url()).search);

  const reopened = await session.newPage();
  await reopened.goto(url);
  await step('volver a abrir conserva a Ana', 'Perfil: Ana Ruiz', chosen(reopened, 'Perfil'));

  await trigger(page, 'Perfil').click();
  await list(page).getByRole('option', { name: 'Squai' }).click();
  await step('volver a Squai', 'Perfil: Squai', chosen(page, 'Perfil'));
  await step('la Biblioteca abierta pasa a Squai', '?vista=biblioteca&perfil=squai', async () => new URL(page.url()).search);
  assert.deepEqual(ctx.store.listProfiles(), before, 'alternar no cambia los perfiles');
  assert.deepEqual(ctx.store.listItems(), [], 'alternar no crea piezas');
});

test('referencia visual del selector en claro y oscuro, escritorio y móvil', options, async (t) => {
  const { page } = await open(t, ['Ana Ruiz']);
  for (const [device, size] of [['escritorio', { width: 1440, height: 900 }], ['movil', { width: 375, height: 760 }]] as const) {
    await page.setViewportSize(size);
    for (const [theme, scheme, both] of [['claro', 'light', 'claro y claro'], ['oscuro', 'dark', 'oscuro y oscuro']] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await step(`${device}: la app se ve en ${theme}`, both, look(page));
      await capture(page, `selector-${device}-${theme}-cerrado`);
      await trigger(page, 'Perfil').click();
      await step(`${device}, ${theme}: el menú muestra el perfil elegido`, 'Squai', async () =>
        page.getByRole('option', { selected: true }).textContent());
      await capture(page, `selector-${device}-${theme}-abierto`);
      await page.keyboard.press('Escape');
      await step(`${device}, ${theme}: Escape lo cierra`, false, async () => page.getByRole('listbox', { name: 'Perfil' }).isVisible());
    }
  }
});

test('un perfil guardado que ya no existe vuelve a Squai', options, async (t) => {
  const { page } = await open(t, ['Ana Ruiz']);
  await page.evaluate(() => localStorage.setItem('contenido.perfil', 'borrado'));
  await page.reload();
  await step('abrir con un perfil borrado', 'Perfil: Squai', chosen(page, 'Perfil'));
});

test('el perfil se elige solo con el teclado', options, async (t) => {
  const { page } = await open(t, ['Ana Ruiz', 'Berta Gil']);
  const highlighted = async () =>
    page.evaluate(() => {
      const id = document.activeElement?.getAttribute('aria-activedescendant');
      return id ? document.getElementById(id)?.textContent : null;
    });
  await step('los perfiles cargan', 'Perfil: Squai', chosen(page, 'Perfil'));
  await trigger(page, 'Perfil').focus();
  await page.keyboard.press('Enter');
  await step('Enter abre en la opción elegida', 'Squai', highlighted);
  const names = await optionNames(page)();
  await page.keyboard.press('Home');
  await step('Inicio va a la primera', names[0], highlighted);
  await page.keyboard.press('End');
  await step('Fin va a la última', names.at(-1), highlighted);
  await page.keyboard.press('ArrowDown');
  await step('la última no da la vuelta', names.at(-1), highlighted);
  await page.keyboard.press('ArrowUp');
  await step('flecha arriba', names.at(-2), highlighted);

  await page.keyboard.press('Escape');
  await step('Escape cierra', false, isOpen(page));
  await step('Escape no cambia el perfil', 'Perfil: Squai', chosen(page, 'Perfil'));
  await step('el foco vuelve al botón', 'Perfil: Squai', focused(page));

  await page.keyboard.press('ArrowDown');
  await step('flecha abajo también abre', 'Squai', highlighted);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  const target = 'Ana Ruiz';
  await step('flecha abajo pasa de lo General al primer perfil', target, highlighted);
  await page.keyboard.press('Enter');
  await step('Enter elige', `Perfil: ${target}`, chosen(page, 'Perfil'));
  await step('Enter cierra', false, isOpen(page));
  await step('el foco vuelve al botón al elegir', `Perfil: ${target}`, focused(page));

  await page.keyboard.press('Enter');
  await step('Enter vuelve a abrir', target, highlighted);
  await page.keyboard.press('Tab');
  await step('Tab sale y cierra', false, isOpen(page));
});

const CROWD = Array.from({ length: 30 }, (_, index) => `Persona ${String(index + 1).padStart(2, '0')}`);

test('una lista larga se busca y no se recorta en una pantalla estrecha', options, async (t) => {
  const { page } = await open(t, [...CROWD, 'Íñigo Núñez de la Cámara y Fernández'], {
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    isMobile: true,
  });
  await step('los perfiles cargan', 'Perfil: Squai', chosen(page, 'Perfil'));
  await trigger(page, 'Perfil').tap();
  await step('la lista abre completa', 33, async () => (await optionNames(page)()).length);
  await step('la búsqueda recibe el foco', 'Buscar perfil', focused(page));

  /** El menú está dentro de la pantalla y nada lo tapa: en cada esquina y en el centro, lo que se toca es suyo. */
  const visible = async () =>
    list(page).evaluate((element) => {
      const menu = element.closest('[popover]')!;
      const { left, top, right, bottom } = menu.getBoundingClientRect();
      const inside = left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
      const points = [[left + 20, top + 20], [right - 20, top + 20], [left + 20, bottom - 20], [right - 20, bottom - 20], [(left + right) / 2, (top + bottom) / 2]];
      return inside && points.every(([x, y]) => menu.contains(document.elementFromPoint(x, y)));
    });
  await step('el menú se ve entero', true, visible);
  await page.setViewportSize({ width: 568, height: 320 });
  await step('al girar el teléfono se ve entero', true, visible);
  await page.setViewportSize({ width: 320, height: 568 });
  await step('la página no se desborda a lo ancho', true, async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await page.getByRole('option', { name: 'Persona 30' }).scrollIntoViewIfNeeded();
  await step('se puede llegar a la última persona', true, async () => page.getByRole('option', { name: 'Persona 30' }).isVisible());

  const search = page.getByRole('combobox', { name: 'Buscar perfil' });
  await search.fill('nadie');
  await step('buscar sin resultados lo dice', true, async () => page.getByText('Sin resultados').isVisible());
  await page.getByRole('button', { name: 'Borrar búsqueda' }).tap();
  await step('borrar devuelve la lista', 33, async () => (await optionNames(page)()).length);
  await search.fill('nunez');
  await step('buscar sin tildes encuentra', ['Íñigo Núñez de la Cámara y Fernández'], optionNames(page));

  // Tocar fuera cancela.
  await page.touchscreen.tap(10, 560);
  await step('tocar fuera cierra', false, isOpen(page));
  await step('tocar fuera no cambia el perfil', 'Perfil: Squai', chosen(page, 'Perfil'));
  await step('el foco vuelve al botón al tocar fuera', 'Perfil: Squai', focused(page));

  await trigger(page, 'Perfil').tap();
  await step('la búsqueda empieza vacía', '', async () => search.inputValue());
  await search.fill('nunez');
  await search.press('Enter');
  await step('Enter elige el resultado', 'Perfil: Íñigo Núñez de la Cámara y Fernández', chosen(page, 'Perfil'));
  await step('un nombre largo no desborda la página', true, async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test('si los perfiles no cargan, se dice y se puede reintentar', options, async (t) => {
  const { page } = await open(t, ['Ana Ruiz']);
  let failing = true;
  await page.route('**/api/profiles', (route) => (failing ? route.fulfill({ status: 500, json: { error: 'x' } }) : route.continue()));
  await page.reload();
  await step('el botón lo dice', 'Perfil: sin cargar', chosen(page, 'Perfil'));
  await trigger(page, 'Perfil').click();
  await step('el menú explica el error', true, async () => page.getByRole('alert').getByText('No se pudieron cargar los perfiles.').isVisible());
  failing = false;
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route('**/api/profiles', async (route) => {
    await held;
    await route.fallback();
  });
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await step('mientras reintenta, el botón espera', true, async () => page.getByRole('alert').getByRole('button', { name: 'Cargando…' }).isDisabled());
  release();
  await step('reintentar trae la lista', 3, async () => (await optionNames(page)()).length);
  await step('el error desaparece', 0, async () => page.getByRole('alert').count());
});

test('una pieza nueva propone el perfil activo, y cambiar el tema no toca el borrador', options, async (t) => {
  const { page, ctx } = await open(t, ['Ana Ruiz']);
  ctx.store.saveChannel('ana-ruiz', 'instagram', { accountId: '9', username: 'ana', avatar: '', token: 't', expiresAt: Date.parse('2099-01-01') });
  await trigger(page, 'Perfil').click();
  await page.getByRole('option', { name: 'Ana Ruiz' }).click();
  await page.getByRole('navigation').getByRole('button', { name: 'Calendario' }).click();
  await page.getByRole('button', { name: 'Crear', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Nueva idea' }).click();
  await page.getByRole('dialog').getByRole('textbox').first().fill('Mi borrador');
  await step('el dueño propuesto es Ana, con su canal', 'true', async () => page.getByRole('dialog').getByRole('switch', { name: 'Ana Ruiz en Instagram' }).getAttribute('aria-checked'));
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('la app pasa a oscuro', 'oscuro y oscuro', look(page));
  await step('el borrador sigue igual', 'Mi borrador', async () => page.getByRole('dialog').getByRole('textbox').first().inputValue());
  assert.deepEqual(ctx.store.listItems(), []);
});
