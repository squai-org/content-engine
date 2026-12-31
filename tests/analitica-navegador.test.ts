/**
 * La ventana de Analítica: se abre al lado de la tuerca, junta las cuentas de todos los perfiles sin mezclar las redes, filtra
 * por perfil y abre cada pieza. Se ejecuta sola: `node --test tests/analitica-navegador.test.ts`. Con `CE_CAPTURAS=<carpeta>`
 * deja capturas.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { AccountPost, AccountResults, MetricCounts } from '../src/server/domain.ts';
import { capture, openApp, options, step } from './web-support.ts';

const NOW = new Date('2026-12-31T15:00:00Z');
const NONE: MetricCounts = { likes: null, comments: null, reach: null, saved: null, shares: null, views: null };
const post = (id: string, title: string, metrics: Partial<MetricCounts>, item: string | null = null): AccountPost =>
  ({ id, item, format: null, title, cover: null, thumbnail: '', permalink: `https://red.test/${id}`, metrics: { ...NONE, ...metrics } });
const account = (posts: AccountPost[], more: Partial<AccountResults> = {}): AccountResults => ({ readAt: NOW.getTime(), followers: null, posts, stale: null, warning: '', unanswered: false, ...more });

/** Tres cuentas: Squai en las dos redes y Ana en Instagram. `answers` se cambia desde la prueba. */
async function analytics(t: Parameters<typeof openApp>[0], context: Parameters<typeof openApp>[2] = {}) {
  const answers: Record<string, AccountResults | { status: number } | Promise<AccountResults>> = {};
  const asked: string[] = [];
  const opened = await openApp(t, ['Ana'], { locale: 'es-CO', ...context }, async (page, ctx, clock) => {
    clock.set(NOW);
    const saved = { username: 'cuenta', avatar: '', token: 'tok', expiresAt: null };
    ctx.store.saveChannel('squai', 'instagram', { ...saved, accountId: '1' });
    ctx.store.saveChannel('ana', 'instagram', { ...saved, accountId: '2' });
    ctx.store.saveChannel('squai', 'linkedin', { ...saved, accountId: '3' });
    const { id } = ctx.store.createItem({ title: 'Cuatro preguntas', format: 'carrusel' });
    answers['squai/instagram'] = account([
      post('a', 'Desde el teléfono', { likes: 1000, comments: 4, reach: 90, saved: 7, shares: 2, views: 1500 }),
      post('b', 'Cuatro preguntas', { likes: 20, comments: 0, reach: 640, saved: 3, shares: 1, views: 900 }, id),
    ], { followers: 1284 });
    answers['ana/instagram'] = account([post('c', 'Lo de Ana', { likes: 5, comments: 1, reach: 300, views: 100 })], { followers: 61 });
    answers['squai/linkedin'] = account([post('d', 'El plan 2027', { likes: 41, comments: 12, reach: 1420, shares: 7, views: 2208 })]);
    await page.route('**/api/insights?*', async (route) => {
      const query = new URL(route.request().url()).searchParams;
      const key = `${query.get('profile')}/${query.get('network')}`;
      asked.push(`${key}${query.get('refresh') ? ' de nuevo' : ''}`);
      const answer = await answers[key];
      return 'status' in answer ? route.fulfill({ status: answer.status, json: { error: 'No.' } }) : route.fulfill({ json: answer });
    });
  });
  opened.page.setDefaultTimeout(10_000);
  const modal = opened.page.getByRole('dialog', { name: 'Analítica' });
  const network = (name: string) => modal.getByRole('region', { name, exact: true });
  /** Las cifras de una red como se leen: «1.025 Me gusta». */
  const figures = (name: string) => network(name).locator('.sq-analitica-cifras > div').evaluateAll((cells) => cells.map((cell) => [...cell.children].map(({ textContent }) => textContent).join(' ')));
  const titles = (name: string) => network(name).getByRole('group', { name: /^Publicaciones/ }).locator('.sq-analitica-titulo').allTextContents();
  return { ...opened, answers, asked, modal, network, figures, titles };
}
const fits = (page: Page) => page.evaluate(() => [...document.querySelectorAll('dialog[open], .sq-analitica-detalle')].every((node) => node.scrollWidth <= node.clientWidth));
/** Las casillas de la tabla cuyo texto se sale de su columna. */
const clashes = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.sq-analitica-cifras > div, .sq-analitica-cuenta > span')]
  .filter((cell) => cell.clientWidth > 0 && cell.scrollWidth > cell.clientWidth + 1).map(({ textContent }) => textContent));

test('junta las cuentas por red, filtra por perfil y vuelve después de mirar una pieza', options, async (t) => {
  const { page, modal, network, figures, titles } = await analytics(t);
  const trigger = page.getByRole('navigation', { name: 'Menú' }).getByRole('button', { name: 'Analítica' });
  await trigger.click();

  await step('Instagram suma sus dos cuentas y dice qué cifra no cubre todo', ['Total', '2.500 Visualizaciones', '1.025 Me gusta', '5 Comentarios', '10 Guardados En 2 de 3', '3 Compartidos En 2 de 3'], () => figures('Instagram'));
  await step('LinkedIn va aparte, con sus nombres y sin lo que no da', ['Squai', '2.208 Impresiones', '41 Reacciones', '12 Comentarios', '7 Compartidos'], () => figures('LinkedIn'));
  await step('de todos los perfiles, solo la tabla', [], () => titles('Instagram'));
  await step('una cuenta sin la cifra no muestra un cero', true, async () => /Sin dato guardados/.test((await network('Instagram').getByRole('button', { name: /^Ana/ }).textContent()) ?? ''));
  await capture(page, 'analitica-todos');
  // Cada ancho en que cambia la composición, y los de en medio.
  for (const width of [1440, 1280, 1040, 940, 920, 900, 860, 780, 736, 720, 640, 560]) {
    await page.setViewportSize({ width, height: 800 });
    await step(`a ${width} cabe y ninguna cifra pisa a otra`, [true, []], async () => [await fits(page), await clashes(page)]);
    if (width === 780) await capture(page, 'analitica-mediana');
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  await modal.getByRole('navigation', { name: 'Perfiles' }).getByRole('button', { name: 'Ana', exact: true }).click();
  await step('de un perfil, solo lo suyo', [['Lo de Ana'], 0], async () => [await titles('Instagram'), await network('LinkedIn').count()]);
  await network('Instagram').getByText('61 seguidores · 1 publicación').waitFor();
  await capture(page, 'analitica-un-perfil');

  await modal.getByRole('navigation', { name: 'Perfiles' }).getByRole('button', { name: 'Todos los perfiles' }).click();
  await network('Instagram').getByRole('button', { name: /^Squai/ }).click();
  await step('una cuenta también filtra', 'Squai', () => modal.getByRole('navigation', { name: 'Perfiles' }).locator('[aria-current]').textContent());
  assert.equal(await network('Instagram').getByRole('link', { name: /Desde el teléfono/ }).getAttribute('href'), 'https://red.test/a', 'lo que no salió de la app se ve en su red');
  await step('lo publicado, de mayor a menor alcance', ['Cuatro preguntas', 'Desde el teléfono'], () => titles('Instagram'));
  await network('Instagram').getByRole('button', { name: /Cuatro preguntas/ }).click();
  await page.getByRole('button', { name: 'Cerrar la pieza' }).waitFor();
  await step('la pieza se ve sin la ventana encima', 0, () => modal.count());
  await page.goBack();
  await step('volver atrás devuelve la ventana', true, () => modal.isVisible());
  await page.goForward();
  await step('y adelante, la pieza', [1, 0], async () => [await page.getByRole('button', { name: 'Cerrar la pieza' }).count(), await modal.count()]);
  await page.getByRole('button', { name: 'Cerrar la pieza' }).click();
  await step('al cerrarla se vuelve a Analítica con su filtro', 'Squai', () => modal.getByRole('navigation', { name: 'Perfiles' }).locator('[aria-current]').textContent());

  await page.keyboard.press('Escape');
  await step('Escape la cierra', 0, () => modal.count());
});

test('cada red espera con su esqueleto y una que falla no detiene a la otra', options, async (t) => {
  const { page, url, answers, asked, modal, network, figures } = await analytics(t, { colorScheme: 'dark' });
  let arrive!: (value: AccountResults) => void;
  answers['squai/linkedin'] = new Promise((done) => (arrive = done));
  await page.goto(`${url}/?vista=analitica`);
  await step('un enlace guardado la abre', true, () => modal.isVisible());
  await step('LinkedIn espera mientras Instagram ya está', [true, 0], async () => [await modal.getByRole('status', { name: 'Cargando LinkedIn' }).isVisible(), await modal.getByRole('status', { name: 'Cargando Instagram' }).count()]);
  await capture(page, 'analitica-cargando');
  arrive(account([post('d', 'El plan 2027', { views: 10 })], { stale: 'red', readAt: Date.parse('2026-12-30T23:40:00Z') }));
  await step('las cifras de antes llevan su fecha', 'LinkedIn no entregó las cifras. Cifras del mié 30 dic, 18:40.', () => network('LinkedIn').locator('.sq-mensaje-texto').innerText());
  await capture(page, 'analitica-red-caida');

  asked.length = 0;
  answers['squai/linkedin'] = account([post('d', 'El plan 2027', { views: 12 })]);
  await network('LinkedIn').getByRole('button', { name: 'Reintentar' }).click();
  await step('reintentar lee solo esa cuenta', [['squai/linkedin de nuevo'], '12 Impresiones'], async () => [asked, (await figures('LinkedIn'))[1]]);

  answers['squai/linkedin'] = account([post('e', 'Recién salida', {})]);
  answers['ana/instagram'] = { status: 500 };
  answers['squai/instagram'] = { status: 409 };
  await page.goto(`${url}/?vista=analitica`);
  await step('sin ninguna lectura no se inventan cifras', [0, ['Instagram no entregó las cifras. Ana: sin una lectura anterior.', 'La cuenta de Squai está desconectada.']], async () => [
    (await figures('Instagram')).length, await network('Instagram').locator('.sq-mensaje-texto').allTextContents(),
  ]);
  await step('lo que la red aún no midió no llena la ventana de vacíos', [true, 0], async () => [await network('LinkedIn').getByText('Aún sin cifras').isVisible(), (await figures('LinkedIn')).length]);
  await network('Instagram').getByRole('button', { name: 'Reconectar' }).click();
  await page.getByRole('dialog', { name: 'Ajustes' }).getByRole('heading', { name: 'Squai' }).waitFor();
  await step('y lleva a sus cuentas', 0, () => modal.count());
});

test('en el teléfono se abre desde el menú, el perfil es un selector y todo cabe', options, async (t) => {
  const { page, answers, modal, network, titles } = await analytics(t, { viewport: { width: 390, height: 844 }, hasTouch: true });
  answers['squai/linkedin'] = account([]);
  await page.getByRole('button', { name: 'Mostrar el menú' }).click();
  await page.getByRole('dialog', { name: 'Perfiles y chats' }).getByRole('button', { name: 'Analítica' }).click();
  await step('ocupa la pantalla y no se desborda', [390, true], async () => [(await modal.boundingBox())?.width ?? 0, await fits(page)]);
  await network('LinkedIn').getByText('Nada publicado', { exact: true }).waitFor();
  await capture(page, 'analitica-telefono');
  await modal.getByRole('button', { name: /^Perfil:/ }).click();
  await page.getByRole('option', { name: 'Ana', exact: true }).click();
  await step('filtra', ['Lo de Ana'], () => titles('Instagram'));
});

test('sin cuentas dice cómo empezar', options, async (t) => {
  const { page } = await openApp(t);
  page.setDefaultTimeout(10_000);
  await page.getByRole('navigation', { name: 'Menú' }).getByRole('button', { name: 'Analítica' }).click();
  const modal = page.getByRole('dialog', { name: 'Analítica' });
  await modal.getByRole('heading', { name: 'No hay cuentas conectadas' }).waitFor();
  await step('no hay nada que actualizar', true, () => modal.getByRole('button', { name: 'Actualizar' }).isDisabled());
  await modal.getByRole('button', { name: 'Conectar una cuenta' }).click();
  await page.getByRole('dialog', { name: 'Ajustes' }).getByRole('heading', { name: 'Perfiles' }).waitFor();
  await step('lleva a los perfiles', 0, () => modal.count());
});
