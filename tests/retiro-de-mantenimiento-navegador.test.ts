/**
 * Lo que tenía Mantenimiento, después de retirarlo (#230): la Biblioteca, Perfiles, Servidor y Canales. Se ejecuta sola:
 * `node --test tests/retiro-de-mantenimiento-navegador.test.ts`. Con `CE_CAPTURAS=<carpeta>` deja capturas para revisar
 * la interfaz. Cada paso dice qué se esperaba y qué se vio.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { importSound } from '../src/server/sounds.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { capture, openApp, options, step } from './web-support.ts';

const svg = (color: string) => ({ kind: 'imagen' as const, name: 'aula.svg', mime: 'image/svg+xml', bytes: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/></svg>`), origin: { type: 'subida' as const } });
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 1)]);
const fits = (page: Page) => () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const NATIVE = 'select, input[type=date], input[type=time], input[type=datetime-local], input[type=month], input[type=color]';

test('la Biblioteca enseña todo lo que se administraba en Mantenimiento, y los cambios se piden en el chat', options, async (t) => {
  const { page, url } = await openApp(t, ['Ana'], {}, async (_page, ctx) => {
    const { resources } = ctx.workspace.profile('squai');
    const [{ id }] = resources.save([{ ...svg('red'), description: 'Un aula vacía' }]);
    resources.save([{ ...svg('green'), description: 'Un aula con gente' }], id);
    ctx.workspace.files('squai', true).write('componentes', 'sello.html', '<!-- Sello de cierre. -->\n<template><div data-composition-id="sello" data-width="1080" data-height="1920">Hola</div></template>\n', 'chat');
    await importSound(ctx, { name: 'lluvia.mp3', title: 'Lluvia', license: 'CC0', author: 'Ana' }, new Response(MP3).body as never);
  });
  page.setDefaultTimeout(15_000);
  const main = page.getByRole('main');
  const search = main.getByRole('searchbox', { name: 'Buscar en la Biblioteca' });
  const row = (id: string) => main.locator(`[data-entry="${id}"]`);
  const open = async (text: string, id: string) => {
    await search.fill(text);
    await row(id).click();
  };
  const back = () => main.getByRole('button', { name: 'Cerrar el detalle' }).click();
  const ask = main.getByRole('button', { name: 'Pedir un cambio en el chat' });

  await page.goto(`${url}/?vista=biblioteca&perfil=squai`);
  await search.waitFor();
  await step('sin Mantenimiento ni sus pestañas', [0, 0], async () => [await main.getByText('Mantenimiento').count(), await main.getByRole('tab').count()]);
  await search.fill('nada de esto existe');
  await step('una búsqueda sin resultados lo dice', true, () => main.getByRole('heading', { name: 'Sin resultados' }).isVisible());

  await search.fill('con gente');
  await step('un recurso se encuentra por lo que se ve en él', 1, () => main.locator('[data-entry^="recursos:resource/"]').count());

  // Un recurso: qué es, de dónde salió y sus versiones.
  await search.fill('aula');
  await capture(page, 'retiro-biblioteca-busqueda');
  await main.locator('[data-entry^="recursos:resource/"]').click();
  await step('el recurso dice de dónde salió', true, () => main.getByText('Subido por la persona', { exact: true }).isVisible());
  await main.getByRole('button', { name: 'Ver: Versión 2' }).click();
  await step('y sus versiones', 2, () => page.getByRole('option').count());
  await page.getByRole('option', { name: /^Versión 1/ }).click();
  await step('y qué se sabía de la anterior', true, () => main.getByText('Un aula vacía').isVisible());
  await capture(page, 'retiro-recurso');
  await back();

  await open('sello de cierre', 'recursos:componentes/sello.html');
  await step('un componente se ve sin abrir su código', true, () => main.locator('iframe').first().isVisible());
  await back();
  // Se encuentra por su licencia, que no se ve en la fila.
  await search.fill('cc0');
  await main.locator('[data-entry^="recursos:sound/"]').click();
  await step('un sonido dice su licencia', true, () => main.getByText('CC0').isVisible());
  await capture(page, 'retiro-sonido');
  await back();

  // Lo que era de Agentes y Manifiesto está en General, y su cambio se pide en el chat del perfil activo.
  await page.goto(`${url}/?vista=biblioteca&perfil=general`);
  await open('productor', 'skills:agents/productor.md');
  await ask.click();
  await step('la petición queda escrita en el chat, sin enviarse', 'Quiero cambiar «Agente productor» de General: ', () => page.getByRole('textbox', { name: 'Mensaje' }).inputValue());
  await step('en el del perfil activo', 'squai', async () => new URL(page.url()).searchParams.get('perfil') ?? '');
});

test('Perfiles, Servidor y Canales no usan ventanas ni controles del sistema', options, async (t) => {
  const asked: string[] = [];
  const { page, url, ctx } = await openApp(t, [], {}, async (page, ctx) => {
    page.on('dialog', async (dialog) => {
      asked.push(dialog.message());
      await dialog.dismiss();
    });
    ctx.store.saveChannel('squai', 'instagram', { accountId: 'squai', username: 'squai', avatar: '', token: 'tok', expiresAt: null });
    applyWorkspaceUpdates(ctx, [{ number: 9001, title: 'Prueba de reversión', apply: ({ write }) => write('.claude/skills/de-prueba/SKILL.md', '# De prueba\n') }]);
    ctx.log.error('prueba', 'Algo falló ayer');
  });
  page.setDefaultTimeout(15_000);
  const main = page.getByRole('main');

  await page.goto(`${url}/?vista=perfiles&perfil=squai`);
  await main.getByRole('button', { name: 'Desconectar' }).click();
  const leave = page.getByRole('dialog', { name: '¿Desconectar Instagram de Squai?' });
  await capture(page, 'retiro-canales-desconectar');
  await leave.getByRole('button', { name: 'Cancelar' }).click();
  await step('cancelar no desconecta', 'squai', async () => ctx.store.getChannel('squai', 'instagram')?.username ?? '');
  await main.getByRole('button', { name: 'Biblioteca' }).click();
  await step('su ficha y su estrategia se abren en su Biblioteca', '?vista=biblioteca&perfil=squai', async () => new URL(page.url()).search);

  // Un enlace guardado a la Cola abre Servidor.
  await page.goto(`${url}/?vista=cola`);
  await step('la Cola abre Servidor', true, () => main.getByRole('heading', { name: 'Servidor' }).isVisible());
  await main.getByRole('tab', { name: 'Registros' }).click();
  await main.getByRole('button', { name: /^Nivel:/ }).click();
  await page.getByRole('option', { name: 'Error' }).click();
  await main.getByText('Algo falló ayer').first().waitFor();
  await step('sin controles del sistema', 0, () => main.locator(NATIVE).count());
  // «Desde» admite un día que ya pasó.
  const from = main.getByLabel('Desde', { exact: true });
  await from.fill('01/02/2025');
  await from.press('Enter');
  await step('admite un día pasado', ['01/02/2025', 0], async () => [await from.inputValue(), await main.getByRole('alert').count()]);
  await capture(page, 'retiro-registros');

  await main.getByRole('tab', { name: 'Actualizaciones' }).click();
  await main.getByRole('button', { name: 'Revertir la actualización 9001' }).click();
  const revert = page.getByRole('dialog', { name: '¿Revertir la actualización 9001?' });
  await capture(page, 'retiro-revertir');
  await revert.getByRole('button', { name: 'Revertir' }).click();
  await step('revertir deja los documentos como estaban', [true, null], async () => [await main.getByText('Revertida').isVisible(), ctx.workspace.files(null).read('skills', 'de-prueba')]);
  assert.deepEqual(asked, [], 'ninguna ventana del navegador');
});

test('en el teléfono y en oscuro caben la Biblioteca, los registros y las actualizaciones', options, async (t) => {
  const { page, url } = await openApp(t, [], { hasTouch: true, colorScheme: 'dark' });
  page.setDefaultTimeout(15_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const main = page.getByRole('main');
  await page.goto(`${url}/?vista=biblioteca&perfil=squai&seccion=recursos`);
  await main.locator('[data-entry]').first().waitFor();
  await step('la lista', true, fits(page));
  await main.locator('[data-entry="recursos:bases/icp.md"]').click();
  await main.getByRole('button', { name: 'Pedir un cambio en el chat' }).waitFor();
  await step('un documento', true, fits(page));
  await capture(page, 'retiro-documento-telefono-oscuro');
  await page.goto(`${url}/?vista=servidor`);
  for (const name of ['Registros', 'Actualizaciones']) {
    await main.getByRole('tab', { name }).click();
    await step(name, true, fits(page));
    await capture(page, `retiro-${name.toLowerCase()}-telefono-oscuro`);
  }
});
