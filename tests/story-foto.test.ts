import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Context } from '../src/server/context.ts';
import { type Face, hasBackdrop, type Item, type ItemView, materialNeed, missingMaterial, storyMaterial } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import type { MediaTools } from '../src/server/render.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { copies, login, setup } from './support.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('imagen')]);

/** Lo que escribe el productor en la preproducción de una story de foto: una lámina, sin plantilla. */
const storyProposal = {
  copies: copies('Una foto del equipo.\n\nEscríbenos.'),
  cta_word: 'EQUIPO',
  template: '',
  slides: [{ kicker: '', title: 'Así trabajamos en [[equipo]]', body: 'Sin humo.' }],
  script: '',
};

/** Una cara en el centro de la foto, con sus 6 puntos: ojos, nariz y boca entre y 800 y 1000. */
const FACE: Face = {
  box: { x: 400, y: 750, w: 280, h: 300 },
  points: [
    { x: 480, y: 820 },
    { x: 600, y: 820 },
    { x: 540, y: 900 },
    { x: 540, y: 980 },
    { x: 410, y: 850 },
    { x: 670, y: 850 },
  ],
};

const GOOD_BOX = { x: 100, y: 1100, w: 880, h: 400 };

type Answer = (input: ExecutorInput) => object;

/** Una story con su app: el productor responde la preproducción y, al ubicar el texto, `place`. */
async function storyWorld(place: Answer = () => ({ seen: true, box: GOOD_BOX, tone: 'claro', problems: '' }), faces: Face[] = []) {
  const placements: ExecutorInput[] = [];
  const prompts: ExecutorInput[] = [];
  const frames: MediaTools['frames'] = async (_video, instants, folder) =>
    instants.map((instant, index) => ({ ...instant, path: join(folder, `${index + 1}-${instant.element}.jpg`), faces }));
  const world = setup(
    async (input) => {
      const properties = (input.schema as { properties?: object }).properties ?? {};
      if ('box' in properties) {
        placements.push(input);
        return place(input);
      }
      prompts.push(input);
      return structuredClone(storyProposal);
    },
    {},
    { frames },
  );
  const app = createApp(world.ctx);
  const headers = { cookie: await login(app) };
  const upload = (id: string, name = 'foto.png') => app.request(`/api/items/${id}/photo?name=${name}`, { method: 'POST', headers, body: PNG });
  const patch = (id: string, body: object) =>
    app.request(`/api/items/${id}`, { method: 'PATCH', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { ...world, app, upload, patch, placements, prompts };
}

/** Crea la story y la preproduce como la persona: queda en preproducción con su texto. */
async function preproduced(ctx: Context): Promise<Item> {
  const story = lifecycle.create(ctx, { title: 'El equipo', format: 'story', service: 'One' });
  lifecycle.requestRun(ctx, 'produce', story.id);
  await ctx.queue.work();
  return ctx.store.getItem(story.id) as Item;
}

test('la story de foto se preproduce sin plantilla ni música, espera la foto y se produce con el texto sobre ella', async () => {
  const { ctx, upload, rendered, placements, prompts } = await storyWorld();
  const story = lifecycle.create(ctx, { title: 'El equipo', format: 'story', service: 'One' });
  // Como el reel, la story que espera material no se preproduce sola al crearse.
  assert.equal(ctx.store.getItem(story.id)?.status, 'idea');
  assert.equal(storyMaterial(story), 'foto');
  assert.equal(materialNeed(story), 'foto');

  lifecycle.requestRun(ctx, 'produce', story.id);
  await ctx.queue.work();
  const pre = ctx.store.getItem(story.id) as Item;
  assert.equal(pre.status, 'preproduccion', 'la story de foto se aprueba a mano');
  assert.deepEqual(pre.music_options, []);
  assert.equal(pre.spec?.slides.length, 1);
  assert.equal(rendered.length, 0, 'la preproducción no renderiza');
  assert.doesNotMatch(prompts[0].prompt, /Templates disponibles/);
  assert.match(prompts[0].prompt, /Story de foto/);

  // Sin foto, aprobar la deja esperando material; no pide música.
  assert.equal(lifecycle.approve(ctx, story.id).status, 'esperando-material');
  assert.deepEqual(ctx.store.listJobs().filter((job) => job.status === 'queued'), []);

  // La foto que esperaba encola la producción.
  const uploaded = (await (await upload(story.id)).json()) as ItemView;
  assert.equal(uploaded.status, 'produciendo');
  await ctx.queue.work();

  const produced = ctx.store.getItem(story.id) as Item;
  assert.equal(produced.status, 'revision');
  assert.equal(produced.iteration, 1);
  assert.equal(produced.spec?.template, '');
  assert.deepEqual(produced.spec?.slides[0].box, GOOD_BOX);
  assert.equal(produced.spec?.slides[0].tone, 'claro');
  assert.equal(produced.assets.length, 1);
  // Se mira la foto sola para ubicar el texto y luego se renderiza la story con el texto encima, a 1080×1920.
  assert.equal(rendered.length, 2);
  const photo = `data:image/png;base64,${PNG.toString('base64')}`;
  assert.ok(rendered[0].html.includes(photo));
  assert.doesNotMatch(rendered[0].html, /equipo/);
  assert.ok(rendered[1].html.includes(photo));
  assert.match(rendered[1].html, /<mark>equipo<\/mark>/);
  assert.match(rendered[1].html, /left:100px;top:1100px;width:880px;height:400px/);
  assert.deepEqual([rendered[1].width, rendered[1].height], [1080, 1920]);
  // El productor recibe las zonas seguras del sistema de video del perfil.
  assert.equal(placements.length, 1);
  assert.match(placements[0].prompt, /x ≥ 60, x \+ w ≤ 1020, y ≥ 250, y \+ h ≤ 1580/);
  assert.match(placements[0].prompt, /diseno-pieza/);
  assert.ok(ctx.store.listEvents(story.id).some((event) => event.kind === 'ubicacion'));
});

test('con la foto ya subida, aprobar la story la produce sin esperar', async () => {
  const { ctx, upload } = await storyWorld();
  const pre = await preproduced(ctx);
  assert.equal((await upload(pre.id)).status, 200);
  assert.equal(ctx.store.getItem(pre.id)?.status, 'preproduccion');
  assert.equal(lifecycle.approve(ctx, pre.id).status, 'produciendo');
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(pre.id)?.status, 'revision');
});

test('cambiar la foto de una story ya producida la recompone con el mismo texto sobre la foto nueva', async () => {
  const { ctx, upload, placements, rendered } = await storyWorld();
  const pre = await preproduced(ctx);
  lifecycle.approve(ctx, pre.id);
  await upload(pre.id);
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(pre.id)?.status, 'revision');

  assert.equal((await upload(pre.id)).status, 200);
  assert.equal(ctx.store.getItem(pre.id)?.status, 'ajustes');
  await ctx.queue.work();
  const revised = ctx.store.getItem(pre.id) as Item;
  assert.equal(revised.status, 'revision');
  assert.equal(revised.iteration, 2);
  assert.equal(revised.spec?.slides[0].title, 'Así trabajamos en [[equipo]]');
  assert.equal(placements.length, 2, 'el texto se ubica de nuevo sobre la foto nueva');
  assert.match(rendered[rendered.length - 1].html, /<mark>equipo<\/mark>/);
});

test('la ubicación que tapa un rostro o sale de la zona segura se pide de nuevo con los motivos', async () => {
  const answers = [{ seen: true, box: { x: 100, y: 100, w: 880, h: 900 }, tone: 'oscuro', problems: '' }, { seen: true, box: GOOD_BOX, tone: 'oscuro', problems: '' }];
  const { ctx, upload, placements, rendered } = await storyWorld(() => answers[Math.min(placements.length - 1, 1)], [FACE]);
  const pre = await preproduced(ctx);
  lifecycle.approve(ctx, pre.id);
  await upload(pre.id);
  await ctx.queue.work();

  assert.equal(placements.length, 2);
  assert.match(placements[0].prompt, /1 cara/);
  assert.match(placements[1].prompt, /sale de las zonas seguras de la story/);
  assert.match(placements[1].prompt, /tapa ojos, nariz y boca de una cara/);
  const produced = ctx.store.getItem(pre.id) as Item;
  assert.deepEqual(produced.spec?.slides[0].box, GOOD_BOX);
  assert.equal(produced.spec?.slides[0].tone, 'oscuro');
  assert.match(rendered[1].html, /rgba\(255,255,255,0\.82\)/);
});

test('si el productor no ve la foto, el texto va arriba en la zona segura y queda el aviso', async () => {
  const { ctx, upload } = await storyWorld(() => ({ seen: false, box: GOOD_BOX, tone: 'claro', problems: '' }));
  const pre = await preproduced(ctx);
  lifecycle.approve(ctx, pre.id);
  await upload(pre.id);
  await ctx.queue.work();
  const produced = ctx.store.getItem(pre.id) as Item;
  assert.equal(produced.status, 'revision');
  assert.deepEqual(produced.spec?.slides[0].box, { x: 60, y: 250, w: 960, h: 420 });
  assert.ok(ctx.store.listEvents(pre.id).some((event) => event.kind === 'aviso' && /Ubicación pendiente: el agente no pudo ver la foto/.test(event.detail)));
});

test('la foto de fondo deja de ser exclusiva del post: la story de foto la acepta, el carrusel no', async () => {
  const { ctx, upload, patch } = await storyWorld();
  const story = ctx.store.createItem({ title: 'Story', format: 'story' });
  const carrusel = ctx.store.createItem({ title: 'Carrusel', format: 'carrusel' });
  const response = await upload(story.id);
  assert.equal(response.status, 200);
  const view = (await response.json()) as ItemView;
  assert.equal(view.footage, `${story.id}/material-foto.png`);
  assert.equal(view.allowed.footage, true);
  assert.equal(hasBackdrop(view), true);
  assert.equal(missingMaterial(view), false);
  assert.equal((await upload(carrusel.id)).status, 400);

  // El selector de la story (foto o video) es uno solo: con video, la foto ya no es su material.
  const chosen = (await (await patch(story.id, { story_material: 'video' })).json()) as ItemView;
  assert.equal(chosen.story_material, 'video');
  assert.equal(storyMaterial(chosen), 'video');
  assert.equal(hasBackdrop(chosen), false);
  assert.equal(materialNeed({ format: 'post', footage: '' }), null);
  assert.equal(storyMaterial({ format: 'post', footage: '' }), null);
});

test('la story de foto no exige plantilla: sin story.html se preproduce igual y no figura entre los formatos sin plantilla', async () => {
  const { ctx } = await storyWorld();
  ctx.workspace.remove('templates', 'story.html');
  assert.ok(!ctx.workspace.profile('squai').missingTemplates().some((need) => need.format === 'story'));
  const pre = await preproduced(ctx);
  assert.equal(pre.status, 'preproduccion');
  assert.equal(lifecycle.view(ctx, pre).missing_template, false);
});

test('la actualización 134 agrega las zonas seguras de la story y el paso nuevo de diseno-pieza, y se revierte', () => {
  const { ctx } = setup(async () => null);
  const video = join(ctx.workspace.root, 'bases/perfiles/squai/sistema-de-video.md');
  const skill = join(ctx.workspace.root, '.claude/skills/diseno-pieza/SKILL.md');
  writeFileSync(video, readFileSync(video, 'utf8').replace(/^story\.zona_segura\..*\r?\n/gm, ''));
  const before = { video: readFileSync(video, 'utf8'), skill: readFileSync(skill, 'utf8') };
  assert.doesNotMatch(before.video, /story\.zona_segura/);

  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter((update) => update.number === 134));
  const after = readFileSync(video, 'utf8');
  assert.match(after, /story\.zona_segura\.arriba: 250\n/);
  assert.match(after, /story\.zona_segura\.abajo: 340\n/);
  assert.match(after, /story\.zona_segura\.lados: 60\n/);
  const step = readFileSync(skill, 'utf8');
  assert.ok(step.startsWith(before.skill.replace(/\r\n/g, '\n').trimEnd()));
  assert.match(step, /## Story de foto/);
  assert.match(step, /Contraste/);
  assert.match(step, /story\.zona_segura\.arriba/);
  assert.match(step, /rostros/);

  revertWorkspaceUpdate(ctx, 134);
  assert.equal(readFileSync(video, 'utf8'), before.video);
  assert.equal(readFileSync(skill, 'utf8'), before.skill);
});
