import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import type { ExecutorInput as Input } from '../src/server/agents.ts';
import type { Context } from '../src/server/context.ts';
import { createApp } from '../src/server/app.ts';
import { type Item, type ItemView, SISTEMA_DE_VIDEO, SQUAI } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as sounds from '../src/server/sounds.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { musicaDeLaPieza } from '../src/server/workspace-updates/123-musica-de-la-pieza.ts';
import { login, MP3, reelProposal, setup } from './support.ts';

const events = (ctx: Context, id: string) => ctx.store.listEvents(id).map((event) => `${event.kind}: ${event.detail}`);

test('un reel con música se detiene en preproducción y no pasa a producir sin una música elegida', async () => {
  const { ctx, rendered } = setup(async () => structuredClone(reelProposal));
  const pieza = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'reel' });
  // El reel no se preproduce solo al crearse: lo pide la persona.
  lifecycle.requestRun(ctx, 'produce', pieza.id);
  await ctx.queue.work();
  const preproducida = ctx.store.getItem(pieza.id) as Item;
  assert.equal(preproducida.status, 'preproduccion');
  assert.equal(preproducida.approved_at, null);
  assert.throws(() => lifecycle.approve(ctx, pieza.id), (error: lifecycle.LifecycleError) => error.code === 409 && /música/i.test(error.message));
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'preproduccion');
  assert.equal(rendered.length, 0);
  assert.equal(await ctx.queue.work(), false);
  assert.ok(!events(ctx, pieza.id).some((event) => event.startsWith('aprobacion')));
});

/** Sube un tema a la biblioteca con su ánimo y su duración. */
async function track(ctx: Context, title: string, mood: string, duration: number) {
  const added = await sounds.addMusic(ctx, `${title}.mp3`, new Response(Buffer.concat([MP3, Buffer.from(title)])).body as ReadableStream);
  return sounds.tagMusic(ctx, added.id, { mood, duration });
}

/** Un productor que responde el guion del reel y, si se le piden temas, los que elige `pick` de la lista del prompt. */
function producer(pick: (ids: string[]) => string[], asked: Input[] = []) {
  return async (input: Input) => {
    asked.push(input);
    const properties = (input.schema as { properties?: Record<string, unknown> }).properties ?? {};
    if (!('music' in properties)) return structuredClone(reelProposal);
    const ids = ((properties.music as { items: { enum: string[] } }).items.enum);
    return { music: pick(ids) };
  };
}

test('en la preproducción el productor propone temas de la biblioteca según ánimo y duración, tantos como dice el sistema de video', async () => {
  const asked: Input[] = [];
  const { ctx } = setup(producer((ids) => ids.slice(0, 3), asked));
  sounds.saveMoods(ctx, ['Relajado', 'Enérgico']);
  const temas = [
    await track(ctx, 'Autumn Trail', 'Relajado', 77),
    await track(ctx, 'Run Fast', 'Enérgico', 40),
    await track(ctx, 'Soft Morning', 'Relajado', 35),
    await track(ctx, 'Big Drop', 'Enérgico', 120),
  ];
  const pieza = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'reel' });
  // El reel no se preproduce solo al crearse: lo pide la persona.
  lifecycle.requestRun(ctx, 'produce', pieza.id);
  await ctx.queue.work();

  const pregunta = asked.find((input) => 'music' in ((input.schema as { properties?: object }).properties ?? {}));
  assert.ok(pregunta, 'el productor no propuso música');
  assert.equal(pregunta.agent, 'productor');
  for (const tema of temas) assert.match(pregunta.prompt, new RegExp(tema.title));
  assert.match(pregunta.prompt, /Relajado/);
  assert.match(pregunta.prompt, /77 s/);
  assert.match(pregunta.prompt, /3 temas/);

  const vista = lifecycle.view(ctx, ctx.store.getItem(pieza.id) as Item);
  assert.equal(vista.status, 'preproduccion');
  assert.equal(vista.music_choices.length, 3);
  for (const choice of vista.music_choices) assert.match(choice.url, /^\/media\/_musica\//);
  assert.equal(vista.music_id, null);
  assert.ok(vista.allowed.music);
});

test('la persona marca una propuesta con check: queda como música de la pieza, en el historial, y la pieza se aprueba y produce', async () => {
  const { ctx } = setup(producer((ids) => ids.slice(0, 3)));
  sounds.saveMoods(ctx, ['Relajado']);
  for (const title of ['Uno', 'Dos', 'Tres']) await track(ctx, title, 'Relajado', 60);
  // El motion se produce sin grabación: aprobado con su música, pasa a producir.
  const pieza = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion' });
  await ctx.queue.work();
  const [, elegida] = lifecycle.view(ctx, ctx.store.getItem(pieza.id) as Item).music_choices;

  assert.throws(() => lifecycle.chooseMusic(ctx, pieza.id, 'no-existe'), (error: lifecycle.LifecycleError) => error.code === 404);
  const conMusica = lifecycle.chooseMusic(ctx, pieza.id, elegida.id);
  assert.equal(conMusica.music_id, elegida.id);
  assert.ok(events(ctx, pieza.id).includes(`musica: Música elegida: ${elegida.title}`));

  assert.equal(lifecycle.approve(ctx, pieza.id).status, 'produciendo');
  await ctx.queue.work();
  const producida = ctx.store.getItem(pieza.id) as Item;
  assert.equal(producida.status, 'revision');
  assert.equal(producida.music_id, elegida.id);
  assert.throws(() => lifecycle.chooseMusic(ctx, pieza.id, elegida.id), (error: lifecycle.LifecycleError) => error.code === 409);
});

test('con la biblioteca vacía la pieza se preproduce igual; desde la tarjeta se sube otro tema, que queda en la biblioteca y se elige', async () => {
  const asked: Input[] = [];
  const { ctx } = setup(producer(() => [], asked));
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  // El motion se produce sin grabación: aprobado con su música, pasa a producir.
  const pieza = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'motion' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(pieza.id)?.status, 'preproduccion');
  assert.ok(!asked.some((input) => 'music' in ((input.schema as { properties?: object }).properties ?? {})));

  const noAudio = await app.request(`/api/items/${pieza.id}/music?name=tema.txt`, { method: 'POST', headers, body: 'hola' });
  assert.equal(noAudio.status, 400);
  const subida = await app.request(`/api/items/${pieza.id}/music?name=${encodeURIComponent('Mi tema.mp3')}`, { method: 'POST', headers, body: MP3 });
  assert.equal(subida.status, 201);
  const vista = (await subida.json()) as ItemView;
  assert.deepEqual(vista.music_choices.map((choice) => choice.title), ['Mi tema']);
  assert.equal(vista.music_id, null);
  const [propio] = vista.music_choices;
  assert.deepEqual(sounds.music(ctx).map((tema) => tema.id), [propio.id]);

  const json = { ...headers, 'content-type': 'application/json' };
  const elegida = await app.request(`/api/items/${pieza.id}/music`, { method: 'PUT', headers: json, body: JSON.stringify({ music_id: propio.id }) });
  assert.equal(elegida.status, 200);
  assert.equal(((await elegida.json()) as ItemView).music_id, propio.id);
  const enUso = await app.request(`/api/sonidos/musica/${propio.id}`, { method: 'DELETE', headers });
  assert.equal(enUso.status, 409);
  assert.match(((await enUso.json()) as { error: string }).error, /música de/);

  const aprobada = await app.request(`/api/items/${pieza.id}/approve`, { method: 'POST', headers });
  assert.equal(aprobada.status, 200);
  await ctx.queue.work();
  const detalle = (await (await app.request(`/api/items/${pieza.id}`, { headers })).json()) as ItemView;
  assert.equal(detalle.status, 'revision');
  assert.equal(detalle.music_choices[0].id, propio.id);
  assert.ok(detalle.events?.some((event) => event.kind === 'musica' && event.detail === 'Música elegida: Mi tema'));
});

test('la actualización 123 suma la cantidad de propuestas de música al sistema de video de cada perfil y de los nuevos', () => {
  const { ctx } = setup(async () => ({}));
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana');
  const videoOf = (id: string) => join(ctx.workspace.root, `bases/perfiles/${id}/${SISTEMA_DE_VIDEO.document}`);
  const before = '---\nduracion.motion: 30 a 45\n---\n# Sistema de video\n';
  for (const id of [SQUAI.id, 'ana']) writeFileSync(videoOf(id), before);

  applyWorkspaceUpdates(ctx, [musicaDeLaPieza]);

  for (const id of [SQUAI.id, 'ana']) {
    assert.equal(ctx.workspace.profile(id).values(SISTEMA_DE_VIDEO).number('musica.propuestas'), 3);
    assert.match(readFileSync(videoOf(id), 'utf8'), /`musica\.propuestas`/);
  }
  revertWorkspaceUpdate(ctx, 123);
  assert.equal(readFileSync(videoOf('ana'), 'utf8'), before);

  ctx.store.createProfile({ id: 'luz', name: 'Luz', type: 'persona' });
  ctx.workspace.createProfile('luz');
  assert.equal(ctx.workspace.profile('luz').values(SISTEMA_DE_VIDEO).number('musica.propuestas'), 3);
});

test('cambiar a post libera la música elegida y descarta las propuestas del video', async () => {
  const { ctx } = setup(producer((ids) => ids));
  const pieza = lifecycle.create(ctx, { title: 'Qué es un agente', format: 'reel' });
  // El reel no se preproduce solo al crearse: lo pide la persona.
  lifecycle.requestRun(ctx, 'produce', pieza.id);
  await ctx.queue.work();
  const subida = await lifecycle.uploadMusic(ctx, pieza.id, 'Tema.mp3', new Response(MP3).body as ReadableStream);
  const [id] = subida.music_options;
  lifecycle.chooseMusic(ctx, pieza.id, id);
  const post = lifecycle.edit(ctx, pieza.id, { format: 'post' });
  assert.equal(post.music_id, null);
  assert.deepEqual(lifecycle.view(ctx, post).music_choices, []);
  sounds.removeMusic(ctx, id);
});
