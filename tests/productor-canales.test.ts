import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { type ItemEvent, type ItemView, SQUAI } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { login, proposal, setup } from './support.ts';

const MARCA = 'squai/instagram';
const JOSE = 'jose-rico/instagram';
/** Una pieza de Squai amplificada en el Instagram de José. */
const AMPLIFICADA = [
  { profile_id: 'squai', network: 'instagram' as const },
  { profile_id: 'jose-rico', network: 'instagram' as const },
];

/** Lo que responde el productor: el visual de siempre y un copy por canal. */
const answer = (copies: Record<string, string>) => ({
  ...structuredClone(proposal),
  copies: Object.entries(copies).map(([channel, copy]) => ({ channel, copy, first_comment: `Primer comentario de ${channel}` })),
});

/** Squai y el perfil de José, cada uno con su ficha marcada, y el Claude falso que guarda lo que recibe. */
function world(respond: (input: ExecutorInput, calls: number) => unknown) {
  const inputs: ExecutorInput[] = [];
  const scenario = setup(async (input) => {
    inputs.push(input);
    return respond(input, inputs.length);
  });
  const { ctx } = scenario;
  profiles.create(ctx, { name: 'José Rico', type: 'persona' });
  ctx.workspace.files('squai').write('bases', 'ficha.md', '# Ficha\n\nFicha de Squai: la marca.\n', 'archivos');
  ctx.workspace.files('jose-rico').write('bases', 'ficha.md', '# Ficha\n\nFicha de José: habla en primera persona.\n', 'archivos');
  return { ...scenario, inputs };
}

const copiesOf = (ctx: ReturnType<typeof setup>['ctx'], id: string) =>
  Object.fromEntries(ctx.store.listPublications(id).map((p) => [`${p.profile_id}/${p.network}`, [p.copy, p.first_comment]]));

/** Quién escribe: el productor de la pieza o el encargo del copy para la cuenta de José. */
const forJose = (input: ExecutorInput) => input.profile === 'jose-rico';

test('el copy para la cuenta de otro perfil lo escribe un encargo aparte, con la pieza terminada y solo los documentos de ese perfil', async () => {
  const { ctx, inputs } = world((input) =>
    forJose(input) ? answer({ [JOSE]: 'Copy de José.' }) : answer({ [MARCA]: 'Copy de la marca.', [JOSE]: 'Colado por el productor de Squai.' }));
  ctx.workspace.files('squai').write('bases', 'voz-y-tono.md', '# Voz\n\nSEÑUELO DE SQUAI.\n', 'archivos');
  ctx.workspace.files('jose-rico').write('bases', 'voz-y-tono.md', '# Voz\n\nSEÑUELO DE JOSÉ.\n', 'archivos');
  ctx.workspace.setTaxonomy({ ...ctx.workspace.taxonomy(SQUAI), ctas: ['Diagnóstico'], ctasWithWord: ['Diagnóstico'] }, 'archivos', SQUAI);
  const item = lifecycle.create(ctx, { title: 'Amplificada', format: 'carrusel', cta: 'Diagnóstico' }, AMPLIFICADA);
  await ctx.queue.work();

  assert.equal(ctx.store.getItem(item.id)?.status, 'revision', ctx.store.getItem(item.id)?.error ?? '');
  assert.deepEqual(inputs.map(({ profile }) => profile), ['squai', 'jose-rico']);
  const [own, guest] = inputs;
  assert.match(own.prompt, new RegExp(`<canal id="${MARCA}">[\\s\\S]*Ficha de Squai[\\s\\S]*</canal>`));
  assert.match(own.prompt, /# Instagram/);
  assert.match(own.prompt, /SEÑUELO DE SQUAI/);
  assert.doesNotMatch(own.prompt, /José|jose-rico/);

  assert.match(guest.prompt, new RegExp(`<canal id="${JOSE}">[\\s\\S]*Ficha de José[\\s\\S]*</canal>`));
  assert.match(guest.prompt, /SEÑUELO DE JOSÉ/);
  assert.match(guest.prompt, /# Instagram/);
  assert.doesNotMatch(guest.prompt, /SEÑUELO DE SQUAI|Ficha de Squai|bases\/perfiles\/squai/);
  // La pieza terminada: sus láminas y el texto con que sale en la cuenta de su dueño.
  assert.match(guest.prompt, /La IA no piensa por ti/);
  assert.match(guest.prompt, /Copy de la marca\./);
  const word = ctx.store.getItem(item.id)?.cta_word;
  assert.ok(word && guest.prompt.includes(`La palabra de CTA de la pieza es ${word}:`), 'la palabra que quedó en esta versión');
  assert.ok(!guest.servers?.length, 'no recibe la búsqueda de recursos del dueño');

  assert.deepEqual(copiesOf(ctx, item.id), {
    [MARCA]: ['Copy de la marca.', `Primer comentario de ${MARCA}`],
    [JOSE]: ['Copy de José.', `Primer comentario de ${JOSE}`],
  });

  // Otro copy trae otra palabra: el encargo recibe la de esta versión, no la anterior.
  lifecycle.regenerate(ctx, item.id, 'copy');
  await ctx.queue.work();
  const next = ctx.store.getItem(item.id)?.cta_word;
  assert.notEqual(next, word);
  assert.ok(forJose(inputs.at(-1)!) && inputs.at(-1)!.prompt.includes(`La palabra de CTA de la pieza es ${next}:`));
});

test('un ajuste dirigido a la cuenta de otro perfil lo hace su encargo: el revisor de la pieza no corre y lo demás no cambia', async () => {
  let adjusting = false;
  const { ctx, inputs, rendered } = world((input) =>
    forJose(input)
      ? { ...answer({ [JOSE]: adjusting ? 'José más personal.' : 'Copy de José.' }), learning: 'José cuenta lo que vivió.', learning_scope: 'global' }
      : answer({ [MARCA]: 'Copy de la marca.' }));
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const item = lifecycle.create(ctx, { title: 'Amplificada', format: 'carrusel' }, AMPLIFICADA);
  await ctx.queue.work();
  const adjust = (annotations: object[]) =>
    app.request(`/api/items/${item.id}`, { method: 'PATCH', headers, body: JSON.stringify({ status: 'ajustes', annotations }) });

  adjusting = true;
  inputs.length = 0;
  const drawn = rendered.length;
  assert.equal((await adjust([{ target: JOSE, text: 'Más personal.' }])).status, 200);
  await ctx.queue.work();
  assert.deepEqual(inputs.map(({ profile }) => profile), ['jose-rico']);
  assert.match(inputs[0].prompt, new RegExp(`- Copy de ${JOSE}: Más personal\\.`));
  assert.match(inputs[0].prompt, /Copy de José\./, 'parte del texto actual');
  assert.equal(rendered.length, drawn, 'no vuelve a renderizar');
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision', ctx.store.getItem(item.id)?.error ?? '');
  assert.deepEqual(copiesOf(ctx, item.id), {
    [MARCA]: ['Copy de la marca.', `Primer comentario de ${MARCA}`],
    [JOSE]: ['José más personal.', `Primer comentario de ${JOSE}`],
  });
  // Lo que se aprende del texto de José es de José.
  const [learning] = ctx.store.listLearnings('pendiente');
  assert.deepEqual([learning.text, learning.profile_id, learning.item_id], ['José cuenta lo que vivió.', 'jose-rico', item.id]);

  // Al revés: lo que se anota para José no le llega al revisor de Squai, y sin anotarlo el copy de José no se reescribe.
  inputs.length = 0;
  assert.equal((await adjust([{ target: MARCA, text: 'Más corto.' }])).status, 200);
  await ctx.queue.work();
  assert.deepEqual(inputs.map(({ agent, profile }) => [agent, profile]), [['revisor', 'squai']]);
  assert.doesNotMatch(inputs[0].prompt, /José|jose-rico/);
});

test('si el encargo no logra el copy de la otra cuenta, la pieza llega a revisión con el aviso y no se aprueba sin él', async () => {
  const { ctx } = world((input) => {
    if (forJose(input)) throw new Error('Claude caído');
    return answer({ [MARCA]: 'Copy de la marca.' });
  });
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const item = lifecycle.create(ctx, { title: 'Amplificada', format: 'carrusel', scheduled_at: '2030-01-01T12:00:00.000Z' }, AMPLIFICADA);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  assert.ok(ctx.store.listEvents(item.id).some((event) => event.kind === 'aviso' && /José Rico en Instagram/.test(event.detail)));
  const approve = () => app.request(`/api/items/${item.id}`, { method: 'PATCH', headers, body: JSON.stringify({ status: 'aprobada' }) });
  const refused = await approve();
  assert.equal(refused.status, 409);
  assert.match(((await refused.json()) as { error: string }).error, /Falta el copy de José Rico en Instagram/);
  lifecycle.editPublication(ctx, item.id, 'jose-rico', 'instagram', { copy: 'Lo escribió la persona.' });
  assert.equal((await approve()).status, 200);
});

test('la pieza de un perfil sin el template del formato no avanza de idea y dice por qué', async () => {
  const { ctx, inputs } = world(() => answer({ [JOSE]: 'Copy de José.' }));
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  // Squai tiene templates de carrusel; José no.
  const item = lifecycle.create(ctx, { title: 'Personal', format: 'carrusel', profile_id: 'jose-rico' }, [{ profile_id: 'jose-rico', network: 'instagram' }]);
  await ctx.queue.work();

  const view = (await (await app.request(`/api/items/${item.id}`, { headers })).json()) as ItemView & { events: ItemEvent[] };
  assert.equal(view.status, 'idea');
  assert.equal(view.missing_template, true);
  assert.deepEqual(view.allowed.runs, []);
  assert.deepEqual(inputs, []);
  assert.deepEqual(
    view.events.filter((event) => event.kind === 'aviso').map((event) => event.detail),
    ['Formato sin plantilla: el perfil jose-rico no tiene una plantilla para carrusel.'],
  );
});

test('las cifras del copy de otra cuenta se validan contra la pieza y las bases de ese perfil, no contra las del dueño', async () => {
  const { ctx, inputs } = world((input) =>
    forJose(input) ? answer({ [JOSE]: 'Llevo 9 años en esto. Grupos de hasta 15 personas. Somos 12 personas.' }) : answer({ [MARCA]: 'Somos un equipo de 12 personas.' }));
  ctx.workspace.files('jose-rico').write('bases', 'ficha.md', '# Ficha\n\nFicha de José: llevo 9 años en esto.\n', 'archivos');
  ctx.workspace.profile('squai').write('bases', 'icp.md', '# ICP\n\nSomos 12 personas. Grupos de hasta 15 personas.\n', 'archivos');
  const item = lifecycle.create(ctx, { title: 'Amplificada', format: 'carrusel', service: 'Grow' }, AMPLIFICADA);
  await ctx.queue.work();
  const guest = inputs.filter(forJose);
  assert.equal(guest.length, 2);
  // "9 años" está en la ficha de José y "12 personas" en la pieza; "15 personas" solo en las bases de Squai.
  assert.match(guest[1].prompt, /Cifras sin respaldo[^\n]*: "15 personas"\./);
  const event = ctx.store.listEvents(item.id).find((entry) => entry.kind === 'cifras');
  assert.equal(event?.detail, '15 personas');
});
