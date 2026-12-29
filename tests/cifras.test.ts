import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { ItemEvent } from '../src/server/domain.ts';
import { activate, copies, login, produceNew, proposal, setup } from './support.ts';

const cite = (text: string, source = 'servicios/one.md') => ({ text, source });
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

test('la cifra necesita una fuente del perfil que contenga el dato completo, aunque la lámina cite algo', async () => {
  const { ctx, prompts, produce } = await scenario([{
    slides: [{ ...proposal.slides[0], body: '17 lúmenes, 8 teslas y 9 amperios', source: 'Informe' }, ...proposal.slides.slice(1)],
    figures: [
      { text: '17 lúmenes', source: 'datos.md' },
      { text: '8 teslas', source: 'datos.md' },
      { text: '9 amperios', source: 'ausente.md' },
    ],
  }]);
  ctx.workspace.profile('squai').write('bases', 'datos.md', '17 lúmenes, 18 teslas y 9 amperios', 'archivos');
  const item = await produce();
  assert.equal(prompts.length, 2);
  assert.equal(figuresEvent(item.events)?.detail, '8 teslas, 9 amperios');
});

test('las bases del perfil tampoco respaldan datos vencidos ni afirmaciones prohibidas', async () => {
  const { ctx, produce } = await scenario([{
    copy: 'Hay 17 sedes, 90 personas y 3 equipos.',
    figures: ['17 sedes', '90 personas', '3 equipos'].map((text) => cite(text, 'ficha.md')),
  }]);
  ctx.workspace.profile('squai').write('bases', 'ficha.md',
    '# Ficha\n17 sedes (vigente hasta 2020-01-01)\n## Lo que nunca se afirma\n90 personas\n## Datos\n3 equipos', 'archivos');
  assert.equal(figuresEvent((await produce()).events)?.detail, '17 sedes, 90 personas');
});

test('una declaración nueva debe coincidir con lo escrito y con el signo y la unidad de la fuente', async () => {
  const { ctx, produce } = await scenario([{
    copy: 'Son 5 MW y 20 % de variación. Cuesta 30 % menos.',
    figures: [cite('5 MW', 'datos.md'), cite('20 %', 'datos.md'), cite('30%', 'ausente.md')],
  }]);
  ctx.workspace.profile('squai').write('bases', 'datos.md', '5 mW y −20 % de variación.', 'archivos');
  assert.equal(figuresEvent((await produce()).events)?.detail, '5 MW, 20 %, 30%');
});

test('una cifra sin respaldo provoca un segundo prompt que la lista', async () => {
  const { prompts, produce } = await scenario([{ figures: [cite('20 %')], copy: 'Ahorra un 20 % del tiempo.' }, { copy: 'Ahorra tiempo.' }]);
  const item = await produce();
  assert.equal(prompts.length, 2);
  assert.doesNotMatch(prompts[0].prompt, /sin respaldo/);
  assert.match(prompts[1].prompt, /Cifras sin respaldo[^\n]*"20 %"/);
  assert.equal(item.status, 'revision');
  assert.equal(figuresEvent(item.events), undefined);
});

test('si la cifra persiste, la pieza llega a revisión con el evento de cifras sin respaldo', async () => {
  const { prompts, produce } = await scenario([
    { figures: [cite('20 %'), cite('3 veces')], copy: 'Ahorra un 20 % del tiempo.', slides: [proposal.slides[0], { ...proposal.slides[1], body: '3 veces más rápido' }, ...proposal.slides.slice(2)] },
  ]);
  const item = await produce();
  assert.equal(prompts.length, 2);
  assert.equal(item.status, 'revision');
  assert.equal(figuresEvent(item.events)?.detail, '20 %, 3 veces');
});

test('pasan sin reintento una cifra de la ficha, una de las bases y una de una lámina respaldada', async () => {
  const { app, headers, prompts, produce } = await scenario([
    {
      figures: [cite('15 personas', 'servicios/grow.md'), cite('2 veces', 'datos.md'), cite('40 %', 'datos.md')],
      copy: 'Grupos de hasta 15 personas, 2 veces por semana.',
      slides: [proposal.slides[0], { ...proposal.slides[1], body: 'Sube un 40 % la adopción.', source: 'Informe McKinsey 2025' }, ...proposal.slides.slice(2)],
    },
  ]);
  const saved = await app.request('/api/files/bases/datos.md?profile=squai', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: '# Datos\n\nLas sesiones son 2 veces por semana. Adopción del 40 %.' }),
  });
  assert.equal(saved.status, 200);
  const item = await produce();
  assert.equal(prompts.length, 1);
  assert.equal(item.status, 'revision');
  assert.equal(figuresEvent(item.events), undefined);
});

test('una cifra escrita solo en la idea de la pieza se rechaza', async () => {
  const { prompts, produce } = await scenario([{ figures: [cite('30 %', 'idea')], copy: 'Ahorra un 30 % del tiempo.' }, {}], {
    message: 'Ahorra un 30 % del tiempo.',
  });
  await produce();
  assert.equal(prompts.length, 2);
  assert.match(prompts[1].prompt, /"30 %"/);
});

test('una cifra que solo aparece en el research semanal o en otra ficha se rechaza', async () => {
  const { ctx, prompts, produce } = await scenario([{ figures: [cite('50 %', 'research/semana.md'), cite('25 personas')], copy: 'El 50 % lo usa mal. Cupo de 25 personas.' }, {}]);
  ctx.workspace.profile('squai').saveResearch('2026-01-05', '2026-01-11', 'El 50 % de las empresas usa mal la IA.');
  ctx.workspace.profile('squai').write('servicios', 'one.md', '# One\n\nCupo de 25 personas.', 'archivos');
  await produce();
  assert.equal(prompts.length, 2);
  assert.match(prompts[1].prompt, /"50 %", "25 personas"/);
});

test('lo que la ficha dice que nunca se afirma no respalda una cifra', async () => {
  const { prompts, produce } = await scenario([{ figures: [cite('20 horas'), cite('5 semanas')], copy: 'Son 20 horas en 5 semanas.' }, {}], { service: 'One' });
  await produce();
  assert.equal(prompts.length, 2);
  // "20 horas" sí está en la ficha; "5 semanas" solo aparece en lo que nunca se afirma.
  assert.match(prompts[1].prompt, /Cifras sin respaldo en la ficha del servicio ni en las bases; quítalas o usa solo las de esas fuentes: "5 semanas"\./);
});

test('un dato de la ficha con la vigencia vencida no respalda una cifra', async () => {
  const vigente = await scenario([{ figures: [cite('20%')], copy: 'Un 20% de descuento.' }, {}], { service: 'One' });
  vigente.clock.set('2026-12-30T12:00:00Z');
  await vigente.produce();
  assert.equal(vigente.prompts.length, 1);

  const vencido = await scenario([{ figures: [cite('20%')], copy: 'Un 20% de descuento.' }, {}], { service: 'One' });
  vencido.clock.set('2027-01-05T12:00:00Z');
  await vencido.produce();
  assert.equal(vencido.prompts.length, 2);
  assert.match(vencido.prompts[1].prompt, /Cifras sin respaldo.*"20%"/);
});
