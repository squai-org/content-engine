import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { ItemEvent, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { login, proposal, setup } from './support.ts';

const MARCA = 'squai/instagram';
const JOSE = 'jose-rico/instagram';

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

test('una pieza con canales de dos perfiles recibe un copy por canal, cada uno con la ficha de su perfil', async () => {
  const { ctx, inputs } = world(() => answer({ [MARCA]: 'Copy de la marca.', [JOSE]: 'Copy de José.' }));
  const item = lifecycle.create(ctx, {
    title: 'Amplificada',
    format: 'carrusel',
    channels: [
      { profile: 'squai', network: 'instagram' },
      { profile: 'jose-rico', network: 'instagram' },
    ],
  });
  await ctx.queue.work();

  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  const [productor] = inputs;
  assert.match(productor.prompt, new RegExp(`<canal id="${MARCA}">[\\s\\S]*Ficha de Squai[\\s\\S]*</canal>`));
  assert.match(productor.prompt, new RegExp(`<canal id="${JOSE}">[\\s\\S]*Ficha de José[\\s\\S]*</canal>`));
  assert.match(productor.prompt, /# Instagram/);
  assert.deepEqual(copiesOf(ctx, item.id), {
    [MARCA]: ['Copy de la marca.', `Primer comentario de ${MARCA}`],
    [JOSE]: ['Copy de José.', `Primer comentario de ${JOSE}`],
  });
});

test('un ajuste dirigido a un canal solo cambia el copy de ese canal, en una sola revisión del visual y los copies', async () => {
  const { ctx, inputs } = world((input) =>
    input.agent === 'revisor'
      ? { ...answer({ [MARCA]: 'Marca reescrita.', [JOSE]: 'José más personal.' }), learning: '', learning_scope: 'global' }
      : answer({ [MARCA]: 'Copy de la marca.', [JOSE]: 'Copy de José.' }),
  );
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const item = lifecycle.create(ctx, {
    title: 'Amplificada',
    format: 'carrusel',
    channels: [
      { profile: 'squai', network: 'instagram' },
      { profile: 'jose-rico', network: 'instagram' },
    ],
  });
  await ctx.queue.work();

  const patched = await app.request(`/api/items/${item.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ status: 'ajustes', annotations: [{ target: JOSE, text: 'Más personal.' }] }),
  });
  assert.equal(patched.status, 200);
  await ctx.queue.work();

  const revisor = inputs.filter((input) => input.agent === 'revisor');
  assert.equal(revisor.length, 1);
  assert.match(revisor[0].prompt, new RegExp(`- Copy de ${JOSE}: Más personal\\.`));
  assert.match(revisor[0].prompt, /Copy de la marca\.[\s\S]*Copy de José\./);
  assert.equal(ctx.store.getItem(item.id)?.status, 'revision');
  assert.deepEqual(copiesOf(ctx, item.id), {
    [MARCA]: ['Copy de la marca.', `Primer comentario de ${MARCA}`],
    [JOSE]: ['José más personal.', `Primer comentario de ${JOSE}`],
  });
});

test('la pieza de un perfil sin el template del formato no avanza de idea y dice por qué', async () => {
  const { ctx, inputs } = world(() => answer({ [JOSE]: 'Copy de José.' }));
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  // Squai tiene templates de carrusel; José no.
  const item = lifecycle.create(ctx, { title: 'Personal', format: 'carrusel', profile_id: 'jose-rico', channels: [{ profile: 'jose-rico', network: 'instagram' }] });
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

test('las cifras se validan contra las bases del perfil dueño y la ficha del servicio, no contra la ficha de otro perfil', async () => {
  const { ctx, inputs } = world((_, calls) =>
    answer({ [MARCA]: calls === 1 ? 'Somos 12 personas.' : 'Somos un equipo.', [JOSE]: 'Llevo 9 años en esto. Grupos de hasta 15 personas.' }),
  );
  ctx.workspace.files('jose-rico').write('bases', 'ficha.md', '# Ficha\n\nFicha de José: llevo 9 años en esto.\n', 'archivos');
  ctx.workspace.write('bases', 'icp.md', '# ICP\n\nGrupos de hasta 15 personas.\n', 'archivos');
  const item = lifecycle.create(ctx, {
    title: 'Amplificada',
    format: 'carrusel',
    service: 'Grow',
    channels: [
      { profile: 'squai', network: 'instagram' },
      { profile: 'jose-rico', network: 'instagram' },
    ],
  });
  await ctx.queue.work();

  const productor = inputs.filter((input) => input.agent === 'productor');
  assert.equal(productor.length, 2);
  // "15 personas" está en las bases del dueño; "9 años" solo en la ficha de José y "12 personas" en ninguna.
  assert.match(productor[1].prompt, /Cifras sin respaldo[^\n]*"12 personas"/);
  assert.match(productor[1].prompt, /Cifras sin respaldo[^\n]*"9 años"/);
  assert.doesNotMatch(productor[1].prompt, /Cifras sin respaldo[^\n]*"15 personas"/);
  const event = ctx.store.listEvents(item.id).find((entry) => entry.kind === 'cifras');
  assert.equal(event?.detail, '9 años');
});
