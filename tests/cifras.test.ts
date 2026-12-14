import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { ItemEvent } from '../src/server/domain.ts';
import { activate, copies, login, proposal, setup } from './support.ts';

type Answer = Record<string, unknown>;

/** Un productor falso que responde, en orden, cada respuesta de `answers` (la última se repite); `copy` es el del único canal. */
async function scenario(answers: Answer[], idea: Answer = {}) {
  const prompts: ExecutorInput[] = [];
  const { ctx, clock } = setup(async (input) => {
    prompts.push(input);
    const { copy, ...answer } = answers[Math.min(prompts.length - 1, answers.length - 1)];
    return { ...structuredClone(proposal), ...answer, ...(typeof copy === 'string' ? { copies: copies(copy) } : {}) };
  });
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const produce = async () => {
    activate(ctx);
    const created = await app.request('/api/items', {
      method: 'POST',
      headers,
      body: JSON.stringify({ profile_id: 'squai', title: 'Delegar bien', format: 'carrusel', service: 'Grow', ...idea }),
    });
    const { id } = (await created.json()) as { id: string };
    await ctx.queue.work();
    return (await (await app.request(`/api/items/${id}`, { headers })).json()) as {
      status: string;
      events: ItemEvent[];
    };
  };
  return { ctx, clock, app, headers, prompts, produce };
}

const figuresEvent = (events: ItemEvent[]) => events.find((event) => event.kind === 'cifras');

test('una cifra sin respaldo provoca un segundo prompt que la lista', async () => {
  const { prompts, produce } = await scenario([{ copy: 'Ahorra un 20 % del tiempo.' }, { copy: 'Ahorra tiempo.' }]);
  const item = await produce();
  assert.equal(prompts.length, 2);
  assert.doesNotMatch(prompts[0].prompt, /sin respaldo/);
  assert.match(prompts[1].prompt, /Cifras sin respaldo[^\n]*"20 %"/);
  assert.equal(item.status, 'revision');
  assert.equal(figuresEvent(item.events), undefined);
});

test('si la cifra persiste, la pieza llega a revisión con el evento de cifras sin respaldo', async () => {
  const { prompts, produce } = await scenario([
    { copy: 'Ahorra un 20 % del tiempo.', slides: [proposal.slides[0], { ...proposal.slides[1], body: '3 veces más rápido' }, ...proposal.slides.slice(2)] },
  ]);
  const item = await produce();
  assert.equal(prompts.length, 2);
  assert.equal(item.status, 'revision');
  assert.equal(figuresEvent(item.events)?.detail, '20 %, 3 veces');
});

test('pasan sin reintento una cifra de la ficha, una de las bases y una de una lámina con source', async () => {
  const { app, headers, prompts, produce } = await scenario([
    {
      copy: 'Grupos de hasta 15 personas, 2 veces por semana.',
      slides: [proposal.slides[0], { ...proposal.slides[1], body: 'Sube un 40 % la adopción.', source: 'Informe McKinsey 2025' }, ...proposal.slides.slice(2)],
    },
  ]);
  const saved = await app.request('/api/files/bases/datos.md', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: '# Datos\n\nLas sesiones son 2 veces por semana.' }),
  });
  assert.equal(saved.status, 200);
  const item = await produce();
  assert.equal(prompts.length, 1);
  assert.equal(item.status, 'revision');
  assert.equal(figuresEvent(item.events), undefined);
});

test('una cifra escrita solo en la idea de la pieza se rechaza', async () => {
  const { prompts, produce } = await scenario([{ copy: 'Ahorra un 30 % del tiempo.' }, {}], {
    message: 'Ahorra un 30 % del tiempo.',
  });
  await produce();
  assert.equal(prompts.length, 2);
  assert.match(prompts[1].prompt, /"30 %"/);
});

test('una cifra que solo aparece en el research semanal o en otra ficha se rechaza', async () => {
  const { ctx, prompts, produce } = await scenario([{ copy: 'El 50 % lo usa mal. Cupo de 25 personas.' }, {}]);
  ctx.workspace.saveResearch('2026-01-05', '2026-01-11', 'El 50 % de las empresas usa mal la IA.');
  ctx.workspace.write('servicios', 'one.md', '# One\n\nCupo de 25 personas.', 'archivos');
  await produce();
  assert.equal(prompts.length, 2);
  assert.match(prompts[1].prompt, /"50 %", "25 personas"/);
});

test('lo que la ficha dice que nunca se afirma no respalda una cifra', async () => {
  const { prompts, produce } = await scenario([{ copy: 'Son 20 horas en 5 semanas.' }, {}], { service: 'One' });
  await produce();
  assert.equal(prompts.length, 2);
  // "20 horas" sí está en la ficha; "5 semanas" solo aparece en lo que nunca se afirma.
  assert.match(prompts[1].prompt, /Cifras sin respaldo en la ficha del servicio ni en las bases; quítalas o usa solo las de esas fuentes: "5 semanas"\./);
});

test('un dato de la ficha con la vigencia vencida no respalda una cifra', async () => {
  const vigente = await scenario([{ copy: 'Un 20% de descuento.' }, {}], { service: 'One' });
  vigente.clock.set('2026-12-30T12:00:00Z');
  await vigente.produce();
  assert.equal(vigente.prompts.length, 1);

  const vencido = await scenario([{ copy: 'Un 20% de descuento.' }, {}], { service: 'One' });
  vencido.clock.set('2027-01-05T12:00:00Z');
  await vencido.produce();
  assert.equal(vencido.prompts.length, 2);
  assert.match(vencido.prompts[1].prompt, /Cifras sin respaldo.*"20%"/);
});

test('la verificación cubre el plan de edición de un reel con video grabado', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async ({ prompt, schema }) => {
    // Solo los prompts del plan de edición: el paso de ubicación no lleva cifras.
    if (!('boxes' in ((schema as { properties?: object }).properties ?? {}))) prompts.push(prompt);
    return {
      copies: copies('Tesis.'),
      template: 'video-hyperframes.html',
      script: 'Guion corregido.',
      trim: { start: 0.5, end: 15 },
      fixes: [],
      emphasis: [4],
      hook: 'Un [[agente]] te ahorra 8 horas',
      cta: 'Inscríbete',
      cta_word: 'AGENTE',
      moments: [{ word: 8, seconds: 2, kind: 'keyword', text: 'IA' }],
    };
  });
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const item = ctx.store.createItem({ title: 'Agentes', format: 'reel', service: 'One' });
  await app.request(`/api/items/${item.id}/footage?name=a.mov`, { method: 'POST', headers, body: 'video' });
  // Con video grabado la preproducción es obligatoria: el plan se revisa al preproducir y se aprueba.
  await ctx.queue.work();
  await app.request(`/api/items/${item.id}/approve`, { method: 'POST', headers });
  await ctx.queue.work();
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /Cifras sin respaldo[^\n]*"8 horas"/);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  assert.equal(ctx.store.listEvents(item.id).find((event) => event.kind === 'cifras')?.detail, '8 horas');
});
