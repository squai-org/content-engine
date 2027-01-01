/**
 * Lo que rindió una pieza publicada, debajo de ella: una cuenta a la vez, sin mezclar redes, y nada cuando no hay cifras. Se
 * ejecuta sola: `node --test tests/resultados-de-la-pieza-navegador.test.ts`. Con `CE_CAPTURAS=<carpeta>` deja capturas.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { MetricCounts, Network, PublicationResults, Spec } from '../src/server/domain.ts';
import { linkedinAccount, PHOTO, slide } from './support.ts';
import { capture, openApp, options, step } from './web-support.ts';

const NOW = new Date('2026-12-31T15:00:00Z');
const TITLE = 'Cinco señales de que tu empresa necesita ordenar sus datos';
const spec: Spec = { template: '', script: '', slides: [slide, { ...slide, title: 'Decide solo' }] };
const counts = (metrics: Partial<MetricCounts>): PublicationResults =>
  ({ metrics: { likes: null, comments: null, reach: null, saved: null, shares: null, views: null, ...metrics }, readAt: NOW.getTime(), trouble: null });
const NOTHING: PublicationResults = { metrics: null, readAt: null, trouble: null };

/** Un carrusel que salió en el Instagram y el LinkedIn de Squai y en el LinkedIn de Ana. `answers` se cambia desde la prueba. */
async function published(t: Parameters<typeof openApp>[0], context: Parameters<typeof openApp>[2] = {}, channels: readonly (readonly [string, Network])[] = [['squai', 'instagram'], ['squai', 'linkedin'], ['ana', 'linkedin']]) {
  const answers: Record<string, PublicationResults | Promise<PublicationResults>> = {
    'squai/instagram': counts({ likes: 1204, comments: 38, reach: 18642, saved: 412, shares: 96, views: 24310 }),
    'squai/linkedin': counts({ likes: 41, comments: 0, reach: 1420, shares: 7, views: 2208 }),
    'ana/linkedin': counts({ reach: 60 }),
  };
  const asked: string[] = [];
  let piece = '';
  const opened = await openApp(t, ['Ana'], { locale: 'es-CO', ...context }, async (page, ctx, clock) => {
    clock.set(NOW);
    ctx.store.saveChannel('squai', 'instagram', { accountId: 'squai', username: 'squai', avatar: '', token: 'tok', expiresAt: null });
    ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
    ctx.store.saveChannel('ana', 'linkedin', { ...linkedinAccount(ctx.now()), accountId: 'ana' });
    await page.route('**/media/*.jpg*', (route) => route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(PHOTO.split(',')[1], 'base64') }));
    piece = ctx.store.createItem({ title: TITLE, format: 'carrusel' }, channels.map(([profile_id, network]) => ({ profile_id, network }))).id;
    ctx.store.updateItem(piece, { spec, assets: ['uno.jpg', 'dos.jpg'], iteration: 1 });
    for (const publication of ctx.store.listPublications(piece)) {
      const { profile_id, network } = publication;
      const number = ctx.store.copies.add(publication, { copy: `El texto de ${profile_id} en ${network}.`, first_comment: '', base: null, author: 'agente', request: '', assignment_id: null });
      ctx.store.copies.use(publication, number, false);
      ctx.store.updatePublication(piece, profile_id, network, { status: 'publicada', permalink: `https://red.test/${profile_id}-${network}` });
    }
    ctx.store.setStatus(piece, 'publicada', null);
    await page.route('**/api/items/*/publications/*/*/results*', async (route) => {
      const { pathname, search } = new URL(route.request().url());
      const channel = pathname.split('/').slice(-3, -1).join('/');
      asked.push(`${channel}${search}`);
      await route.fulfill({ json: await answers[channel] });
    });
  });
  const { page, url } = opened;
  page.setDefaultTimeout(10_000);
  const panel = page.getByRole('dialog', { name: TITLE, exact: true });
  const strip = panel.getByRole('region', { name: 'Resultados' });
  return {
    ...opened, answers, asked, panel, strip,
    open: () => page.goto(`${url}/?vista=principal&perfil=squai&pieza=${piece}`),
    pick: (account: string) => strip.getByRole('group', { name: 'Cuenta' }).getByRole('button', { name: account, exact: true }).click(),
    /** Las cifras como se leen: «18.642 Alcance». */
    figures: () => strip.locator('dl > div').evaluateAll((cells) => cells.map((cell) => `${cell.querySelector('dd')?.textContent} ${cell.querySelector('dt')?.textContent}`)),
    text: () => panel.getByRole('region', { name: 'Texto', exact: true }).innerText(),
    link: (inside = panel) => inside.getByRole('link', { name: /^Ver publicación/ }).evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
  };
}

/** Lo que se sale de su sitio o pisa a lo de al lado. */
const clashes = (page: Page) => page.evaluate(() => {
  const wide = [...document.querySelectorAll('html, .sq-publicado, .sq-publicado-cifras, .sq-publicado-cifras :is(dt, dd), .sq-cuenta, .sq-segmento, .sq-visor-linea')]
    .filter((node) => node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1).map((node) => `no cabe: ${node.className} ${node.textContent?.slice(0, 40)}`);
  const strip = document.querySelector('.sq-publicado')?.getBoundingClientRect();
  const photo = document.querySelector('.sq-laminas')?.getBoundingClientRect();
  return [...wide, ...(strip && photo && strip.top < photo.bottom - 1 ? ['la franja pisa la pieza'] : [])];
});

test('las cifras van debajo de la pieza y la cuenta cambia también el texto y el enlace', options, async (t) => {
  const { page, asked, panel, strip, open, pick, figures, text, link } = await published(t);
  await open();
  await step('Instagram, con sus nombres', ['18.642 Alcance', '24.310 Visualizaciones', '1.204 Me gusta', '38 Comentarios', '412 Guardados', '96 Compartidos'], figures);
  await step('el texto y el enlace son de esa cuenta', ['El texto de squai en instagram.', ['https://red.test/squai-instagram']], async () => [await text(), await link()]);
  await step('lo que ya salió no se elige como canal', 0, () => panel.getByRole('region', { name: 'Canales' }).count());
  await capture(page, 'pieza-resultados');

  await pick('Squai en LinkedIn');
  await step('LinkedIn no da guardados y un cero se ve', ['1.420 Alcance', '2.208 Impresiones', '41 Reacciones', '0 Comentarios', '7 Compartidos'], figures);
  await step('cambian el texto, el enlace y la cuenta junto al texto', ['El texto de squai en linkedin.', ['https://red.test/squai-linkedin'], 1], async () => [
    await text(), await link(), await panel.getByRole('region', { name: 'Publicación' }).getByRole('img', { name: 'Squai en LinkedIn' }).count(),
  ]);
  await pick('Ana en LinkedIn');
  await step('lo que la red no dio lo dice', ['60 Alcance', 'Sin dato Impresiones', 'Sin dato Reacciones', 'Sin dato Comentarios', 'Sin dato Compartidos'], figures);
  assert.deepEqual([...asked].sort(), ['ana/linkedin', 'squai/instagram', 'squai/linkedin'], 'cada cuenta se lee una vez, aparte de la pieza');

  await panel.getByRole('button', { name: 'Ampliar la pieza' }).click();
  await step('ampliada se ve sola', false, () => strip.isVisible());
  await panel.getByRole('button', { name: 'Ver los datos' }).click();
  await strip.waitFor();

  // Cada ancho en que cambia la composición y los de en medio, con el menú abierto y recogido.
  await pick('Squai en Instagram');
  for (const menu of ['como abre', 'al cambiarlo']) {
    for (const width of [1440, 1280, 1160, 1040, 960, 900, 820, 760, 680, 600, 480, 390, 360]) {
      await page.setViewportSize({ width, height: 860 });
      await step(`a ${width}, con el menú ${menu}, todo en su sitio`, [], () => clashes(page));
      if ([1440, 900, 390].includes(width)) await capture(page, `pieza-resultados-${width}-${menu.replaceAll(' ', '-')}`);
    }
    await page.setViewportSize({ width: 1440, height: 860 });
    // Al salir del ancho de teléfono el menú tarda un momento en volver: sin esperarlo, a veces no se cambiaba.
    await page.locator('.sq-app-amplia').waitFor();
    await page.getByRole('navigation').getByRole('button', { name: /^(Recoger|Mostrar) el menú$/ }).click();
  }
});

test('sin cifras solo lo dice, y una red que falla se puede volver a leer', options, async (t) => {
  const { page, answers, asked, panel, strip, open, pick, figures, text, link } = await published(t, { colorScheme: 'dark' });
  for (const channel of Object.keys(answers)) answers[channel] = NOTHING;
  await open();
  await step('no hay franja', [1, 0], async () => [await panel.getByText('Aún sin cifras', { exact: true }).count(), await strip.count()]);
  await step('el enlace queda con el texto', ['https://red.test/squai-instagram'], link);
  await panel.getByRole('region', { name: 'Publicación' }).getByRole('button', { name: 'Ana en LinkedIn' }).click();
  await step('y la cuenta se cambia ahí', ['El texto de ana en linkedin.', ['https://red.test/ana-linkedin']], async () => [await text(), await link()]);
  await capture(page, 'pieza-sin-cifras');

  let arrive!: (value: PublicationResults) => void;
  answers['squai/instagram'] = new Promise((done) => (arrive = done));
  answers['squai/linkedin'] = { ...NOTHING, trouble: 'red' };
  answers['ana/linkedin'] = { ...counts({ reach: 60 }), readAt: Date.parse('2026-12-30T23:40:00Z'), trouble: 'cuenta' };
  await open();
  await strip.getByRole('status', { name: 'Leyendo las cifras de Instagram' }).waitFor();
  await capture(page, 'pieza-leyendo-cifras');
  arrive(NOTHING);
  await step('si solo falta una red, lo dice en ella', [1, 0], async () => [await strip.getByText('Aún sin cifras', { exact: true }).count(), (await figures()).length]);

  await pick('Squai en LinkedIn');
  await strip.getByText('LinkedIn no entregó las cifras.').waitFor();
  await capture(page, 'pieza-red-caida');
  asked.length = 0;
  answers['squai/linkedin'] = counts({ reach: 90 });
  await strip.getByRole('button', { name: 'Reintentar' }).click();
  await step('reintentar lee solo esa cuenta', [['squai/linkedin?refresh=1'], '90 Alcance'], async () => [asked, (await figures())[0]]);

  await pick('Ana en LinkedIn');
  await step('una cuenta desconectada conserva lo último, con su fecha', [true, '60 Alcance'], async () => [
    /^La cuenta en que salió está desconectada\. Cifras del mié 30 dic,? 18:40\.$/.test(await strip.locator('.sq-mensaje-texto').innerText()), (await figures())[0],
  ]);
  await strip.getByRole('button', { name: 'Reconectar' }).click();
  await step('y lleva a sus cuentas', ['perfiles', 'ana'], async () => {
    const at = new URL(page.url()).searchParams;
    return [at.get('ajustes'), at.get('ajustes-perfil')];
  });
});

test('con una sola cuenta se dice cuál es, sin selector', options, async (t) => {
  const { answers, panel, strip, open, figures } = await published(t, {}, [['squai', 'linkedin']]);
  const account = panel.getByRole('img', { name: 'Squai en LinkedIn' });
  await open();
  await step('en la franja', ['1.420 Alcance', 1, 0], async () => [(await figures())[0], await strip.getByRole('img', { name: 'Squai en LinkedIn' }).count(), await strip.getByRole('group').count()]);
  answers['squai/linkedin'] = { ...counts({ reach: 60 }), readAt: Date.parse('2026-12-30T23:40:00Z'), trouble: 'retirada' };
  await open();
  await step('si la red dejó de darlas, lo dice con la fecha', true, async () => /LinkedIn ya no entrega sus cifras\. Estas son del mié 30 dic,? 18:40\./.test(await strip.innerText()));
  answers['squai/linkedin'] = NOTHING;
  await open();
  await step('sin cifras, junto al texto', [1, 1, 0], async () => [await panel.getByText('Aún sin cifras', { exact: true }).count(), await account.count(), await strip.count()]);
});
