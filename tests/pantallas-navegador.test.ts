/**
 * Todas las pantallas en tres anchos y en los dos temas (#230): caben, no piden nada al sistema, no fallan en la consola y no
 * abren la ventana de la pieza que quitó #243. Datos controlados, sin Claude y sin envíos. Se ejecuta sola:
 * `node --test tests/pantallas-navegador.test.ts`. Recorre todo antes de fallar: dice lo que vio mal en cada pantalla.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slide } from './support.ts';
import { appTheme, capture, openApp, options } from './web-support.ts';

const NOW = new Date('2027-03-22T13:00:00Z');
const SIZES = [['escritorio', 1440, 900], ['mediana', 900, 800], ['telefono', 390, 844]] as const;
const VIEWS = ['principal', 'chat', 'calendario', 'revision', 'biblioteca'];
const NATIVE = 'select, input[type=date], input[type=time], input[type=datetime-local], input[type=month], input[type=week], input[type=color]';

test('cada pantalla cabe y usa los controles de la app en todos los anchos y temas', options, async (t) => {
  const ids: Record<string, string> = {};
  const { page, url } = await openApp(t, [], { locale: 'es-CO' }, async (page, ctx, clock) => {
    clock.set(NOW.toISOString());
    await page.clock.setFixedTime(NOW);
    ctx.store.saveChannel('squai', 'instagram', { accountId: 'squai', username: 'squai', avatar: '', token: 'tok', expiresAt: null });
    const { id } = ctx.store.createItem({ title: 'Cómo decide un agente cuando el pedido no dice todo lo que necesita saber', format: 'carrusel', scheduled_at: '2027-03-24T14:00:00.000Z' });
    ctx.store.updateItem(id, { spec: { template: '', script: '', slides: [slide] } });
    ctx.store.setStatus(id, 'revision', null);
    ids.pieza = id;
  });
  page.setDefaultTimeout(10_000);
  const started = await page.request.post(`${url}/api/profiles/squai/conversations`, { data: { key: crypto.randomUUID(), text: 'Prepara el cierre de marzo con '.concat('todo lo que quedó pendiente '.repeat(8)) } });
  const { id: thread } = (await started.json()) as { id: string };

  /** Un mensaje sin contestar deja abierta su actividad en vivo: entonces no se espera más. */
  const settle = async () => {
    await page.getByRole('main').waitFor();
    await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => {});
  };
  const seen = appTheme(page);
  const wrong: string[] = [];
  let at = '';
  page.on('pageerror', (error) => wrong.push(`${at}: falla «${error.message}»`));
  page.on('console', (message) => {
    // Un recurso de fuera que la prueba no deja salir no es un fallo de la pantalla.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) wrong.push(`${at}: la consola dice «${message.text()}»`);
  });

  const places = [
    ...VIEWS.map((view) => [view, `vista=${view}&perfil=squai${view === 'chat' ? `&hilo=${thread}` : ''}`]),
    ['analítica', 'vista=analitica'],
    ['calendario por semana', 'vista=calendario&perfil=squai&modo=semana&dia=2027-03-24'],
    ['biblioteca general', 'vista=biblioteca&perfil=general'],
    ['biblioteca, marca', 'vista=biblioteca&perfil=squai&seccion=marca'],
    ...['general', 'perfiles', 'automatizacion', 'credenciales', 'servidor'].map((section) => [`ajustes ${section}`, `vista=calendario&ajustes=${section}`]),
    ['ajustes de un perfil', 'vista=calendario&ajustes=perfiles&ajustes-perfil=squai'],
    ['idea nueva', 'vista=principal&perfil=squai&pieza=nueva'],
    ['pieza', `vista=principal&perfil=squai&pieza=${ids.pieza}`],
    ['Producción', 'vista=principal&perfil=squai&trabajo=lista'],
    ['los tres paneles con una pieza', `vista=chat&perfil=squai&hilo=${thread}&pieza=${ids.pieza}&trabajo=pieza-${ids.pieza}`],
  ];
  for (const [name, query] of places) {
    at = name;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${url}/?${query}`);
    await settle();
    if ((await page.getByRole('main').innerText()).trim() === '') wrong.push(`${name}: sale vacía`);
    for (const [size, width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      for (const [theme, colorScheme] of [['claro', 'light'], ['oscuro', 'dark']] as const) {
        at = `${name}, ${size}, ${theme}`;
        await page.emulateMedia({ colorScheme });
        // La app cambia de tema al recibir el aviso del sistema, no en el mismo cuadro.
        const limit = Date.now() + 2_000;
        while ((await seen()) !== theme && Date.now() < limit) await page.waitForTimeout(20);
        if ((await seen()) !== theme) wrong.push(`${at}: no se ve en ${theme}`);
        // Dos cuadros: el cambio de ancho cierra y abre paneles.
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const { wide, native } = await page.evaluate((selector) => ({
          wide: document.documentElement.scrollWidth - innerWidth,
          native: [...document.querySelectorAll(selector)].map((node) => node.outerHTML.slice(0, 80)),
        }), NATIVE);
        if (wide > 0) wrong.push(`${at}: se sale ${wide} px`);
        if (native.length) wrong.push(`${at}: usa controles del sistema: ${native.join(' ')}`);
        await capture(page, `pantalla-${at.toLowerCase().replaceAll(/[ ,]+/g, '-')}`);
      }
    }
  }

  // Un enlace guardado con la pieza, desde cualquier vista: ni su ventana ni sus acciones de antes.
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const view of VIEWS) {
    at = `${view} con una pieza en el enlace`;
    await page.goto(`${url}/?vista=${view}&perfil=squai&pieza=${ids.pieza}`);
    await settle();
    if (await page.locator('.backdrop').count()) wrong.push(`${at}: abre una ventana`);
    if (await page.getByText('Abrir pieza', { exact: true }).count()) wrong.push(`${at}: ofrece «Abrir pieza»`);
  }
  assert.deepEqual(wrong, []);
});
