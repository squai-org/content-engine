import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import * as automations from '../src/server/automations.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, proposal, setup } from './support.ts';

// La parrilla semanal de fábrica corre los domingos a las 18:00 en America/Bogota (23:00 UTC).
const SUNDAY_BEFORE = '2026-11-15T22:59:00Z';
const SUNDAY_AT = '2026-11-15T23:00:00Z';

test('la automatización semanal se dispara una vez al llegar su hora', () => {
  const { ctx, clock } = setup(async () => proposal);
  clock.set(SUNDAY_BEFORE);
  assert.deepEqual(automations.tickWeekly(ctx), []);
  clock.set(SUNDAY_AT);
  assert.deepEqual(automations.tickWeekly(ctx).map((hook) => hook.id), ['parrilla-semanal']);
  clock.set('2026-11-15T23:30:00Z');
  assert.deepEqual(automations.tickWeekly(ctx), []);
  const jobs = ctx.store.listJobs();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].action, 'plan');
  assert.equal(jobs[0].agent, 'planner');
});

test('al entrar a un estado encola la acción con el agente de su automatización', () => {
  const { ctx } = setup(async () => proposal);
  automations.edit(ctx, 'producir-propuesta', { agent: 'revisor' });
  assert.deepEqual(automations.onStatus(ctx.store, 'idea').map((hook) => hook.action), ['produce']);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  const [job] = ctx.store.listJobs();
  assert.equal(job.action, 'produce');
  assert.equal(job.agent, 'revisor');
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'preproduccion');
});

test('apagada no se dispara sola ni elige el agente, y se dispara a mano', () => {
  const { ctx, clock } = setup(async () => proposal);
  ctx.store.updateHook('producir-propuesta', { agent: 'revisor' });
  assert.equal(automations.agentFor(ctx.store, 'produce'), 'revisor');
  for (const hook of ctx.store.listHooks()) automations.edit(ctx, hook.id, { enabled: false });
  clock.set(SUNDAY_AT);
  assert.deepEqual(automations.tickWeekly(ctx), []);
  assert.deepEqual(automations.onStatus(ctx.store, 'idea').map((hook) => hook.action), []);
  const pieza = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'idea');
  assert.equal(ctx.store.listJobs().length, 0);
  assert.equal(automations.agentFor(ctx.store, 'produce'), 'productor');
  assert.equal(automations.fire(ctx.store, 'parrilla-semanal'), true);
  assert.equal(ctx.store.listJobs()[0].agent, 'planner');
});

test('un cambio inválido a una automatización se rechaza sin tocarla', () => {
  const { ctx } = setup(async () => proposal);
  const before = ctx.store.listHooks();
  for (const [id, body, message] of [
    ['parrilla-semanal', { time: '25:00' }, /HH:MM/],
    ['parrilla-semanal', { weekday: 7 }, /día/],
    ['parrilla-semanal', { agent: 'nadie' }, /agente/],
    ['parrilla-semanal', { action: 'produce' }, /no se puede cambiar/],
    ['producir-propuesta', { time: '08:00' }, /semanal/],
    ['parrilla-semanal', { enabled: 'sí', time: '09:00' }, /enabled/],
  ] as const) {
    assert.throws(() => automations.edit(ctx, id, body), message);
  }
  assert.deepEqual(ctx.store.listHooks(), before);
  assert.equal(automations.edit(ctx, 'no-existe', { enabled: false }), null);
  assert.equal(automations.edit(ctx, 'parrilla-semanal', { weekday: 3, time: '07:30' })?.time, '07:30');
});

test('rutas para editar y disparar automatizaciones', async () => {
  const { ctx } = setup(async () => proposal);
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const patch = (id: string, body: unknown) =>
    app.request(`/api/hooks/${id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });

  const saved = await patch('parrilla-semanal', { time: '07:30', agent: 'productor' });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), ctx.store.getHook('parrilla-semanal'));
  assert.equal(ctx.store.getHook('parrilla-semanal')?.time, '07:30');
  assert.equal(ctx.store.getHook('parrilla-semanal')?.agent, 'productor');
  const rejected = await patch('parrilla-semanal', { time: '7:30pm' });
  assert.equal(rejected.status, 400);
  assert.match(((await rejected.json()) as { error: string }).error, /HH:MM/);
  assert.equal((await patch('no-existe', { enabled: false })).status, 404);

  const fired = await app.request('/api/hooks/parrilla-semanal/fire', { method: 'POST', headers });
  assert.equal(fired.status, 200);
  const [job] = ctx.store.listJobs();
  assert.equal(job.action, 'plan');
  assert.equal(job.agent, 'productor');
  const notWeekly = await app.request('/api/hooks/producir-propuesta/fire', { method: 'POST', headers });
  assert.equal(notWeekly.status, 404);
});
