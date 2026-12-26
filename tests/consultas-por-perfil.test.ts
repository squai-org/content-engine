// Ninguna consulta mezcla perfiles ni supone Squai cuando no se dice de cuál (#245, ADR-0007).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { login, proposal, setup, slide } from './support.ts';

const NOW = '2026-11-15T23:30:00Z';

/** Ana y Bruno, activos y con la misma configuración visual; cada llamada a un agente queda en `inputs`. */
async function twoProfiles() {
  const inputs: ExecutorInput[] = [];
  const { ctx, clock, instagram } = setup(async (input) => {
    inputs.push(input);
    if (input.agent !== 'planner') return { ...proposal, copies: [{ channel: /ana\/instagram|bruno\/instagram/.exec(input.prompt)?.[0], copy: 'Un texto.', first_comment: '' }], slides: [slide] };
    return { items: [{ title: 'Idea nueva', message: 'm', pillar: '', format: 'post', service: '', funnel: '', cta: '', hook: '', situation: '', scheduled_at: '2026-11-18T12:00:00-05:00', channels: [] }], research: '' };
  });
  clock.set(NOW);
  for (const name of ['Ana', 'Bruno']) {
    const { id } = profiles.create(ctx, { name, type: 'empresa', copyFrom: 'squai' });
    ctx.store.saveChannel(id, 'instagram', { accountId: id, username: id, avatar: '', token: 'tok', expiresAt: null });
  }
  const app = createApp(ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const response = await app.request(`/api${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { ctx, clock, instagram, inputs, call };
}

const piece = (ctx: Awaited<ReturnType<typeof twoProfiles>>['ctx'], profile_id: string, title: string, scheduled_at: string | null = null) =>
  lifecycle.create(ctx, { title, format: 'post', profile_id, scheduled_at }, [{ profile_id, network: 'instagram' }]);

test('el planner de un perfil no recibe títulos, fechas ni rendimiento de otro', async () => {
  const { ctx, inputs, instagram } = await twoProfiles();
  ctx.store.setPlannerProfiles(['ana', 'bruno']);
  for (const profile of ['ana', 'bruno']) {
    piece(ctx, profile, `Titulo reciente de ${profile}`, '2026-11-17T17:00:00.000Z');
  }
  // Una pieza de Ana que salió en la cuenta de Bruno no es rendimiento de Bruno.
  const amplified = piece(ctx, 'ana', 'Amplificada de ana');
  ctx.store.addPublication(amplified.id, 'bruno', 'instagram');
  ctx.store.updatePublication(amplified.id, 'bruno', 'instagram', { status: 'publicada', permalink: 'https://instagram.com/p/a', error: null }, 'bruno');
  ctx.store.setStatus(amplified.id, 'publicada', null);
  instagram.stats = { ...instagram.stats, media: [{ id: '1', permalink: 'https://instagram.com/p/a', caption: '', type: 'IMAGE', timestamp: '2026-11-14T12:00:00+0000', likes: 1, comments: 0, reach: 100, saved: 5, shares: 5, views: 0, thumbnail: '' } as never] };
  ctx.store.enqueue('plan', 'planner', null);
  while (await ctx.queue.work());

  const of = (name: string) => inputs.find(({ agent, prompt }) => agent === 'planner' && prompt.includes(`parrilla de ${name} `)) as ExecutorInput;
  for (const [own, other] of [['ana', 'bruno'], ['bruno', 'ana']]) {
    assert.equal(of(own).profile, own, 'el agente corre con su perfil');
    assert.match(of(own).prompt, new RegExp(`Titulo reciente de ${own}`));
    assert.doesNotMatch(of(own).prompt, new RegExp(`de ${other}\\b`));
  }
});

test('las palabras de CTA que no se repiten son las del perfil de la pieza', async () => {
  const { ctx, inputs } = await twoProfiles();
  for (const profile of ['ana', 'bruno']) {
    ctx.workspace.setTaxonomy({ ...ctx.workspace.taxonomy(profiles.owner(ctx, profile)), ctas: ['Lista'], ctasWithWord: ['Lista'] }, 'archivos', profiles.owner(ctx, profile));
    const { id } = piece(ctx, profile, 'Vieja', NOW);
    while (await ctx.queue.work());
    ctx.store.updateItem(id, { cta_word: `SOLO${profile.toUpperCase()}` });
  }
  lifecycle.create(ctx, { title: 'Nueva', format: 'post', profile_id: 'ana', cta: 'Lista' }, [{ profile_id: 'ana', network: 'instagram' }]);
  while (await ctx.queue.work());
  const { prompt } = inputs.find((input) => input.prompt.includes('"titulo": "Nueva"')) as ExecutorInput;
  assert.match(prompt, /No repitas[^\n]+SOLOANA/);
  assert.doesNotMatch(prompt, /SOLOBRUNO/);
});

test('el siguiente horario libre es del perfil: sus horarios y sus piezas', async () => {
  const { ctx, call } = await twoProfiles();
  const slots = (time: string) => ({ pieces: 1, slots: [{ weekday: 1, time }] });
  await call('/profiles/ana/planning', 'PUT', slots('09:00'));
  await call('/profiles/bruno/planning', 'PUT', slots('09:00'));
  const taken = piece(ctx, 'bruno', 'Ocupa el lunes', '2026-11-16T14:00:00.000Z');
  assert.equal((await call('/slots/next?profile=ana')).body.at, '2026-11-16T14:00:00.000Z', 'la pieza de Bruno no ocupa el horario de Ana');
  assert.equal((await call('/slots/next?profile=bruno')).body.at, '2026-11-23T14:00:00.000Z');
  assert.equal((await call(`/slots/next?profile=bruno&except=${taken.id}`)).body.at, '2026-11-16T14:00:00.000Z');
});

test('sin decir el perfil, una consulta de perfil se rechaza en vez de responder por Squai', async () => {
  const { call } = await twoProfiles();
  for (const path of ['/slots/next', '/insights', '/templates', '/files/bases', '/files/bases/icp.md', '/files/servicios', '/files/research', '/files/templates', '/files/informes']) {
    const { status, body } = await call(path);
    assert.equal(status, 400, path);
    assert.match(String(body.error), /perfil/, path);
  }
  assert.equal((await call('/templates/preview', 'POST', { content: '' })).status, 400);
  assert.equal((await call('/componentes/preview', 'POST', { content: '' })).status, 400);
  // Lo General no es de ningún perfil: se lee sin decir cuál.
  assert.equal((await call('/files/agents')).status, 200);
  const { body } = await call('/status');
  assert.deepEqual(Object.keys(body).sort(), ['accounts', 'paused', 'timezone']);
  assert.equal(body.accounts, 2, 'las cuentas conectadas de todos los perfiles');
});
