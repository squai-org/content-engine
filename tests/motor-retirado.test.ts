import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Item, ItemView, Spec, Status } from '../src/server/domain.ts';
import { captureInsumos } from '../src/server/insumos.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { mediaFolder } from '../src/server/media.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, copies, login, MP3, setup } from './support.ts';

const keys = (input: ExecutorInput) => Object.keys((input.schema as { properties?: object }).properties ?? {});

/** Un perfil con las skills de video instaladas, manejado por la API. */
async function world() {
  const asked: string[] = [];
  const prompts: string[] = [];
  const env = setup(async (input) => {
    const fields = keys(input);
    const kind = fields.includes('propuesta') ? 'propuesta' : fields.includes('imports') ? 'buscar' : fields.includes('aprobado') ? (input.prompt.includes('Mira los márgenes') ? 'mirar' : 'oir') : fields.includes('revision') ? 'componer' : `otro: ${input.agent} ${fields.join(',')}`;
    asked.push(kind);
    prompts.push(input.prompt);
    if (['propuesta', 'buscar', 'oir', 'mirar', 'componer'].includes(kind)) return null;
    throw new Error(`Petición inesperada: ${kind}`);
  }, {}, { voice: async (_source, target) => { writeFileSync(target, 'voz'); return 9; } });
  applyWorkspaceUpdates(env.ctx, WORKSPACE_UPDATES.filter(({ number }) => [120, 122].includes(number)));
  env.ctx.media.normalize = async (source, target) => { copyFileSync(source, target); return 12; };
  activate(env.ctx);
  const app = createApp(env.ctx);
  const cookie = await login(app);
  const call = async <T = ItemView>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const raw = body instanceof Uint8Array;
    const response = await app.request(path, {
      method,
      headers: { cookie, ...(body && !raw ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: raw ? new Uint8Array(body) : JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: (await response.json()) as T };
  };
  const get = async (id: string) => (await call('GET', `/api/items/${id}`)).body;
  const drain = async () => { while (await env.ctx.queue.work()); };
  const create = async (fields: object) => {
    const { status, body } = await call('POST', '/api/items', { title: 'Una idea', service: 'One', cta: 'Diagnóstico', profile_id: 'squai', ...fields });
    assert.equal(status, 201, JSON.stringify(body));
    return body.id;
  };
  return { ...env, asked, prompts, call, get, drain, create };
}

const FORMATS = [
  { name: 'motion sin voz', fields: { format: 'motion' }, required: ['propuesta-de-composicion', 'composicion-hyperframes', 'audio-de-la-pieza'] },
  { name: 'motion con voz', fields: { format: 'motion', voiceover: true }, upload: 'voice?name=voz.mp3', material: MP3, required: ['propuesta-de-composicion', 'composicion-hyperframes', 'audio-de-la-pieza'] },
  { name: 'reel', fields: { format: 'reel' }, upload: 'footage?name=clip.mov', material: Buffer.from('video'), required: ['propuesta-de-composicion', 'composicion-hyperframes', 'audio-de-la-pieza', 'edicion-hyperframes'] },
  { name: 'story de video', fields: { format: 'story', story_material: 'video' }, upload: 'footage?name=clip.mov', material: Buffer.from('video'), required: ['propuesta-de-composicion', 'composicion-hyperframes', 'audio-de-la-pieza', 'edicion-hyperframes'] },
];

for (const { name, fields, upload, material, required } of FORMATS) {
  test(`${name}: de la idea a la revisión solo con la propuesta y la composición en carpeta`, async () => {
    const { asked, call, get, drain, create, rendered, folderRenders } = await world();
    const id = await create(fields);
    await call('POST', `/api/items/${id}/run`, { action: 'produce' });
    await drain();
    assert.equal((await get(id)).status, 'preproduccion', (await get(id)).error ?? '');
    const approved = await call('POST', `/api/items/${id}/approve`);
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    if (upload) assert.equal((await call('POST', `/api/items/${id}/${upload}`, material)).status, 200);
    await drain();
    const item = await get(id);
    assert.equal(item.status, 'revision', item.error ?? '');
    assert.deepEqual([...new Set(asked)].sort(), ['buscar', 'componer', 'mirar', 'oir', 'propuesta']);
    assert.deepEqual([rendered.length, folderRenders.length], [0, 1]);
  });

  for (const missing of required) {
    test(`${name}: sin la skill ${missing} avisa cómo recuperarla y no produce por otra vía`, async () => {
      const { ctx, asked, call, get, drain, create, rendered } = await world();
      ctx.workspace.profile('squai').remove('skills', missing);
      const id = await create(fields);
      const refused = await call<{ error: string }>('POST', `/api/items/${id}/run`, { action: 'produce' });
      assert.equal(refused.status, 409);
      assert.ok(refused.body.error.includes(missing), refused.body.error);
      assert.match(refused.body.error, /Biblioteca/);
      await drain();
      assert.equal((await get(id)).status, 'idea');
      assert.deepEqual([asked, rendered], [[], []]);
    });
  }
}

test('con la actualización que instala la skill revertida, avisa; al volver a crearla la pieza se produce', async () => {
  const { ctx, call, get, drain, create } = await world();
  const skill = ctx.workspace.profile('squai').read('skills', 'composicion-hyperframes') as string;
  revertWorkspaceUpdate(ctx, 144);
  const id = await create({ format: 'motion' });
  assert.equal((await call('POST', `/api/items/${id}/run`, { action: 'produce' })).status, 409);
  // Biblioteca crea el archivo vacío antes de restaurar una versión: vacía sigue faltando.
  ctx.workspace.profile('squai').write('skills', 'composicion-hyperframes', '', 'archivos');
  assert.equal((await call('POST', `/api/items/${id}/run`, { action: 'produce' })).status, 409);
  ctx.workspace.profile('squai').write('skills', 'composicion-hyperframes', skill, 'archivos');
  assert.equal((await call('POST', `/api/items/${id}/run`, { action: 'produce' })).status, 200);
  await drain();
  assert.equal((await get(id)).status, 'preproduccion');
});

/** El plan que guardó el motor anterior: guion por beats, plan de edición, composición, skills elegidas y boceto. */
const oldSpec = {
  template: 'componentes.html',
  slides: [],
  script: '',
  guion: { variant: 'concepto', beats: [{ role: 'gancho', text: 'Un agente no es un chat', visual: '', characters: [], cta: '', seconds: 4 }] },
  composition: '[]',
  skills: [{ category: 'musica', option: null, mode: 'desactivado', source: 'pieza', reason: '' }],
} as unknown as Spec;

/** Una pieza que quedó a mitad del motor anterior: con su spec, aprobada con insumos que no traen las skills de video. */
async function oldPiece(patch: { status: Status; sketch?: boolean; approved?: boolean }) {
  const env = await world();
  const { ctx } = env;
  const id = await env.create({ format: 'motion' });
  // Un motion se pone a preproducir al crearlo: aquí ya pasó por ahí con el motor anterior.
  await ctx.queue.cancel(ctx.store.latestJob(id)?.id as string);
  const skills = ['propuesta-de-composicion', 'composicion-hyperframes', 'audio-de-la-pieza'].map((name) => [name, ctx.workspace.profile('squai').read('skills', name) as string]);
  for (const [name] of skills) ctx.workspace.profile('squai').remove('skills', name);
  const { hash } = captureInsumos(ctx, ctx.store.getItem(id) as Item);
  for (const [name, text] of skills) ctx.workspace.profile('squai').write('skills', name, text, 'archivos');
  const spec = patch.sketch ? ({ ...oldSpec, sketch: { id: 'hoja', scenes: [], status: 'pendiente' } } as unknown as Spec) : oldSpec;
  ctx.store.updateItem(id, { spec, ...(patch.approved === false ? {} : { approved_at: ctx.now().toISOString(), insumos: hash }) });
  ctx.store.setStatus(id, patch.status, null);
  return { ...env, id };
}

test('una pieza que esperaba su boceto se produce con la composición en carpeta y las skills de ahora', async () => {
  const { ctx, id, get, drain, asked, folderRenders } = await oldPiece({ status: 'produciendo', sketch: true });
  lifecycle.recover(ctx);
  await drain();
  const item = await get(id);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.deepEqual(asked, ['buscar', 'componer', 'oir', 'mirar']);
  assert.equal(folderRenders.length, 1);
  assert.ok(item.events?.some((event) => event.kind === 'aviso' && event.detail.includes('motor de video anterior')));
  assert.equal(item.spec?.guion?.beats[0].text, 'Un agente no es un chat');
});

test('sin las skills, la pieza que esperaba su boceto queda en error con cómo recuperarla', async () => {
  const { ctx, id, get, drain, asked } = await oldPiece({ status: 'produciendo', sketch: true });
  ctx.workspace.profile('squai').remove('skills', 'composicion-hyperframes');
  lifecycle.recover(ctx);
  await drain();
  const item = await get(id);
  assert.equal(item.status, 'error');
  assert.match(item.error ?? '', /composicion-hyperframes.*Biblioteca/);
  assert.deepEqual(asked, []);
});

test('un guion por beats en preproducción se aprueba y se compone desde su texto', async () => {
  const { id, call, get, drain, asked, prompts } = await oldPiece({ status: 'preproduccion', approved: false });
  const approved = await call('POST', `/api/items/${id}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  await drain();
  assert.equal((await get(id)).status, 'revision');
  assert.deepEqual(asked, ['buscar', 'componer', 'oir', 'mirar']);
  assert.ok(prompts[1].includes('Un agente no es un chat'));
});

/** Una pieza ya producida por el motor anterior: su versión 1 con el MP4 en medios y sin carpeta de composición. */
async function oldVideo(status: Status) {
  const env = await oldPiece({ status: 'produciendo' });
  const { ctx, id } = env;
  await lifecycle.recordVersion(ctx, ctx.store.getItem(id) as Item, {
    copies: copies('Copy anterior'), spec: oldSpec,
    render: async (files) => {
      const path = files.path(files.video);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, 'mp4 anterior');
      return [files.video];
    },
  });
  ctx.store.setStatus(id, status, null);
  return { ...env, video: () => mediaFolder(ctx.config).path((ctx.store.getItem(id) as Item).assets[0]) };
}

test('un video aprobado del motor anterior se publica con su mismo MP4, sin skills ni plantilla', async () => {
  const { ctx, id, call, get, published, folderRenders, asked } = await oldVideo('revision');
  for (const name of ['composicion-hyperframes', 'audio-de-la-pieza', 'propuesta-de-composicion']) ctx.workspace.profile('squai').remove('skills', name);
  const past = new Date(ctx.now().getTime() - 60_000).toISOString();
  const { status, body } = await call('PATCH', `/api/items/${id}`, { status: 'aprobada', scheduled_at: past });
  assert.equal(status, 200, JSON.stringify(body));
  await lifecycle.publishDue(ctx);
  assert.equal((await get(id)).status, 'publicada');
  assert.match(published[0].mediaUrls[0], /\.mp4/);
  assert.deepEqual([folderRenders, asked], [[], []]);
});

test('una versión del motor anterior se recupera copiando su MP4; si ya no está, dice por qué', async () => {
  const { ctx, id, call, get, drain, asked, video } = await oldVideo('revision');
  assert.equal((await call('POST', `/api/items/${id}/versions/1/reproduce`)).status, 200);
  await drain();
  assert.equal((await get(id)).iteration, 2);
  assert.equal(readFileSync(video(), 'utf8'), 'mp4 anterior');
  assert.deepEqual(asked, []);

  rmSync(mediaFolder(ctx.config).path(mediaFolder(ctx.config).version(id, 1).video), { force: true });
  await call('POST', `/api/items/${id}/versions/1/reproduce`);
  await drain();
  const item = await get(id);
  assert.equal(item.iteration, 2);
  assert.match(item.error ?? '', /Ya no se conserva el MP4 de la versión 1/);
});

test('regenerar el copy de un video lo escribe el productor y conserva el MP4', async () => {
  const { id, call, get, drain, asked, video, folderRenders } = await oldVideo('revision');
  assert.equal((await call('POST', `/api/items/${id}/regenerate`, { target: 'copy' })).status, 200);
  await drain();
  const item = await get(id);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(item.publications?.[0].copy, copies('Tesis directa.\n\nLista de espera en el perfil.')[0].copy);
  assert.equal(readFileSync(video(), 'utf8'), 'mp4 anterior');
  assert.deepEqual([asked, folderRenders], [['componer'], []]);
});

test('«qué no tapar» llega a quien compone sobre la grabación', async () => {
  const { call, drain, create, prompts, asked } = await world();
  const id = await create({ format: 'reel', keep_visible: 'la pantalla del laptop' });
  await call('POST', `/api/items/${id}/run`, { action: 'produce' });
  await drain();
  await call('POST', `/api/items/${id}/approve`);
  await call('POST', `/api/items/${id}/footage?name=clip.mov`, Buffer.from('video'));
  await drain();
  assert.match(prompts[asked.indexOf('componer')], /no tapar: la pantalla del laptop\./);
});

test('la automatización de aprobar el boceto que guardó una instalación anterior no se ofrece ni se dispara', async () => {
  const { ctx, call, create, drain, asked } = await world();
  ctx.store.seedHooks([{ id: 'aprobar-boceto', name: 'Aprobar boceto', trigger: 'status', status: 'produciendo', weekday: null, time: null, action: 'produce', agent: 'productor', enabled: true }]);
  const hooks = (await call<{ id: string }[]>('GET', '/api/hooks')).body.map(({ id }) => id);
  assert.ok(hooks.includes('aplicar-ajustes'));
  assert.ok(!hooks.includes('aprobar-boceto'));
  assert.equal((await call('PATCH', '/api/hooks/aprobar-boceto', { enabled: true })).status, 404);
  const id = await create({ format: 'motion' });
  await call('POST', `/api/items/${id}/run`, { action: 'produce' });
  await drain();
  await call('POST', `/api/items/${id}/approve`);
  await drain();
  assert.equal(asked.filter((kind) => kind === 'componer').length, 1);
});
