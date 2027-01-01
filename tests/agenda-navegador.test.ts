import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { BrowserContextOptions, Page } from 'playwright-core';
import { appTheme, capture, openApp, options, step } from './web-support.ts';

/** Lunes 22 de marzo de 2027 a las 08:00 en Bogotá: la semana siguiente empieza en marzo y termina en abril. */
const NOW = new Date('2027-03-22T13:00:00Z');
/** Miércoles 31 de marzo a las 09:00 en Bogotá. */
const SCHEDULED = '2027-03-31T14:00:00.000Z';
const WEEK = '?vista=calendario&perfil=squai&dia=2027-03-29&modo=semana';

async function openAgenda(t: TestContext, context: BrowserContextOptions = {}) {
  const app = await openApp(t, [], { locale: 'es-CO', ...context }, async (page, ctx, clock) => {
    clock.set(NOW.toISOString());
    await page.clock.setFixedTime(NOW);
  });
  const started = await app.page.request.post(`${app.url}/api/profiles/squai/conversations`, {
    data: { key: crypto.randomUUID(), text: 'Prepara el cierre de marzo' },
  });
  await step('se abre el hilo de origen', 201, async () => started.status());
  const { id: thread } = (await started.json()) as { id: string };
  const { id } = app.ctx.store.createItem({ title: 'Cierre de marzo', profile_id: 'squai', conversation_id: thread });
  app.ctx.store.updateItem(id, { scheduled_at: SCHEDULED });
  app.ctx.store.setStatus(id, 'revision', null);
  await app.page.reload();
  const saved = await app.page.request.put(`${app.url}/api/profiles/squai/planning`, {
    data: { slots: [{ weekday: 5, time: '07:00' }] },
  });
  await step('se guarda el horario del perfil', true, async () => saved.ok());
  return { ...app, scheduled: () => app.ctx.store.getItem(id)!.scheduled_at };
}

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const search = (page: Page) => async () => new URL(page.url()).search;
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Reprogramar' });
const reschedule = (page: Page) => button(page, 'Reprogramar Cierre de marzo');
const slot = (page: Page) => button(page, 'Crear en el hueco del viernes 2 de abril a las 07:00');
const piece = (page: Page) => button(page, /^Cierre de marzo\. Por aprobar, mié 31 mar, 0?9:00\. /);
const visible = (locator: ReturnType<typeof button>) => async () => locator.isVisible();
const fits = (page: Page) => async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const focused = (page: Page) => async () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);

async function nextWeek(page: Page) {
  await page.getByRole('navigation').getByRole('button', { name: 'Calendario' }).click();
  await button(page, 'Semana').click();
  await button(page, 'Filtrar: Todos los perfiles').click();
  await page.getByRole('menuitemradio', { name: 'Squai' }).click();
  await button(page, 'Semana siguiente').click();
}

async function pickDate(page: Page, date: string) {
  const field = dialog(page).getByRole('textbox', { name: 'Nueva fecha' });
  await field.fill(date);
  await field.press('Enter');
}

test('semana que cruza de mes: huecos, ida al hilo y vuelta al mismo día', options, async (t) => {
  const { page } = await openAgenda(t);
  await nextWeek(page);
  await step('la URL guarda la semana consultada', WEEK, search(page));
  await step('la pieza sale en su día de marzo', true, visible(reschedule(page)));
  await step('el hueco libre sale en abril', true, visible(slot(page)));
  await step('y el filtro dice de quién es', true, visible(button(page, 'Filtrar: Squai')));
  await capture(page, 'agenda-claro');
  await page.emulateMedia({ colorScheme: 'dark' });
  await step('la agenda se ve en oscuro', 'oscuro', appTheme(page));
  await capture(page, 'agenda-oscuro');

  await piece(page).click();
  await button(page, 'Más acciones').click();
  await page.getByRole('menuitem', { name: 'Ver la conversación' }).click();
  await step('abre el hilo de origen', true, async () => page.getByRole('log').getByText('Prepara el cierre de marzo').isVisible());
  await button(page, /Calendario$/).last().click();
  await step('vuelve a la misma semana', WEEK, search(page));
  await step('con la pieza en su día', true, visible(reschedule(page)));

  await page.reload();
  await step('recargar conserva la semana', true, visible(slot(page)));
});

test('reprogramar con teclado: cancelar no cambia nada y confirmar mueve y persiste', options, async (t) => {
  const { page, scheduled } = await openAgenda(t);
  await nextWeek(page);

  await reschedule(page).focus();
  await page.keyboard.press('Enter');
  await pickDate(page, '01/04/2027');
  // Un guardado que no debía ocurrir tarda en llegar: se espera a que la red quede quieta.
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1000);
  await step('Intro en la fecha no confirma', [true, SCHEDULED], async () => [await dialog(page).isVisible(), scheduled()]);
  await step('se ve la fecha nueva antes de confirmar', true, async () => (await dialog(page).getByRole('status').textContent())!.startsWith('Quedará:'));
  await capture(page, 'agenda-reprogramar');
  await dialog(page).getByRole('button', { name: 'Cancelar', exact: true }).focus();
  await page.keyboard.press('Enter');
  await step('el diálogo se cierra', false, async () => dialog(page).isVisible());
  await step('cancelar conserva la fecha', SCHEDULED, async () => scheduled());

  await reschedule(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await step('Escape cierra', false, async () => dialog(page).isVisible());
  await step('el foco vuelve al botón', 'Reprogramar Cierre de marzo', focused(page));

  await page.keyboard.press('Enter');
  await pickDate(page, '01/04/2027');
  await dialog(page).locator('button[type="submit"]').focus();
  await page.keyboard.press('Enter');
  await step('se guarda el jueves 1 de abril a la misma hora', '2027-04-01T14:00:00.000Z', async () => scheduled());
  await step('el diálogo se cierra al guardar', false, async () => dialog(page).isVisible());

  await page.reload();
  await reschedule(page).click();
  await step('recargar muestra la fecha nueva', true, async () => /1 de abr/.test((await dialog(page).textContent())!));
});

test('en una ventana estrecha la agenda cabe y se puede reprogramar con el dedo', options, async (t) => {
  const { page } = await openAgenda(t, { viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true });
  await page.goto(`${new URL(page.url()).origin}/${WEEK}`);
  await step('la pieza está a la vista', true, visible(reschedule(page)));
  await step('la página no se desborda a lo ancho', true, fits(page));
  await capture(page, 'agenda-movil');
  await reschedule(page).tap();
  await step('el diálogo cabe en la pantalla', true, async () => {
    const box = await dialog(page).boundingBox();
    return !!box && box.x >= 0 && box.x + box.width <= 375 && box.y >= 0 && box.y + box.height <= 760;
  });
  await capture(page, 'agenda-movil-reprogramar');
});

test('el mes: lo que no cabe en un día se abre, el filtro de red, la cuenta por reconectar y crear en un día', options, async (t) => {
  const { page, ctx } = await openAgenda(t);
  ctx.store.saveChannel('squai', 'linkedin', { accountId: '1', username: 'squai', avatar: '', token: 't', expiresAt: Date.parse('2099-01-01') });
  for (const title of ['Primera', 'Segunda']) ctx.store.createItem({ title, scheduled_at: SCHEDULED }, [{ profile_id: 'squai', network: 'linkedin' }]);
  ctx.store.createItem({ title: 'Suelta' }, [{ profile_id: 'squai', network: 'linkedin' }]);
  const [{ id: held }] = ctx.store.listItems().filter(({ title }) => title === 'Primera');
  ctx.store.setStatus(held, 'aprobada', null);
  ctx.store.updatePublication(held, 'squai', 'linkedin', { status: 'esperando-reconexion' });
  await page.goto(`${new URL(page.url()).origin}/?vista=calendario`);

  const rest = button(page, '1 más el miércoles 31 de marzo');
  await rest.click();
  const day = page.getByRole('dialog', { name: 'miércoles 31 de marzo' });
  await step('el día entero tiene las tres, y cada una se puede mover', [3, 3], async () => [await day.locator('.sq-fila').count(), await day.getByRole('button', { name: /^Reprogramar / }).count()]);
  await capture(page, 'agenda-mes-dia');
  await page.keyboard.press('Escape');
  await step('Escape lo cierra y el foco vuelve', [false, '1 más el miércoles 31 de marzo'], async () => [await day.isVisible(), await focused(page)()]);
  await step('lo que no tiene fecha va aparte', true, visible(page.getByRole('region', { name: 'Sin fecha' }).getByRole('button', { name: /^Suelta\. Idea, sin fecha\. Post en LinkedIn de Squai$/ })));
  await capture(page, 'agenda-mes-claro');

  await button(page, 'Filtrar: Todos los perfiles').click();
  await page.getByRole('menuitemradio', { name: 'LinkedIn' }).click();
  await step('solo quedan las de LinkedIn', [0, 0], async () => [await piece(page).count(), await rest.count()]);
  await step('y lo dice el filtro', true, visible(button(page, 'Filtrar: LinkedIn')));

  await button(page, 'Crear el jueves 1 de abril').click();
  await step('la idea nueva lleva ese día', '01/04/2027', () => page.getByRole('dialog', { name: 'Nueva idea' }).getByRole('textbox', { name: 'Se publica el' }).inputValue());
  await page.goBack();

  // Un mes vacío lo dice en una línea que no tapa los días: debajo se sigue creando.
  for (let month = 0; month < 2; month += 1) await button(page, 'Mes siguiente').click();
  await step('un mes sin piezas lo dice', true, () => page.getByText('No hay piezas en mayo', { exact: true }).isVisible());
  await button(page, 'Crear el jueves 13 de mayo').click();
  await step('y se crea en un día de en medio', '13/05/2027', () => page.getByRole('dialog', { name: 'Nueva idea' }).getByRole('textbox', { name: 'Se publica el' }).inputValue());
  await page.goBack();

  await step('la cuenta por reconectar se avisa una vez', true, async () => /1 publicación espera a que reconectes LinkedIn de Squai/.test((await page.getByRole('status').allInnerTexts()).join()));
  await button(page, 'Reconectar').click();
  await step('y abre sus cuentas en Ajustes, sin salir del Calendario', [true, true], async () => [(await search(page)()).includes('ajustes=perfiles&ajustes-perfil=squai'), await page.getByRole('dialog', { name: 'Ajustes' }).isVisible()]);
});

test('en el teléfono el mes elige un día y sus piezas salen debajo', options, async (t) => {
  const { page } = await openAgenda(t, { viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true });
  await page.goto(`${new URL(page.url()).origin}/?vista=calendario`);
  await button(page, 'miércoles 31 de marzo, 1 pieza').tap();
  await step('se ve la pieza de ese día', true, visible(button(page, /^Cierre de marzo/)));
  await step('el día queda en la URL', true, async () => (await search(page)()).includes('dia=2027-03-31'));
  await step('la página no se desborda a lo ancho', true, fits(page));
  await capture(page, 'agenda-mes-movil');
  await button(page, 'Mes siguiente').tap();
  await step('un día sin piezas lo dice, y deja crear en él', [true, true], async () => [await page.getByText('Sin piezas', { exact: true }).isVisible(), await button(page, 'Crear el jueves 1 de abril').isVisible()]);
  await capture(page, 'agenda-vacia-movil');
});

/** Lo que se lee sobre una imagen: dónde está y de qué color es. */
type Spot = { name: string; x: number; y: number; width: number; height: number; color: string };

/** El peor contraste de cada texto o ícono con lo que tiene detrás, medido en los píxeles de la captura. */
const contrasts = (reader: Page, shot: Buffer, spots: Spot[]) =>
  reader.evaluate(
    async ({ source, spots }) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height + 1 });
      const paint = canvas.getContext('2d', { willReadFrequently: true })!;
      paint.drawImage(image, 0, 0);
      const light = (pixels: Uint8ClampedArray, at: number) => {
        const [red, green, blue] = [0, 1, 2].map((channel) => {
          const value = pixels[at + channel] / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      };
      return spots.map(({ name, x, y, width, height, color }) => {
        paint.fillStyle = color;
        paint.fillRect(0, image.height, 1, 1);
        const ink = light(paint.getImageData(0, image.height, 1, 1).data, 0);
        const { data } = paint.getImageData(Math.floor(x), Math.floor(y), Math.ceil(width), Math.ceil(height));
        let worst = 21;
        for (let at = 0; at < data.length; at += 4) {
          const behind = light(data, at);
          worst = Math.min(worst, (Math.max(ink, behind) + 0.05) / (Math.min(ink, behind) + 0.05));
        }
        return { name, worst };
      });
    },
    { source: `data:image/png;base64,${shot.toString('base64')}`, spots },
  );

test('la hora y el estado van dentro de la miniatura y se leen sobre una imagen clara o una oscura, en los dos temas', options, async (t) => {
  const { page, ctx, session } = await openAgenda(t);
  await page.route('**/media/*.svg*', (route) => {
    const fill = route.request().url().includes('clara') ? '#fff' : '#000';
    return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><rect width="100%" height="100%" fill="${fill}"/></svg>` });
  });
  for (const [index, status] of (['idea', 'revision', 'aprobada', 'publicada', 'error'] as const).entries()) {
    for (const picture of ['clara', 'oscura']) {
      const { id } = ctx.store.createItem({ title: `${status} ${picture}`, scheduled_at: `2027-03-${22 + index}T15:00:00.000Z` });
      ctx.store.updateItem(id, { assets: [`${picture}-${id}.svg`], iteration: 1 });
      ctx.store.setStatus(id, status, null);
    }
  }
  const origin = new URL(page.url()).origin;
  const reader = await session.newPage();
  const wrong: string[] = [];
  for (const [view, query] of [['mes', ''], ['semana', '&modo=semana&dia=2027-03-22']]) {
    for (const [theme, scheme] of [['claro', 'light'], ['oscuro', 'dark']] as const) {
      await page.setViewportSize({ width: 1440, height: view === 'mes' ? 900 : 1100 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`${origin}/?vista=calendario${query}`);
      await step(`${view}, ${theme}: llegan las diez imágenes`, 10, () => page.locator('.sq-pieza-imagen img').evaluateAll((images) => images.filter((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth).length));
      await step(`${view}: la app se ve en ${theme}`, theme, appTheme(page));
      await capture(page, `miniaturas-${view}-${theme}`);
      const spots: Spot[] = await page.locator('.sq-pieza-hora > :is(time, .sq-estado)').evaluateAll((nodes) =>
        nodes
          .filter((node) => node.closest('.sq-pieza-imagen')!.querySelector('img'))
          .map((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return { name: `${node.tagName === 'TIME' ? 'hora' : 'estado'} de ${node.closest('button')!.getAttribute('aria-label')!.split('.')[0]}`, x, y, width, height, color: getComputedStyle(node).color };
          }),
      );
      if (spots.length !== 20) wrong.push(`${view}, ${theme}: se ven ${spots.length} de 20 horas y estados`);
      const hidden = await page.addStyleTag({ content: '.sq-pieza-hora > * { visibility: hidden }' });
      const shot = await page.screenshot();
      await hidden.evaluate((node) => (node as Element).remove());
      for (const { name, worst } of await contrasts(reader, shot, spots)) if (worst < (name.startsWith('hora') ? 4.5 : 3)) wrong.push(`${view}, ${theme}, ${name}: ${worst.toFixed(1)}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('nada se sale de su sitio en los anchos intermedios, con el menú abierto o recogido y con Producción al lado', options, async (t) => {
  const { page, ctx } = await openAgenda(t);
  for (const [title, at] of [
    ['¿Aprender a usar la inteligencia artificial en 2027?', SCHEDULED],
    ['Mandar un correo que prohíbe la inteligencia artificial', SCHEDULED],
    ['Le preguntaste a la inteligencia artificial cuánto cuesta', '2027-03-30T17:00:00.000Z'],
    ['Tres tareas para empezar con la inteligencia artificial', null],
  ] as const) ctx.store.createItem({ title, scheduled_at: at });
  const origin = new URL(page.url()).origin;
  const wrong: string[] = [];
  for (const folded of ['no', 'si']) {
    for (const [view, query] of [['mes', ''], ['semana', '&modo=semana&dia=2027-03-31']]) {
      for (const beside of ['', '&trabajo=lista']) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`${origin}/?vista=calendario&perfil=squai${query}${beside}`);
        await button(page, 'Crear').waitFor();
        const fold = button(page, folded === 'si' ? 'Recoger el menú' : 'Mostrar el menú');
        if (await fold.isVisible()) await fold.click();
        for (const width of [1440, 1280, 1180, 1024, 900, 768, 640]) {
          await page.setViewportSize({ width, height: 820 });
          // El cambio de ancho llega por partes: los paneles, el Calendario que se mide y su forma. Se mira cuando ya no cambia nada.
          await page.waitForFunction((size) => {
            const box = document.querySelector('.sq-agenda')!;
            const seen = `${document.querySelector('.sq-app')!.className} ${box.className} ${box.clientWidth}`;
            const state = window as unknown as { seen?: string; still?: number };
            state.still = seen === state.seen ? (state.still ?? 0) + 1 : 0;
            state.seen = seen;
            return state.still > 5 && seen.includes(`sq-app-${size}`) && box.classList.contains('sq-agenda-compacta') === box.clientWidth < 720 && document.querySelectorAll('.sq-agenda-controles').length === (box.clientWidth < 980 ? 1 : 0);
          }, width > 1023 ? 'amplia' : 'mediana');
          const at = `${view}, ${width}, menú ${folded === 'si' ? 'recogido' : 'abierto'}${beside && ', con Producción'}`;
          const out = await page.evaluate(() => {
            const seen: string[] = [];
            const name = (node: Element) => `${node.className} «${(node.getAttribute('aria-label') ?? node.textContent ?? '').slice(0, 40)}»`;
            const past = (node: Element, box: Element) => {
              const [a, b] = [node.getBoundingClientRect(), box.getBoundingClientRect()];
              return a.width > 0 && (a.right > b.right + 1 || a.left < b.left - 1 || a.bottom > b.bottom + 1);
            };
            for (const line of document.querySelectorAll('.sq-agenda-linea')) for (const node of line.children) if (past(node, line)) seen.push(name(node));
            for (const box of document.querySelectorAll('.sq-dia, .sq-columna')) for (const node of box.querySelectorAll('.sq-pieza, .sq-pieza time, .sq-hueco, .sq-cuadro')) if (past(node, box)) seen.push(name(node));
            for (const node of document.querySelectorAll('.sq-pieza-hora > :is(time, .sq-estado)')) if (past(node, node.closest('.sq-pieza-imagen')!)) seen.push(`fuera de su miniatura: ${name(node)}`);
            for (const image of document.querySelectorAll('.sq-dia-piezas .sq-cuadro')) {
              const { width, height } = image.getBoundingClientRect();
              if (height < 40 || Math.abs(width / height - 0.8) > 0.02) seen.push(`miniatura de ${Math.round(width)}×${Math.round(height)}`);
            }
            for (const group of document.querySelectorAll('.sq-dia-piezas')) {
              const [first, second] = [...group.children].map((node) => node.getBoundingClientRect());
              if (second && first.right > second.left + 1) seen.push(`se montan: ${name(group)}`);
            }
            const body = document.querySelector('.sq-agenda-cuerpo')!;
            if (body.scrollWidth > body.clientWidth) seen.push('la parrilla');
            const title = document.querySelector('.sq-agenda-linea > h1')!;
            if (title.scrollWidth > title.clientWidth) seen.push(`el título «${title.textContent}»`);
            return [...new Set(seen)];
          });
          if (out.length) wrong.push(`${at}: ${out.slice(0, 4).join('; ')}`);
          await capture(page, `ancho-${view}-${width}-${folded === 'si' ? 'recogido' : 'abierto'}${beside && '-produccion'}`);
        }
      }
    }
  }
  assert.deepEqual(wrong, []);
});
