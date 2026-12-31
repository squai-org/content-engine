/** Cada vista muestra el esqueleto mientras llega lo que pidió, y su vacío o su contenido solo con la respuesta. */
import { test } from 'node:test';
import { openApp, options, step } from './web-support.ts';

/** Qué se pide, qué dice el esqueleto y qué se ve al llegar la respuesta en un workspace vacío. */
const VIEWS: [view: string, request: RegExp, loading: string, arrived: string][] = [
  ['revision', /\/api\/items$/, 'Cargando las piezas', 'Aún no hay piezas.'],
  ['calendario', /\/api\/items$/, 'Cargando las piezas', ''],
  ['biblioteca', /\/api\/items$/, 'Cargando las piezas', 'Todavía no hay piezas'],
  ['biblioteca&seccion=memoria', /\/api\/library\?/, 'Cargando la Biblioteca', 'Todavía no hay memoria'],
  ['perfiles', /\/api\/profiles$/, 'Cargando los perfiles', 'Empresa · sin cuentas'],
  ['automatizacion', /\/api\/hooks$/, 'Cargando la automatización', 'Al cambiar una pieza'],
  ['ajustes', /\/api\/setup\/apps$/, 'Cargando las credenciales', 'LinkedIn de páginas de empresa'],
  ['servidor', /\/api\/server$/, 'Cargando el estado del servidor', 'Espacio en disco'],
];

test('Las vistas muestran el esqueleto y no dicen que están vacías antes de tiempo', options, async (t) => {
  const { page, url } = await openApp(t);
  page.setDefaultTimeout(10_000);

  for (const [view, request, loading, arrived] of VIEWS) {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(request, async (route) => {
      await held;
      await route.continue();
    });
    // Las cuatro últimas abren su sección de Ajustes. Con `perfil`, la de Perfiles abriría uno: se mira la lista.
    await page.goto(`${url}/?vista=${view}${view === 'perfiles' ? '' : '&perfil=squai'}`);
    const skeleton = page.getByRole('status', { name: loading }).first();
    const content = page.getByText(arrived, { exact: true });
    // El calendario no tiene un texto de llegada: se mira solo que su esqueleto aparezca y se vaya.
    const waits = view !== 'calendario';
    await step(`${view}: espera con esqueleto`, [true, 0], async () => [await skeleton.isVisible(), waits ? await content.count() : 0]);
    release();
    if (waits) await content.first().waitFor();
    await step(`${view}: el esqueleto se va`, 0, () => page.getByRole('status', { name: loading }).count());
    await page.unroute(request);
  }

  // Si falla, se dice y se puede reintentar.
  const request = /\/api\/library\?/;
  await page.route(request, (route) => route.fulfill({ status: 500, json: { error: 'No responde.' } }));
  await page.goto(`${url}/?vista=biblioteca&perfil=squai&seccion=memoria`);
  const failure = page.locator('main').getByRole('alert').filter({ hasText: 'No responde.' });
  await step('el fallo queda a la vista, sin decir que no hay nada', [true, 0], async () => [await failure.isVisible(), await page.getByText('Todavía no hay memoria').count()]);
  await page.unroute(request);
  await failure.getByRole('button', { name: 'Reintentar' }).click();
  await page.getByText('Todavía no hay memoria').waitFor();

  // Antes de que responda el servidor ya está el marco de la app.
  const status = /\/api\/status$/;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(status, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${url}/?vista=calendario`);
  await step('el arranque muestra el marco', [true, true], async () => [
    await page.getByRole('status', { name: 'Cargando el menú' }).isVisible(),
    await page.getByRole('status', { name: 'Cargando la app' }).isVisible(),
  ]);
  release();
  await page.getByRole('button', { name: /^Perfil:/ }).waitFor();
});
