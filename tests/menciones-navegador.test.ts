/**
 * Citar piezas y recursos desde la caja del chat (#205), en la app compilada y con datos controlados: dos piezas que se
 * llaman igual, un recurso, una publicación con enlace y otro perfil. Cada paso dice qué se esperaba y qué se observó.
 * Con `CE_CAPTURAS=<carpeta>` deja capturas para revisar la interfaz.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { Page } from 'playwright-core';
import type { Context } from '../src/server/context.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { openApp, options, step } from './web-support.ts';

const captures = process.env.CE_CAPTURAS;
const LINK = 'https://www.instagram.com/p/Publicada1/';
const UNKNOWN = 'https://www.instagram.com/p/NoEsNuestra/';
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');

/** El chat de Squai con lo que se puede citar, y una pieza de Ana que no debe verse. */
async function scene(t: Parameters<typeof openApp>[0], look: Parameters<typeof openApp>[2] = {}) {
  const ids: Record<string, string> = {};
  const { page, url, ctx } = await openApp(t, ['Ana'], look, async (_page, ctx: Context) => {
    const add = (title: string, profile_id = 'squai') => {
      const { id } = ctx.store.createItem({ title, format: 'carrusel', profile_id });
      ctx.store.setStatus(id, 'revision', null);
      return id;
    };
    [ids.a, ids.b, ids.foreign] = [add('Guía de agentes'), add('Guía de agentes'), add('Guía secreta', 'ana')];
    const published = lifecycle.create(ctx, { title: 'Caso publicado', format: 'carrusel' });
    ids.published = published.id;
    ctx.store.setStatus(published.id, 'publicada', null);
    const [{ profile_id, network }] = ctx.store.listPublications(published.id);
    ctx.store.updatePublication(published.id, profile_id, network, { status: 'publicada', permalink: LINK });
    ctx.workspace.profile('squai').resources.save([{ kind: 'imagen', name: 'guia-fondo.svg', mime: 'image/svg+xml', bytes: svg }]);
  });
  await page.goto(`${url}/?vista=principal&perfil=squai`);
  const box = page.getByRole('textbox', { name: 'Mensaje' });
  await box.waitFor();
  const list = page.getByRole('listbox', { name: 'Citar una pieza o un recurso' });
  const chips = page.getByRole('list', { name: 'Piezas citadas' }).first().getByRole('listitem');
  return {
    page, ctx, ids, box, list, chips,
    offered: () => list.getByRole('option').allInnerTexts(),
    paste: (text: string) => box.evaluate((area, value) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', value);
      area.focus();
      area.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, text),
    shot: async (name: string) => {
      if (!captures) return;
      mkdirSync(captures, { recursive: true });
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(captures, `menciones-${name}.png`) });
    },
  };
}
const inView = (page: Page) => page.evaluate(() => {
  const { left, right, top, bottom } = (document.querySelector('.sq-menciones') as HTMLElement).getBoundingClientRect();
  return left >= 0 && top >= 0 && right <= window.innerWidth && bottom <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth;
});

test('con el teclado se citan dos piezas que se llaman igual, y una que dejó de servir se quita sin perder el pedido', options, async (t) => {
  const { page, ctx, ids, box, list, chips, offered, shot } = await scene(t);
  await box.pressSequentially('Conserva la estructura de @gui');
  await step('la lista trae lo del perfil y nada de Ana', [3, false], async () => {
    const texts = await offered();
    return [texts.length, texts.some((text) => text.includes('secreta'))];
  });
  await step('cada opción dice qué es, de quién y en qué versión', true, async () => {
    const texts = await offered();
    return texts.every((text) => /Squai/.test(text)) && texts.some((text) => /Recurso, imagen · .*Versión 1/s.test(text)) && texts.some((text) => /Carrusel/.test(text));
  });
  await step('la lista se ve entera', true, () => inView(page));
  await shot('lista-claro');
  const active = () => box.evaluate((area) => document.getElementById(area.getAttribute('aria-activedescendant') ?? '')?.id);
  const first = await active();
  await box.press('ArrowDown');
  await step('la flecha pasa a la siguiente', true, async () => (await active()) !== first);
  await box.press('ArrowUp');
  await box.press('Escape');
  await step('Escape cierra la lista y deja el texto', [0, 'Conserva la estructura de @gui'], async () => [await list.count() && Number(await list.isVisible()), await box.inputValue()]);

  await box.fill('');
  for (const [text, name] of [['Conserva la estructura de @guía de', '@Guía de agentes'], ['y toma de @guía de', '@Guía de agentes (2)']]) {
    await box.pressSequentially(text);
    await step(`busca «${text}»`, 2, async () => (await offered()).length);
    if (name.endsWith('(2)')) await box.press('ArrowDown');
    await box.press('Enter');
    await step(`queda ${name}`, true, async () => (await box.inputValue()).endsWith(`${name} `));
  }
  await step('la lista no se abre sola tras elegir', false, () => list.isVisible());
  await box.pressSequentially('solo el fondo.');
  const request = 'Conserva la estructura de @Guía de agentes y toma de @Guía de agentes (2) solo el fondo.';
  await step('Intro eligió y no envió', [request, 2], async () => [await box.inputValue(), await chips.count()]);
  await step('cada cita se distingue por su nombre', true, async () => (await chips.nth(1).innerText()).includes('Guía de agentes (2)'));
  await step('el foco sigue en el texto', true, () => box.evaluate((area) => area === document.activeElement));
  await shot('dos-citas-claro');

  // La segunda desaparece antes de enviar.
  const sent: { refs: { id: string; name: string }[] }[] = [];
  page.on('request', (each) => void (each.method() === 'POST' && each.url().includes('/conversations/principal-squai/messages') && sent.push(each.postDataJSON())));
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/conversations/principal-squai/messages*', async (route) => { await held; await route.continue(); }, { times: 1 });
  await box.press('Enter');
  await step('mientras se envía no se puede quitar una cita', true, () => chips.first().getByRole('button').isDisabled());
  lifecycle.remove(ctx, sent[0].refs[1].id);
  release();
  await step('se dice cuál ya no está', [false, true], async () => [(await chips.nth(0).innerText()).includes('No disponible'), (await chips.nth(1).innerText()).includes('No disponible')]);
  await step('el pedido sigue ahí', request, () => box.inputValue());
  await shot('cita-perdida-claro');
  await chips.nth(1).getByRole('button', { name: 'Quitar Guía de agentes (2)' }).press('Enter');
  await step('se quita solo esa', [1, request.replace('@Guía de agentes (2)', 'Guía de agentes (2)')], async () => [await chips.count(), await box.inputValue()]);
  await box.press('Enter');
  await step('el pedido se envía con la que queda', [[ids.a, ids.b].find((id) => id === sent[0].refs[0].id)], async () => sent.at(-1)?.refs.map(({ id }) => id) as string[]);
  await page.getByRole('log', { name: 'Mensajes' }).getByText('Conserva la estructura de').waitFor();
});

test('un enlace propio se cita, uno desconocido se queda como enlace, y un fallo al buscar se dice', options, async (t) => {
  const { page, box, chips, offered, paste, shot } = await scene(t, { colorScheme: 'dark' });
  await paste(LINK);
  await step('el enlace de la publicación propia da su pieza', [1, true, '@Caso publicado '], async () => [await chips.count(), (await chips.first().innerText()).includes('Caso publicado'), await box.inputValue()]);
  await box.fill('');
  await chips.first().getByRole('button', { name: 'Quitar Caso publicado' }).click();
  await paste(UNKNOWN);
  await step('el desconocido no se cita', 0, () => chips.count());
  await page.getByText(UNKNOWN).first().waitFor();
  await box.pressSequentially(`@${UNKNOWN}`);
  await page.getByText('No es de una pieza ni de un recurso de este perfil.').waitFor();
  await shot('desconocido-oscuro');

  // Un nombre que empieza como otro ya citado se puede citar.
  await box.fill('');
  await box.pressSequentially('@Guía de agentes');
  await step('salen las dos', 2, async () => (await offered()).length);
  await box.press('Enter');
  await box.pressSequentially('y @Guía de agentes');
  await step('la lista sigue ahí con el nombre ya citado', 2, async () => (await offered()).length);
  await box.press('ArrowDown');
  await box.press('Enter');
  await step('son dos citas', [2, '@Guía de agentes y @Guía de agentes (2) '], async () => [await chips.count(), await box.inputValue()]);
  for (let left = 2; left; left -= 1) await chips.first().getByRole('button').click();

  await box.fill('');
  await page.route('**/mentions?*', (route) => route.fulfill({ status: 500, json: { error: 'Falló la búsqueda.' } }));
  await box.pressSequentially('@guia');
  await page.getByRole('alert').getByText(/No se pudo buscar/).waitFor();
  await shot('error-oscuro');
  await page.unroute('**/mentions?*');
  await box.pressSequentially('-');
  await step('al seguir escribiendo se busca otra vez', 1, async () => (await offered()).length);
});

test('en el teléfono se cita al tacto y la lista cabe en la pantalla', options, async (t) => {
  const { page, box, list, chips, shot } = await scene(t, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
  await box.tap();
  await box.pressSequentially('Usa @guia');
  const option = list.getByRole('option').filter({ hasText: 'guia-fondo.svg' });
  await option.waitFor();
  await step('la lista cabe', true, () => inView(page));
  await step('la opción se toca bien', true, async () => ((await option.boundingBox())?.height ?? 0) >= 44);
  await shot('lista-telefono-oscuro');
  await option.tap();
  await step('queda citado el recurso', [1, 'Usa @guia-fondo.svg '], async () => [await chips.count(), await box.inputValue()]);
  await step('el nombre se lee entero', true, () => chips.first().locator('div span').first().evaluate((name) => name.scrollWidth <= name.clientWidth));
  const remove = chips.first().getByRole('button');
  await step('quitarla se toca bien', true, async () => { const size = await remove.boundingBox(); return Boolean(size && size.width >= 44 && size.height >= 44); });
  await step('el campo no dibuja borde ni anillo', ['0px', 'none', 'none'], () => box.evaluate((area) => { const { borderTopWidth, boxShadow, outlineStyle } = getComputedStyle(area); return [borderTopWidth, boxShadow, outlineStyle]; }));
  await shot('cita-telefono-oscuro');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
});
