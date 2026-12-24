import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server/app.ts';
import { freeSlotsByDay, type ItemView, SQUAI, zonedToUtc } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { parsePlace, placeHref } from '../src/web/place.ts';
import { login, proposal, reach, setup } from './support.ts';

const ZONE = 'America/Bogota';
/** Lunes 29 de marzo de 2027: la semana que sigue termina el domingo 4 de abril. */
const MONDAY = '2027-03-29T08:00:00-05:00';
const at = (date: string, time: string) => zonedToUtc(date, time, ZONE).toISOString();

async function scheduled(date: string) {
  const world = setup(async () => proposal);
  world.clock.set(MONDAY);
  const app = createApp(world.ctx);
  const cookie = await login(app);
  const piece = await reach(world.ctx, 'aprobada', { title: 'Cierre de marzo', format: 'carrusel' }, date);
  const patch = async (body: Record<string, unknown>) => {
    const response = await app.request(`/api/items/${piece.id}`, { method: 'PATCH', headers: { cookie }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as ItemView & { error?: string } };
  };
  const jobs = () => world.ctx.store.listJobs().length;
  /** Sin cuenta conectada, la publicación a la que le llega el turno pasa a esperar la reconexión. */
  const sending = () => world.ctx.store.listPublications(piece.id)[0]?.status;
  return { ...world, app, cookie, piece, patch, jobs, sending };
}

test('los huecos de una semana que cruza de mes salen por su día local, sin los ocupados ni los que ya pasaron', () => {
  const slots = [1, 3, 5].map((weekday) => ({ weekday, time: '07:00' }));
  const slotsAt = [...slots, { weekday: 1, time: '23:30' }];
  const free = freeSlotsByDay(slotsAt, [at('2027-03-31', '07:00')], new Date(MONDAY), ZONE);
  // Lunes 29: las 07:00 ya pasaron; el de las 23:30 sigue en su día aunque en UTC sea el siguiente.
  assert.deepEqual(free.get('2027-03-29'), [at('2027-03-29', '23:30')]);
  assert.equal(free.get('2027-03-31'), undefined);
  assert.deepEqual(free.get('2027-04-02'), [at('2027-04-02', '07:00')]);
});

test('reprogramar mueve la publicación, persiste y no duplica trabajos', async () => {
  const before = at('2027-03-31', '09:00');
  const after = at('2027-04-02', '18:30');
  const { ctx, app, cookie, piece, patch, jobs, sending, clock } = await scheduled(before);
  const queued = jobs();

  const moved = await patch({ scheduled_at: after, expected_scheduled_at: before });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.scheduled_at, after);
  assert.equal(moved.body.status, 'aprobada');
  // Confirmar otra vez lo mismo, con la fecha vieja a la vista, no falla ni suma nada.
  assert.equal((await patch({ scheduled_at: after, expected_scheduled_at: before })).status, 200);
  assert.equal(jobs(), queued);
  const read = await app.request(`/api/items/${piece.id}`, { headers: { cookie } });
  assert.equal(((await read.json()) as ItemView).scheduled_at, after);

  clock.set(at('2027-03-31', '10:00'));
  await lifecycle.publishDue(ctx);
  assert.equal(sending(), 'programada', 'no sale a la hora que ya no tiene');
  clock.set(at('2027-04-02', '18:31'));
  await lifecycle.publishDue(ctx);
  assert.notEqual(sending(), 'programada', 'le llega el turno a la nueva hora');
});

test('quitar la fecha cancela la publicación programada', async () => {
  const before = at('2027-03-31', '09:00');
  const { ctx, patch, sending, clock } = await scheduled(before);
  assert.equal((await patch({ scheduled_at: null, expected_scheduled_at: before })).status, 200);
  clock.set(at('2027-04-01', '09:00'));
  await lifecycle.publishDue(ctx);
  assert.equal(sending(), 'programada');
});

test('una fecha cambiada por otro lado no se pisa', async () => {
  const seen = at('2027-03-31', '09:00');
  const theirs = at('2027-04-01', '09:00');
  const { ctx, piece, patch, jobs } = await scheduled(seen);
  await patch({ scheduled_at: theirs, expected_scheduled_at: seen });
  const queued = jobs();
  const late = await patch({ scheduled_at: at('2027-04-02', '09:00'), expected_scheduled_at: seen });
  assert.equal(late.status, 409);
  assert.match(late.body.error ?? '', /La fecha cambió/);
  assert.equal(ctx.store.getItem(piece.id)?.scheduled_at, theirs);
  assert.equal(jobs(), queued);
});

test('la pieza recuerda el hilo que la pidió; las que no nacieron en uno siguen abriendo', async () => {
  const { ctx, app, cookie } = await scheduled(at('2027-03-31', '09:00'));
  const linked = lifecycle.create(ctx, { title: 'Desde el chat', profile_id: SQUAI.id, conversation_id: 'h-1', message_id: 7 });
  const old = lifecycle.create(ctx, { title: 'De antes' });
  const read = async (id: string) => (await (await app.request(`/api/items/${id}`, { headers: { cookie } })).json()) as ItemView;
  assert.deepEqual([(await read(linked.id)).conversation_id, (await read(linked.id)).message_id], ['h-1', 7]);
  assert.deepEqual([(await read(old.id)).conversation_id, (await read(old.id)).message_id], [null, null]);
});

test('la URL guarda el día consultado y el mensaje buscado', () => {
  const agenda = { view: 'calendario', profile: 'squai', day: '2027-04-01', week: true } as const;
  assert.equal(placeHref(agenda, '/v2/'), '/v2/?vista=calendario&perfil=squai&dia=2027-04-01&modo=semana');
  assert.deepEqual(parsePlace('?vista=calendario&perfil=squai&dia=2027-04-01&modo=semana'), { ...agenda, thread: undefined });
  assert.equal(parsePlace('?vista=chat&hilo=h-1&mensaje=7').message, 7);
  const broken = parsePlace('?vista=calendario&dia=2027-02-30&mensaje=x');
  assert.equal(broken.day, undefined);
  assert.equal(broken.message, undefined);
});
