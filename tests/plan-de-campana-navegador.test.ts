// La regresión del plan de campaña (#216) como la recorre una persona: investigar, planear, elegir ideas y cambiar la
// estrategia en un hilo. Cada paso dice lo esperado; si falla, muestra también lo observado.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import type { ExecutorInput } from '../src/server/agents.ts';
import { activate, proposal, useTool } from './support.ts';
import { closeMore, closePiece, openApp, openMore, options, step } from './web-support.ts';

/** Con `CE_CAPTURAS=<carpeta>` el recorrido deja capturas para revisar la interfaz. */
const captures = process.env.CE_CAPTURAS;
if (captures) mkdirSync(captures, { recursive: true });
const shot = (page: Page, name: string) => captures && page.screenshot({ path: join(captures, `plan-${name}.png`), fullPage: false });

const STUDY = 'https://estudios.test/inventario';
const idea = (title: string, extra: Record<string, unknown> = {}) => ({
  title, message: `Trata de ${title.toLowerCase()}.`, pillar: '', format: 'post', service: '', funnel: '', cta: '', hook: '', situation: '', scheduled_at: '', channels: [], motivo: 'Es lo que más preguntan.', ...extra,
});

test('Investigar, planear, elegir ideas y cambiar la estrategia desde el chat', options, async (t) => {
  let answer: (input: ExecutorInput) => Promise<unknown> = async () => ({});
  const { page, url, ctx } = await openApp(t, [], {}, async (_page, ctx, clock) => {
    clock.set('2026-12-26T15:00:00Z');
    activate(ctx);
    ctx.executor = (input) => (['coordinador', 'planner'].includes(input.agent) ? answer(input) : Promise.resolve(proposal));
    // Las piezas nuevas se quedan quietas: aquí importa cuántas hay.
    for (const { id } of ctx.store.listHooks()) ctx.store.updateHook(id, { enabled: false });
    ctx.workspace.profile('squai').write('bases', 'estrategia.md', '# Estrategia\n\n## Pilares\n\n- Inventario\n- Anti-humo\n', 'archivos');
    ctx.store.createItem({ title: 'Ya agendada', format: 'post', profile_id: 'squai', scheduled_at: '2026-12-29T14:00:00.000Z' });
  }, { APP_TIMEZONE: 'America/Bogota' });
  page.setDefaultTimeout(10_000);
  const card = (name: string | RegExp) => page.getByRole('region', { name }).last();
  const lines = async (name: string | RegExp) => (await card(name).innerText()).split('\n').map((line) => line.trim()).filter(Boolean);
  const pieces = () => ctx.store.listItems().filter(({ profile_id, title }) => profile_id === 'squai' && title !== 'Ya agendada').map(({ title }) => title).sort();
  const say = async (text: string, tool: string, args: Record<string, unknown>, planner: typeof answer = async () => ({})) => {
    answer = async (input) => {
      if (input.agent === 'planner') return planner(input);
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

  await page.goto(`${url}/?vista=chat&perfil=squai`);
  await say('Solo investiga cómo cuentan inventario', 'encargar_investigacion', { encargo: 'Cómo cuentan inventario', referencias: [] }, async (input) => {
    input.onEvent?.({ kind: 'tool', name: 'WebFetch', body: JSON.stringify({ url: STUDY }), call: 'lee' });
    input.onEvent?.({ kind: 'tool_result', name: '', body: 'El 40 % cuenta a mano.', call: 'lee' });
    return { aclaracion: '', resumen: 'Cuatro de cada diez **cuentan a mano**.', hipotesis: ['Quizá sea menos en ciudades grandes.'], referencias: [], fuentes: [{ url: STUDY, titulo: 'Estudio de inventario', dato: 'El 40 % cuenta a mano' }] };
  });
  await step(
    'la investigación separa lo que dice la fuente de lo supuesto y no crea piezas',
    [['Investigación', 'Lista', 'Cuatro de cada diez cuentan a mano. Ver más', 'Ver trabajo'], []],
    async () => [await lines('Investigación'), pieces()],
  );
  const findings = await openMore(card('Investigación'));
  await step('lo supuesto se dice aparte', true, async () => /Hipótesis sin fuente\s+Quizá sea menos en ciudades grandes\./.test(await findings.innerText()));
  await step('la fuente abre su página en otra pestaña y lo anuncia', [STUDY, '_blank'], async () => {
    const link = card('Investigación').getByRole('link', { name: 'Estudio de inventario (abre en otra pestaña)' });
    return [await link.getAttribute('href'), await link.getAttribute('target')];
  });
  await closeMore(findings);
  await shot(page, '01-investigacion');

  await say('Propón una semana', 'encargar_plan', { encargo: 'Del 28 de diciembre al 3 de enero', referencias: [] }, async (input) => {
    const { resultados } = await useTool(input, 'buscar', { texto: 'pilares' });
    await useTool(input, 'abrir', { id: resultados[0].id });
    return {
      aclaracion: '', resumen: 'Tres ideas sobre los pilares.', hipotesis: [], referencias: [{ id: resultados[0].id, motivo: 'Dice los pilares' }], fuentes: [], desde: '2026-12-28', hasta: '2027-01-03',
      ideas: [idea('Contar una vez', { scheduled_at: '2026-12-29T09:00:00-05:00' }), idea('Sin planillas', { format: 'texto' }), idea('El conteo del viernes', { format: 'carrusel' })],
    };
  });
  const plan = 'Plan de contenido';
  const box = (name: string) => card(plan).getByRole('checkbox', { name });
  const create = () => card(plan).getByRole('button', { name: /^Crear/ });
  await step('el plan trae sus ideas sin marcar y nada creado', [plan, 'Listo', 3, 'Crear piezas', true, []], async () => [
    ...(await lines(plan)).slice(0, 2), await card(plan).getByRole('checkbox', { checked: false }).count(), await create().innerText(), await create().isDisabled(), pieces(),
  ]);
  await step('avisa del choque con la agenda', true, async () => (await lines(plan)).some((line) => line.includes('Coincide con «Ya agendada»')));
  const reasons = await openMore(card(plan));
  await step('aparte dice qué versión de la estrategia usó', true, async () => /^Estrategia, versión \d+: Dice los pilares$/m.test(await reasons.innerText()));
  await closeMore(reasons);
  await shot(page, '02-plan-claro');

  // Con teclado: se marca con Espacio, se ve el foco y se desmarca igual.
  await box('2. Sin planillas').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await step('el foco del teclado se ve en la casilla', true, () =>
    box('2. Sin planillas').evaluate((row) => row.matches(':focus-visible') && getComputedStyle(row.firstElementChild!).transform !== 'none'),
  );
  await page.keyboard.press('Space');
  await step('marcar una cambia el botón', ['true', 'Crear 1 pieza', false], async () => [await box('2. Sin planillas').getAttribute('aria-checked'), await create().innerText(), await create().isDisabled()]);
  await page.keyboard.press('Space');
  await step('desmarcarla cancela y no crea nada', ['Crear piezas', true, []], async () => [await create().innerText(), await create().isDisabled(), pieces()]);
  await page.keyboard.press('Space');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '03-plan-oscuro');
  await page.emulateMedia({ colorScheme: 'light' });

  // Un fallo del servidor se dice en la tarjeta y conserva lo marcado.
  await page.route('**/pieces', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No se pudo crear."}' }), { times: 1 });
  await create().click();
  await step('un error se explica y deja la idea marcada', ['No se pudo crear.', 'true', []], async () => [await card(plan).getByRole('alert').innerText(), await box('2. Sin planillas').getAttribute('aria-checked'), pieces()]);

  await create().focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  const open = () => card(plan).getByRole('button', { name: 'Ver detalle de «Sin planillas»' });
  await step('solo se crea la segunda, una vez, y ya no se puede elegir', [true, 0, ['Sin planillas']], async () => [await open().isVisible(), await box('2. Sin planillas').count(), pieces()]);
  await say('Crea la segunda', 'crear_piezas', { plan: ctx.store.coordination.assignments(ctx.store.conversations.list('squai')[0].id).at(-1)!.id, ideas: [{ numero: 2, formato: '', indicacion: '' }] });
  await step('pedirla otra vez en el chat no la repite', ['Sin planillas'], async () => pieces());
  await step('nada quedó aprobado', ['idea', null], async () => {
    const created = ctx.store.listItems().find(({ title }) => title === 'Sin planillas')!;
    return [created.status, created.approved_at];
  });

  // En un teléfono y con el dedo.
  await page.setViewportSize({ width: 390, height: 844 });
  await step('sin desborde horizontal en el teléfono', true, () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  // La app pasa a una columna un instante después de que cambia la ventana.
  await step('la fila se puede tocar', true, async () => {
    const area = await box('3. El conteo del viernes').boundingBox();
    return !!area && area.x >= 0 && area.x + area.width <= 390 && area.height >= 40 && area.width >= 200;
  });
  await box('3. El conteo del viernes').click();
  await step('tocar la fila la marca', 'Crear 1 pieza', () => create().innerText());
  await shot(page, '04-telefono');
  await page.setViewportSize({ width: 1440, height: 900 });

  await open().click();
  await page.getByRole('button', { name: 'Detalles avanzados' }).click();
  await page.getByRole('button', { name: 'Origen de la idea' }).click();
  await step('la pieza dice por qué se propuso', true, () => page.getByRole('dialog').getByText('Es lo que más preguntan.').isVisible());
  await closePiece(page);

  // La estrategia: un pilar por otro. La persona ve el cambio y confirma.
  await say('Quita Anti-humo y añade Datos propios', 'proponer_cambio', { alcance: 'Todas las piezas', conflicto: '', cambios: [{ archivo: 'recursos:bases/estrategia.md', anterior: '- Anti-humo', seccion: '', instruccion: '- Datos propios', restaurar: 0 }] });
  const strategy = () => ctx.workspace.profile('squai').read('bases', 'estrategia.md');
  const change = page.getByRole('region', { name: 'Cambiar Estrategia de Squai' }).last();
  await step('el cambio se ve antes de aplicarse', [true, true], async () => [/1 cambio\s+Datos propios/.test(await change.innerText()), strategy()!.includes('Anti-humo')]);
  await change.getByRole('button').first().click();
  await step('confirmado, cambia solo ese pilar', '# Estrategia\n\n## Pilares\n\n- Inventario\n- Datos propios\n', async () => strategy()!);
  const after = await openMore(card(plan));
  await step('el plan avisa que su estrategia cambió después', true, async () => /^Estrategia, versión \d+: .*\(cambió después de usarse\)$/m.test(await after.innerText()));
});
