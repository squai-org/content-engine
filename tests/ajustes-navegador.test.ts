/**
 * Ajustes en una sola ventana: cómo se abre y se cierra, lo que tiene cada sección y que cabe en cualquier ancho. Se
 * ejecuta sola: `node --test tests/ajustes-navegador.test.ts`. Con `CE_CAPTURAS=<carpeta>` deja capturas de cada sección.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import * as credentials from '../src/server/credentials.ts';
import { capture, openApp, options, step } from './web-support.ts';

const DAY = 86_400_000;
const account = (username: string, expiresAt: number | null = null) => ({ accountId: username, username, avatar: '', token: 'tok', expiresAt });
const settings = (page: Page) => page.getByRole('dialog', { name: 'Ajustes', exact: true });
const search = (page: Page) => async () => new URL(page.url()).search;
const heading = (page: Page) => () => settings(page).getByRole('heading', { level: 3 }).textContent();

test('la tuerca del pie del menú abre Ajustes, y volver atrás la cierra', options, async (t) => {
  const { page } = await openApp(t);
  page.setDefaultTimeout(15_000);
  const menu = page.getByRole('navigation', { name: 'Menú' });
  const gear = menu.getByRole('button', { name: 'Ajustes', exact: true });
  await step('los dos íconos del pie van sin palabra', ['', ''], async () => [await gear.innerText(), await menu.getByRole('button', { name: 'Analítica', exact: true }).innerText()]);
  await gear.click();
  await step('abre en General, encima del Calendario', ['General', '?vista=calendario&ajustes=inicio'], async () => [await heading(page)(), await search(page)()]);
  await step('sus secciones', ['General', 'Perfiles', 'Automatización', 'Credenciales', 'Servidor'], () => settings(page).getByRole('navigation', { name: 'Secciones' }).getByRole('button').allInnerTexts());
  await step('ninguna lleva a otra pantalla', 0, () => settings(page).getByRole('button', { name: /^Abrir/ }).count());
  await settings(page).getByRole('button', { name: 'Servidor' }).click();
  await step('la sección queda en la URL', '?vista=calendario&ajustes=servidor', search(page));
  await page.reload();
  await step('recargar la conserva', 'Servidor', heading(page));
  await page.goBack();
  await step('volver atrás la cierra', [0, '?vista=calendario'], async () => [await settings(page).count(), await search(page)()]);

  await gear.click();
  await page.keyboard.press('Escape');
  await step('Escape también', [0, '?vista=calendario'], async () => [await settings(page).count(), await search(page)()]);
});

test('un ajuste se encuentra por su nombre', options, async (t) => {
  const { page, url } = await openApp(t, ['Ana Ruiz']);
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}/?vista=calendario&ajustes=general`);
  const box = settings(page).getByRole('searchbox', { name: 'Buscar un ajuste' });
  await box.fill('titulos');
  await settings(page).getByRole('button', { name: /^Títulos recientes/ }).click();
  await step('lo de un perfil abre el activo, con lo avanzado a la vista', ['Squai', true], async () => [await heading(page)(), await settings(page).getByRole('spinbutton', { name: 'Títulos recientes' }).isVisible()]);
  await box.fill('nada de esto existe');
  await step('si no está, lo dice', true, () => settings(page).getByText('Ningún ajuste con ese nombre.').isVisible());
});

test('un perfil tiene sus canales y si se planea, y volver de conectar abre el suyo', options, async (t) => {
  const { page, url, ctx } = await openApp(t, ['Ana Ruiz'], {}, async (_page, ctx, clock) => {
    // El navegador cuenta los días con la hora real.
    clock.set(new Date().toISOString());
    ctx.store.saveChannel('squai', 'instagram', { ...account('squai', Date.now() + 40.5 * DAY), avatar: 'https://cdn.test/vencida.jpg' });
    ctx.store.saveChannel('ana-ruiz', 'linkedin', account('Ana', Date.now() - DAY));
    ctx.store.saveChannel('ana-ruiz', 'instagram', account('ana'));
    ctx.store.setPlannerProfiles(['squai']);
  });
  page.setDefaultTimeout(15_000);
  const window = settings(page);
  await page.route('https://cdn.test/**', (route) => route.fulfill({ status: 403 }));
  await page.goto(`${url}/?vista=calendario&ajustes=perfiles`);
  await step('una foto que ya no carga deja las iniciales', ['S', 0], async () => {
    const row = window.getByRole('button', { name: /^Squai/ });
    return [await row.locator('.sq-avatar').textContent(), await row.locator('img.sq-avatar').count()];
  });
  await step('la lista dice qué redes tiene cada uno', [true, true], () => Promise.all(['Empresa · Instagram', 'Persona · Instagram y LinkedIn'].map((text) => window.getByText(text, { exact: true }).isVisible())));
  await step('y el menú, cuántas cuentas reconectar', '1 te espera', () => window.getByRole('navigation').getByText('1 te espera').textContent());
  await capture(page, 'ajustes-perfiles');
  await window.getByRole('button', { name: /^Squai/ }).click();
  await step('la cuenta y cuándo vence', true, () => window.getByText('@squai · vence en 40 días').isVisible());
  await step('el único que se planea no se puede apagar', [true, true], async () => [await window.getByRole('switch', { name: 'Planear cada semana' }).isChecked(), await window.getByRole('switch', { name: 'Planear cada semana' }).isDisabled()]);
  await capture(page, 'ajustes-un-perfil');

  await window.getByRole('button', { name: 'Volver a Perfiles' }).click();
  await window.getByRole('button', { name: /^Ana Ruiz/ }).click();
  await step('la vencida lo dice', true, () => window.getByText('Ana · venció').isVisible());
  await window.getByRole('switch', { name: 'Planear cada semana' }).click();
  await step('se planea también', ['squai', 'ana-ruiz'], async () => ctx.store.getPlannerProfiles());
  await step('y se dice', true, () => window.getByText('Guardado', { exact: true }).isVisible());

  const leave = page.getByRole('dialog', { name: '¿Desconectar Instagram de Ana Ruiz?' });
  await window.getByRole('button', { name: 'Desconectar Instagram' }).click();
  await leave.waitFor();
  await page.keyboard.press('Escape');
  await step('Escape cierra solo la pregunta', [0, 1], async () => [await leave.count(), await window.count()]);
  await window.getByRole('button', { name: 'Desconectar Instagram' }).click();
  await leave.getByRole('button', { name: 'Desconectar' }).click();
  await step('sin cuentas no se planea', [true, true], async () => [await window.getByText('Conecta una cuenta para planearlo.').isVisible(), await window.getByRole('switch', { name: 'Planear cada semana' }).isDisabled()]);

  await page.goto(`${url}/?conexion=error&motivo=${encodeURIComponent('LinkedIn no dio permiso.')}&profile=ana-ruiz`);
  await step('al volver sin conectar dice por qué, en su perfil', ['Ana Ruiz', 'LinkedIn no dio permiso.'], async () => [await heading(page)(), await window.getByRole('alert').textContent()]);
  await window.getByRole('button', { name: 'Cerrar Ajustes' }).click();
  await step('cerrarla deja Estudio', [0, '?vista=principal'], async () => [await window.count(), await search(page)()]);
});

test('las automatizaciones se cambian en su fila', options, async (t) => {
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx) => ctx.store.saveChannel('squai', 'instagram', account('squai')));
  page.setDefaultTimeout(15_000);
  const window = settings(page);
  const hook = (id: string) => ctx.store.listHooks().find((each) => each.id === id)!;
  await page.goto(`${url}/?vista=automatizacion`);
  await window.getByRole('switch', { name: 'Escribir el informe' }).click();
  await step('se apaga', false, async () => hook('informe-semanal').enabled);
  await window.getByRole('button', { name: /^Día de Parrilla semanal:/ }).click();
  await page.getByRole('option', { name: 'Jueves' }).click();
  await step('cambia el día', 4, async () => hook('parrilla-semanal').weekday);
  await step('y lo dice el botón', 'Día de Parrilla semanal: Jueves', () => window.getByRole('button', { name: /^Día de Parrilla semanal:/ }).getAttribute('aria-label'));
  await capture(page, 'ajustes-automatizacion');
  await page.route('**/api/hooks/*', (route) => route.fulfill({ status: 500, json: { error: 'No se pudo guardar.' } }));
  await window.getByRole('switch', { name: 'Producir propuesta' }).click();
  await step('lo que falla se lee en su fila y no cambia', ['No se pudo guardar.', true], async () => [await window.getByRole('alert').textContent(), await window.getByRole('switch', { name: 'Producir propuesta' }).isChecked()]);
});

test('el servidor muestra lo que mide la máquina y cómo estuvo el procesador', options, async (t) => {
  const { page, url } = await openApp(t);
  page.setDefaultTimeout(15_000);
  const GB = 1024 ** 3;
  const end = Date.parse('2026-12-31T18:15:00Z');
  const quarter = 15 * 60_000;
  // La app estuvo apagada seis horas: ahí no hay tramos.
  const history = Array.from({ length: 97 }, (_, index) => ({ at: end - (96 - index) * quarter, cpu: index === 60 ? 0.62 : 0.02 })).filter(({ at }) => at < end - 80 * quarter || at > end - 56 * quarter);
  await page.route('**/api/server', async (route) => {
    const response = await route.fetch();
    const machine = {
      cpu: { used: 0.004, cores: 6, load: 0.1 },
      memory: { used: 8 * GB, total: 32 * GB },
      disk: { total: 100 * GB, used: 25 * GB, media: 4 * GB, workspace: 30 * 1024 ** 2, database: 28 * 1024 ** 2 },
      egress: { month: '2026-12', bytes: 20.7 * GB },
      history,
    };
    await route.fulfill({ response, json: { ...((await response.json()) as object), ...machine } });
  });
  await page.goto(`${url}/?vista=calendario&ajustes=servidor`);
  const window = settings(page);
  await step('el uso y la capacidad', ['Procesador <1 %6 núcleos', 'Memoria 25 %8 de 32 GB', 'Disco 25 %25 de 100 GB'], () => window.locator('.sq-medida').allTextContents());
  await step('en qué se va el disco', ['Piezas y videos 4 GB', 'Documentos 30 MB', 'Base de datos 28 MB', 'Sistema y otros 20,9 GB'], () => window.getByRole('list', { name: 'En qué se usa el disco' }).getByRole('listitem').allInnerTexts());
  await step('el tráfico, sin tope', true, () => window.getByText('20,7 GB', { exact: true }).isVisible());
  await step('el momento de más uso, en la hora de la app', true, () => window.getByText('Máximo 62 % a las 04:15', { exact: true }).isVisible());
  await step('la curva se corta donde no hubo datos', 2, () => window.locator('.sq-curva g').count());
  await window.locator('.sq-curva').hover({ position: { x: 279, y: 20 } });
  await step('y dice cada momento', true, () => window.getByText('2 % a las 13:15', { exact: true }).isVisible());
  for (const [width, theme] of [[1440, 'light'], [1440, 'dark'], [900, 'light'], [390, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await capture(page, `ajustes-capacidad-${width}-${theme}`);
  }
  history.splice(0, history.length - 1);
  await page.reload();
  await step('recién instalada dice desde cuándo hay datos', true, () => window.getByText('Máximo 2 % a las 13:15. Hay datos desde las 13:15', { exact: true }).isVisible());
});

test('una credencial se guarda al salir del campo y el secreto no se vuelve a mostrar', options, async (t) => {
  const { page, url, ctx } = await openApp(t);
  page.setDefaultTimeout(15_000);
  const group = settings(page).getByRole('region', { name: 'LinkedIn de perfiles personales' });
  const saved = async () => credentials.read(ctx.store, 'linkedin');
  // Sin la app de LinkedIn, sus cuentas no se pueden conectar.
  await page.route('**/api/profiles/*/channels', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: ((await response.json()) as object[]).map((channel) => ({ ...channel, configured: credentials.complete(ctx.store, 'linkedin') })) });
  });
  await page.goto(`${url}/?vista=ajustes`);
  await group.getByRole('textbox', { name: 'Client ID' }).fill('abc');
  await group.getByRole('textbox', { name: 'Client ID' }).blur();
  await step('guarda el id', { clientId: 'abc' }, saved);
  await group.getByRole('button', { name: 'Agregar Client Secret' }).click();
  await page.keyboard.type('secreto');
  await page.keyboard.press('Enter');
  await step('guarda el secreto', { clientId: 'abc', clientSecret: 'secreto' }, saved);
  await step('y solo dice que está', [true, 0], async () => [await group.getByText('Guardado', { exact: true }).isVisible(), await group.locator('input[type=password]').count()]);
  await capture(page, 'ajustes-credenciales');
  const section = (name: string) => settings(page).getByRole('navigation').getByRole('button', { name });
  await section('Perfiles').click();
  await settings(page).getByRole('button', { name: /^Squai/ }).click();
  await step('la cuenta ya se puede conectar, sin volver a abrir Ajustes', true, () => settings(page).getByRole('button', { name: 'Conectar LinkedIn' }).isEnabled());
  await settings(page).getByRole('button', { name: 'Conectar LinkedIn' }).click();
  const connect = page.getByRole('dialog', { name: 'Conectar LinkedIn' });
  await connect.getByText('ID de la página').hover();
  await step('cómo llenar la página se lee sobre su etiqueta', 'Escribe su número, o déjalo vacío si solo administras una página', () => page.locator('.sq-ayuda:popover-open').textContent());
  await connect.getByRole('button', { name: 'Cancelar' }).click();
  await section('Credenciales').click();
  await group.getByRole('button', { name: 'Borrar Client Secret' }).click();
  await page.getByRole('dialog', { name: '¿Borrar Client Secret?' }).getByRole('button', { name: 'Borrar' }).click();
  await step('se borra', { clientId: 'abc' }, saved);
});

test('cada sección cabe en cualquier ancho, y en el teléfono se empieza por la lista', options, async (t) => {
  const { page, url } = await openApp(t, ['Un perfil con un nombre bastante largo'], {}, async (_page, ctx, clock) => {
    clock.set(new Date().toISOString());
    ctx.store.saveChannel('squai', 'instagram', account('squai', Date.now() + 20 * DAY));
  });
  page.setDefaultTimeout(15_000);
  const window = settings(page);
  const wrong: string[] = [];
  for (const section of ['general', 'perfiles', 'perfiles&ajustes-perfil=squai', 'automatizacion', 'credenciales', 'servidor']) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${url}/?vista=calendario&ajustes=${section}`);
    await window.getByRole('heading', { level: 3 }).waitFor();
    await page.waitForLoadState('networkidle');
    for (const width of [1440, 1100, 904, 840, 760, 640, 601, 600, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const seen = await window.locator('.sq-ajustes-detalle').evaluate((detail) => {
        const right = detail.getBoundingClientRect().right;
        const rows = [...detail.querySelectorAll('.sq-ajuste')];
        return {
          wide: detail.scrollWidth - detail.clientWidth,
          // Un control que se sale de su fila, o que deja a su texto sin sitio para leerse.
          out: rows.filter((row) => [...row.querySelectorAll('button, input')].some((node) => node.getBoundingClientRect().right > right)).length,
          thin: rows.filter((row) => (row.querySelector('.sq-ajuste-texto')?.clientWidth ?? 0) < 96).map((row) => row.textContent),
        };
      });
      if (seen.wide > 0 || seen.out || seen.thin.length) wrong.push(`${section} a ${width}: ${JSON.stringify(seen)}`);
      if ([1440, 760, 390].includes(width)) await capture(page, `ajustes-${section.replace(/\W+/g, '-')}-${width}`);
    }
  }
  assert.deepEqual(wrong, []);

  await page.goto(`${url}/?vista=calendario`);
  await page.getByRole('button', { name: 'Mostrar el menú' }).click();
  await page.getByRole('dialog', { name: 'Perfiles y chats' }).getByRole('button', { name: 'Ajustes', exact: true }).click();
  await step('primero las secciones', [true, 0], async () => [await window.getByRole('navigation', { name: 'Secciones' }).isVisible(), await window.locator('.sq-ajustes-detalle').count()]);
  await window.getByRole('button', { name: 'General' }).click();
  await step('después la elegida, sin la lista', [true, 0], async () => [await window.getByRole('heading', { name: 'General' }).isVisible(), await window.getByRole('navigation').count()]);
  await window.getByRole('button', { name: 'Volver a Ajustes' }).click();
  await step('y se vuelve a ellas', true, () => window.getByRole('navigation', { name: 'Secciones' }).isVisible());
});
