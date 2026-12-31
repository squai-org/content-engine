/**
 * Las pantallas que mostraban las listas editoriales, después de retirarlas (#236): Perfiles, Automatización, las plantillas y
 * Analítica. Se ejecuta sola: `node --test tests/retiro-de-listas-navegador.test.ts`. Con `CE_CAPTURAS=<carpeta>` deja
 * capturas para revisar la interfaz. Es evidencia para #230.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Insights, InsightsView, Performance, PerformanceGroup } from '../src/server/domain.ts';
import { migrateAll } from '../src/server/editorial.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { lists, saveLists } from './listas-editoriales.ts';
import { copies, insights as noInsights, proposal, slide, useTool, writeSlides } from './support.ts';
import { capture, openApp, options, step } from './web-support.ts';

const ACCOUNT = { accountId: 'squai', username: 'squai', avatar: '', token: 'tok', expiresAt: null };
const FIELDS = ['Piezas por semana', 'Máximo de piezas', 'Títulos recientes', 'Huecos por pieza', 'Días del rendimiento', 'Mejores y peores', 'Muestra mínima', 'Días del informe'];
const fits = (page: Page) => () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('un perfil muestra su planificación y no sus listas, y cada cambio se guarda', options, async (t) => {
  const { page, url, ctx } = await openApp(t);
  page.setDefaultTimeout(15_000);
  const planning = () => ctx.store.getPlanning('squai');
  await page.goto(`${url}/?vista=perfiles&perfil=squai`);
  await step('no hay pestaña de listas', ['Ficha', 'Estrategia', 'Canales', 'Planificación', 'Templates', 'Recursos', 'Aprendizajes'], () => page.getByRole('tab').allTextContents());
  await page.getByRole('tab', { name: 'Planificación' }).click();
  const main = page.getByRole('main');
  await step('sus secciones', ['Piezas', 'Rendimiento e informe', 'Horarios de publicación'], () => main.getByRole('heading', { level: 3 }).allTextContents());
  await step('sus números', FIELDS, () => main.getByRole('spinbutton').evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).labels?.[0]?.textContent ?? '')));
  await step('sin las listas', 0, () => main.getByText(/taxonom|pilar|gancho|embudo|llamados? a la acción/i).count());
  await step('sin listas nativas', 0, () => main.locator('select').count());
  await capture(page, 'planificacion-claro');

  // Los números se guardan al sumar, al restar y al salir del campo.
  const pieces = planning().pieces;
  await page.getByRole('button', { name: 'Sumar 1: Piezas por semana' }).click();
  await step('sumar guarda', pieces + 1, async () => planning().pieces);
  await page.getByRole('button', { name: 'Restar 1: Piezas por semana' }).click();
  await step('restar guarda', pieces, async () => planning().pieces);
  // Dos toques seguidos se guardan uno tras otro.
  await page.getByRole('button', { name: 'Sumar 1: Piezas por semana' }).dblclick();
  await step('dos seguidos suman dos', pieces + 2, async () => planning().pieces);
  const titles = main.getByRole('spinbutton', { name: 'Títulos recientes' });
  await titles.fill('12');
  await titles.press('Enter');
  await step('Enter guarda', 12, async () => planning().recent_titles);
  await step('y lo dice en su campo', true, () => main.locator('.sq-campo').filter({ has: page.getByRole('spinbutton', { name: 'Títulos recientes' }) }).getByText('Guardado').isVisible());

  // Un valor inválido se explica en su campo y no se guarda.
  await titles.fill('0');
  await titles.blur();
  await step('el error está en el campo', 'Escribe un número entero desde 1.', () => main.getByRole('alert').textContent());
  assert.equal(planning().recent_titles, 12);
  await titles.fill('9');
  await titles.blur();
  await step('corregirlo guarda y quita el error', [9, 0], async () => [planning().recent_titles, await main.getByRole('alert').count()]);

  // Los horarios se agregan y se quitan también con el teclado; uno repetido no se agrega.
  const slots = planning().slots;
  await main.getByRole('button', { name: /^Día:/ }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await step('elige el día', 'Día: Domingo', async () => main.getByRole('button', { name: /^Día:/ }).getAttribute('aria-label'));
  const add = page.getByRole('button', { name: 'Agregar horario' });
  await add.focus();
  await page.keyboard.press('Enter');
  await step('agrega el horario', slots.length + 1, async () => planning().slots.length);
  await step('y lo muestra', true, () => main.getByText('Domingo, 12:00', { exact: true }).isVisible());
  await page.keyboard.press('Enter');
  await step('el mismo no se repite, y el foco sigue en el botón', ['Ese horario ya está en la lista.', slots.length + 1, true], async () => [
    await main.getByRole('status').last().textContent(), planning().slots.length, await add.evaluate((button) => button === document.activeElement),
  ]);
  await capture(page, 'planificacion-horario');
  await page.getByRole('button', { name: 'Quitar Domingo, 12:00' }).press('Enter');
  await step('lo quita, y el foco no se pierde', [slots, true], async () => [planning().slots, await add.evaluate((button) => button === document.activeElement)]);

  await page.reload();
  await page.getByRole('tab', { name: 'Planificación' }).click();
  await step('sigue al recargar', '9', () => main.getByRole('spinbutton', { name: 'Títulos recientes' }).inputValue());
});

test('un cambio que el servidor no guarda se dice en su lugar y no se pierde lo escrito', options, async (t) => {
  const { page, url, ctx } = await openApp(t);
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}/?vista=perfiles&perfil=squai`);
  await page.getByRole('tab', { name: 'Planificación' }).click();
  const field = page.getByRole('spinbutton', { name: 'Días del informe' });
  await field.waitFor();
  const saved = ctx.store.getPlanning('squai');
  await page.route('**/api/profiles/squai/planning', (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No se pudo guardar."}' }) : route.continue()));
  await field.fill('21');
  await field.blur();
  await step('el campo dice por qué', 'No se pudo guardar.', () => page.getByRole('main').getByRole('alert').textContent());
  assert.equal(await field.inputValue(), '21');
  assert.deepEqual(ctx.store.getPlanning('squai'), saved);
  await page.unroute('**/api/profiles/squai/planning');
  await field.focus();
  await field.blur();
  await step('al volver a intentarlo se guarda', 21, async () => ctx.store.getPlanning('squai').report_days);
});

test('en el teléfono y en oscuro la planificación cabe, y Automatización usa la misma', options, async (t) => {
  const { page, url, ctx } = await openApp(t, [], { hasTouch: true, colorScheme: 'dark' }, async (_page, ctx) => ctx.store.saveChannel('squai', 'instagram', ACCOUNT));
  page.setDefaultTimeout(15_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${url}/?vista=perfiles&perfil=squai`);
  await page.getByRole('tab', { name: 'Planificación' }).click();
  const add = page.getByRole('button', { name: 'Agregar horario' });
  await add.scrollIntoViewIfNeeded();
  await step('no se desborda a lo ancho', true, fits(page));
  await step('se llega al final', true, () => add.isVisible());
  await step('los botones se tocan bien', true, async () => {
    const box = await page.getByRole('button', { name: 'Sumar 1: Días del informe' }).boundingBox();
    return !!box && box.width >= 44 && box.height >= 44;
  });
  await capture(page, 'planificacion-telefono-oscuro');

  await page.goto(`${url}/?vista=automatizacion`);
  const main = page.getByRole('main');
  await step('Automatización la muestra por perfil', true, () => main.getByRole('heading', { name: 'Planner de Squai' }).isVisible());
  await step('sin las listas ni selectores del sistema', [0, 0], async () => [await main.getByText(/taxonom/i).count(), await main.locator('select').count()]);
  await step('cabe', true, fits(page));
  const before = ctx.store.getPlanning('squai').performance_days;
  await main.getByRole('button', { name: 'Sumar 1: Días del rendimiento' }).click();
  await step('y guarda', before + 1, async () => ctx.store.getPlanning('squai').performance_days);
  await capture(page, 'automatizacion-telefono-oscuro');
});

test('las plantillas se muestran con los servicios que salen de las fichas', options, async (t) => {
  const asked: string[] = [];
  const { page, url } = await openApp(t, [], {}, async (page, ctx) => {
    const files = ctx.workspace.profile('squai');
    for (const name of files.list('servicios')) files.remove('servicios', name);
    files.write('servicios', 'asesoria.md', '# Asesoría\n', 'archivos');
    files.write('servicios', 'taller.md', '# Taller\n', 'archivos');
    page.on('request', (request) => {
      if (request.url().endsWith('/api/templates/preview')) asked.push((request.postDataJSON() as { service: string }).service);
    });
  });
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}/?vista=perfiles&perfil=squai`);
  await page.getByRole('tab', { name: 'Templates' }).click();
  await page.getByRole('button', { name: 'Servicio: Asesoría' }).click();
  await step('los del perfil', ['Asesoría', 'Taller'], () => page.getByRole('listbox', { name: 'Servicio' }).getByRole('option').allTextContents());
  await page.getByRole('option', { name: 'Taller' }).click();
  await step('la muestra se pide con el elegido', 'Taller', async () => asked.at(-1)!);
  await capture(page, 'plantillas-servicio');
});

test('Analítica conserva cómo se clasificó el histórico y no inventa lo que nadie anotó', options, async (t) => {
  const group = (value: string, conversions: number | null): PerformanceGroup => ({ value, pieces: 1, interactions: 10, saves_shares: 10, reach: 100, conversions });
  const performance: Performance = {
    days: 30, pieces: 2, best: [], worst: [], totals: { reach: 200, saved: 20, shares: 0 }, unmeasured: 0, conversions: { total: 0, pieces: 1 }, warning: '',
    groups: { hook: [group('', null)], situation: [group('', null)], pillar: [group('Bodegas honestas', 0), group('', null)], format: [group('post', 0)], cta: [group('', null)] },
  };
  const insights: Insights = { fetchedAt: 0, username: 'squai', followers: 10, mediaCount: 0, media: [], warning: '' };
  const { page, url } = await openApp(t, [], {}, async (page, ctx) => {
    ctx.store.saveChannel('squai', 'instagram', ACCOUNT);
    await page.route('**/api/insights?*', (route) => route.fulfill({ json: { ...insights, performance } satisfies InsightsView }));
  });
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}/?vista=analitica`);
  const main = page.getByRole('main');
  const card = (title: string) => main.locator('.result-card').filter({ has: page.getByText(title, { exact: true }) });
  await step('el pilar del histórico, con su cero registrado', true, async () => /Bodegas honestas.*0 conversiones/.test((await card('Pilar').textContent()) ?? ''));
  await step('lo que no se anotó no cuenta como cero', 1, async () => ((await card('Pilar').textContent()) ?? '').match(/conversiones/g)?.length ?? 0);
  await step('una nota que nadie usó no se compara', [0, 0, 0], () => Promise.all(['Gancho', 'Situación', 'CTA'].map((title) => card(title).count())));
  await step('el canal se elige con el control de la app', [1, 0], async () => [await main.getByRole('button', { name: 'Canal: squai · instagram · squai' }).count(), await main.locator('select').count()]);
  await capture(page, 'analitica-historico');
});

test('dos marcas recorren alta, encargo, campaña, corrección, aprendizaje y resultados sin listas ni cruces', options, async (t) => {
  const agents: Record<string, (input: ExecutorInput) => unknown> = {};
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx, clock) => {
    clock.set('2026-12-28T15:00:00Z');
    for (const { id } of ctx.store.listHooks()) ctx.store.updateHook(id, { enabled: false });
    for (const [id, name] of [['acme', 'Acme'], ['beta', 'Beta']]) {
      profiles.create(ctx, { name, type: 'empresa' });
      ctx.store.saveChannel(id, 'instagram', { accountId: id, username: id, avatar: '', token: 'tok', expiresAt: null });
      ctx.workspace.profile(id).write('servicios', 'taller.md', '# Taller\n', 'archivos');
      saveLists(ctx, id, { pillars: [`Pilar de ${name}`], services: ['Taller'], hooks: [`Gancho de ${name}`] });
      const old = ctx.store.createItem({ title: `Publicada de ${name}`, format: 'post', profile_id: id, pillar: `Pilar de ${name}` }, [{ profile_id: id, network: 'instagram' }]);
      ctx.store.updatePublication(old.id, id, 'instagram', { permalink: `https://ig.test/p/${id}`, status: 'publicada' });
    }
    migrateAll(ctx);
    ctx.executor = async (input) => agents[input.agent](input);
  }, { APP_TIMEZONE: 'America/Bogota' });
  page.setDefaultTimeout(15_000);
  const produced = (input: ExecutorInput) => {
    if (input.writable) writeSlides(input.writable, [slide]);
    return { ...proposal, slides: [slide], copies: copies('Contar a mano sale caro.', `${input.profile}/instagram`), rules: [], figures: [], revision: 'Lista.', no_se_pudo: '' };
  };
  const titles = (profile: string) => ctx.store.listItems().filter(({ profile_id }) => profile_id === profile).map(({ title }) => title).sort();
  const region = (name: string) => page.getByRole('region', { name }).last();
  const say = async (text: string, tool: string, args: Record<string, unknown>) => {
    agents.coordinador = async (input) => {
      const result = await useTool(input, tool, args);
      assert.equal(result.error, undefined, JSON.stringify(result));
      return { respuesta: 'Listo.', piezas: [] };
    };
    await page.getByRole('textbox', { name: 'Mensaje' }).fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
    await page.getByRole('log', { name: 'Mensajes' }).getByText(text, { exact: true }).waitFor();
    await ctx.queue.work('chat');
    await ctx.queue.work('encargo');
  };

  // Alta, copiando la configuración de una marca.
  await page.goto(`${url}/?vista=perfiles`);
  await page.getByRole('button', { name: 'Nuevo perfil', exact: true }).click();
  await page.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Gama');
  await page.getByRole('tab', { name: 'Empresa', exact: true }).click();
  await page.getByRole('button', { name: /^Copiar configuración de:/ }).click();
  await page.getByRole('option', { name: 'Acme', exact: true }).click();
  await page.getByRole('button', { name: 'Crear perfil', exact: true }).click();
  await step('el perfil nuevo abre sin pestaña de listas', [true, 0], async () => [await page.getByRole('heading', { name: 'Gama', level: 1 }).isVisible(), await page.getByRole('tab', { name: /taxonom/i }).count()]);

  for (const [id, name, other] of [['acme', 'Acme', 'Beta'], ['beta', 'Beta', 'Acme']]) {
    await page.goto(`${url}/?vista=chat&perfil=${id}`);
    // Encargo.
    agents.planner = () => ({ aclaracion: '', idea: { title: `Idea de ${name}`, message: 'De qué trata.', format: 'post' }, motivo: 'Es lo que pediste.', referencias: [], fuentes: [] });
    await say('Dame una idea', 'encargar_idea', { encargo: 'Una idea', referencias: [] });
    await step(`${name}: la idea llega al hilo`, true, () => region(`Idea de ${name}`).isVisible());

    // Campaña: la persona marca una idea del plan y la crea.
    agents.planner = () => ({ aclaracion: '', resumen: 'Una campaña.', hipotesis: [], referencias: [], fuentes: [], desde: '2027-01-04', hasta: '2027-01-10', ideas: [{ title: `Campaña de ${name}`, message: 'De qué trata.', format: 'post', motivo: 'Porque sí.' }] });
    await say('Arma la campaña', 'encargar_plan', { encargo: 'La campaña', referencias: [] });
    const plan = region('Plan de contenido');
    await plan.getByRole('checkbox', { name: `1. Campaña de ${name}` }).click();
    await plan.getByRole('button', { name: /^Crear/ }).click();
    await step(`${name}: solo tiene lo suyo`, [`Campaña de ${name}`, `Idea de ${name}`, `Publicada de ${name}`], async () => titles(id));

    // Corrección, confirmada en su tarjeta.
    agents.productor = produced;
    const piece = ctx.store.listItems().find(({ title }) => title === `Idea de ${name}`)!;
    ctx.store.updateItem(piece.id, { service: 'Taller' });
    lifecycle.requestRun(ctx, 'produce', piece.id);
    await ctx.queue.work();
    lifecycle.approve(ctx, piece.id);
    await ctx.queue.work();
    assert.equal(ctx.store.getItem(piece.id)?.status, 'revision', ctx.store.getItem(piece.id)?.error ?? '');
    // Un ajuste pedido en el chat lo aplica quien la produjo.
    agents.productor = (input) => ({ ...produced(input), learning: `Nombra el barrio de ${name}.`, learning_scope: 'servicio' });
    await say('Hazla más corta', 'proponer_ajuste', { pieza: piece.id, indicacion: 'Más corta', laminas: [], instantes: [], version: 0, guion: '' });
    await region(`Ajustar «Idea de ${name}»`).getByRole('button', { name: 'Ajustar la pieza' }).click();
    await step(`${name}: el ajuste se encola`, 'ajustes', async () => ctx.store.getItem(piece.id)!.status);
    await ctx.queue.work();
    await step(`${name}: la corrección es otra versión`, ['revision', 2], async () => [ctx.store.getItem(piece.id)!.status, ctx.store.getItem(piece.id)!.iteration]);

    // Resultados, con la cuenta de esta marca.
    ctx.networks.instagram.insights = async () => ({ ...noInsights, fetchedAt: ctx.now().getTime(), media: [{ permalink: `https://ig.test/p/${id}`, id, caption: '', thumbnail: '', timestamp: ctx.now().toISOString(), type: 'IMAGE', likes: 7, comments: 0, reach: 100, saved: 10, shares: 0, views: null }] });
    await say('¿Cómo vamos?', 'consultar_resultados', { sugerencia: 'Repetir el tema' });
    await step(`${name}: sus resultados`, [true, false], async () => {
      const text = await region('Resultados').innerText();
      return [text.includes(`Publicada de ${name}`), text.includes(`de ${other}`)];
    });
    await page.goto(`${url}/?vista=analitica&perfil=${id}`);
    const pillar = page.locator('.result-card').filter({ has: page.getByText('Pilar', { exact: true }) });
    await step(`${name}: Analítica conserva su pilar`, [true, false], async () => {
      const text = await pillar.innerText();
      return [text.includes(`Pilar de ${name}`), /conversiones|Beta.*Acme|Acme.*Beta/s.test(text)];
    });

    // Aprendizaje: se aprueba para el servicio, y solo está en esta marca.
    await page.goto(`${url}/?vista=perfiles&perfil=${id}`);
    await page.getByRole('tab', { name: 'Aprendizajes' }).click();
    await step(`${name}: el aprendizaje espera`, `Nombra el barrio de ${name}.`, () => page.getByRole('textbox', { name: 'Aprendizaje' }).inputValue());
    await step(`${name}: con su servicio`, true, () => page.getByRole('button', { name: 'Alcance: Servicio Taller' }).isVisible());
    await page.getByRole('button', { name: 'Aprobar', exact: true }).click();
    await step(`${name}: queda activo`, ['aprobado'], async () => ctx.store.listLearnings().filter(({ profile_id }) => profile_id === id).map(({ status }) => status));
    await capture(page, `dos-marcas-${id}`);
  }
  migrateAll(ctx);
  assert.deepEqual(['squai', 'acme', 'beta', 'gama'].map((id) => lists(ctx, id)), [null, null, null, null]);
});
