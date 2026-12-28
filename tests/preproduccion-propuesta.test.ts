import assert from 'node:assert/strict';
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { ItemView } from '../src/server/domain.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { activate, copies, login, MP3, setup } from './support.ts';

const HTML = '<!doctype html><html><body><div data-composition-id="root"></div></body></html>';

/** Las partes las decide la skill: el servidor no espera unas en concreto. */
const propuesta = [
  { titulo: 'Dirección visual', texto: 'Fondo oscuro con una sola tarjeta.' },
  { titulo: 'Cómo se mueve', texto: 'Las palabras entran con la idea.' },
  { titulo: 'Intención sonora', texto: 'Música tranquila y un golpe al cierre.' },
];
/** La propuesta con el texto de una parte corregido por la persona. */
const corregida = (titulo: string, texto: string) => propuesta.map((part) => (part.titulo === titulo ? { titulo, texto } : part));
const preproduccion = {
  copies: copies('Copy de la preproducción'),
  rules: [],
  script: 'Un agente decide solo.',
  tomas: 'Un plano medio, mirando a cámara.',
  propuesta,
};
/** Lo que completa el planner de una pieza que nace de una grabación. */
const plan = {
  title: 'Qué es un agente', message: 'Un agente decide.', pillar: 'Educación', format: 'reel', service: 'One', funnel: 'TOFU',
  cta: 'Diagnóstico', hook: '', situation: '', scheduled_at: '2027-01-20T14:00:00.000Z',
  script: 'Un agente decide solo.', copies: copies('Copy del planner'), propuesta,
};

type Handler = (input: ExecutorInput) => unknown;
const keys = (input: ExecutorInput) => Object.keys((input.schema as { properties?: object }).properties ?? {});

/** Un perfil con la composición nativa y la propuesta de composición instaladas, manejado solo por la API. */
async function world(override: Handler = () => undefined) {
  const asked: { kind: string; prompt: string }[] = [];
  const env = setup(async (input) => {
    const fields = keys(input);
    const kind = input.writable ? 'componer' : fields.includes('scheduled_at') ? 'planear' : fields.includes('propuesta') ? 'preproducir'
      : 'otro';
    asked.push({ kind, prompt: input.prompt });
    const own = override(input);
    if (own !== undefined) return own;
    if (kind === 'componer') {
      writeFileSync(join(input.writable as string, 'index.html'), HTML);
      return { copies: copies('Copy final'), revision: 'Revisado.' };
    }
    return structuredClone(kind === 'planear' ? { ...plan, scheduled_at: /: (\d{4}-\d\d-\d\dT[\d:.]+Z)/.exec(input.prompt)?.[1] ?? plan.scheduled_at } : kind === 'preproducir' ? preproduccion : {});
  }, {}, {
    voice: async (_source, target) => {
      writeFileSync(target, 'voz nivelada');
      return 9;
    },
  });
  applyWorkspaceUpdates(env.ctx, WORKSPACE_UPDATES.filter(({ number }) => [120, 122, 144, 146, 147, 148].includes(number)));
  env.clock.set('2026-11-15T23:30:00Z');
  env.ctx.media.normalize = async (source, target) => {
    copyFileSync(source, target);
    return 12;
  };
  activate(env.ctx);
  const app = createApp(env.ctx);
  const cookie = await login(app);
  const call = async <T = ItemView>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const raw = Buffer.isBuffer(body) || typeof body === 'string';
    const response = await app.request(path, {
      method,
      headers: { cookie, ...(raw ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: raw ? (body as BodyInit) : JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as T };
  };
  const get = async (id: string) => (await call('GET', `/api/items/${id}`)).body;
  const drain = async () => {
    while (await env.ctx.queue.work());
  };
  const create = async (fields: object) => {
    const created = await call('POST', '/api/items', { profile_id: 'squai', title: 'Qué es un agente', service: 'One', ...fields });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    return created.body.id;
  };
  const preproduce = async (id: string) => {
    if (!(await get(id)).jobs?.length) await call('POST', `/api/items/${id}/run`, { action: 'produce' });
    await drain();
    const item = await get(id);
    assert.equal(item.status, 'preproduccion', item.error ?? '');
    return item;
  };
  const times = (kind: string) => asked.filter((entry) => entry.kind === kind).length;
  return { ...env, asked, call, get, drain, create, preproduce, times };
}

const FORMATS = [
  { name: 'motion con voz', fields: { format: 'motion', voiceover: true }, upload: (id: string) => `/api/items/${id}/voice?name=voz.mp3`, material: MP3 },
  { name: 'reel grabado', fields: { format: 'reel' }, upload: (id: string) => `/api/items/${id}/footage?name=clip.mov`, material: Buffer.from('video') },
  { name: 'story de video', fields: { format: 'story', story_material: 'video' }, upload: (id: string) => `/api/items/${id}/footage?name=clip.mov`, material: Buffer.from('video') },
];

test('motion sin voz: la propuesta se edita, se aprueba con Sonidos vacío y el productor la recibe tal como quedó', async () => {
  const { ctx, asked, call, get, drain, create, preproduce, times, rendered, folderRenders } = await world();
  const id = await create({ format: 'motion' });
  const lista = await preproduce(id);
  assert.deepEqual(lista.spec?.propuesta, propuesta);
  assert.equal(lista.spec?.tomas, preproduccion.tomas);
  assert.equal(lista.spec?.guion, undefined, 'el servidor no pide beats');
  // Preproducir no crea composición, capturas ni video, ni pide elegir skills.
  assert.equal(rendered.length + folderRenders.length, 0);
  assert.ok(!existsSync(join(ctx.config.dataDir, 'composiciones', id)));
  assert.deepEqual(asked.map(({ kind }) => kind), ['preproducir']);
  assert.equal(ctx.store.listMusic().length, 0);

  const editada = await call('PATCH', `/api/items/${id}`, {
    script: 'Guion corregido por la persona.', tomas: 'Sin tomas.', propuesta: corregida('Intención sonora', 'Solo percusión suave.'),
  });
  assert.equal(editada.status, 200);
  const aprobada = await call('POST', `/api/items/${id}/approve`);
  assert.equal(aprobada.status, 200, JSON.stringify(aprobada.body));
  assert.equal(aprobada.body.status, 'produciendo');
  await drain();

  const final = await get(id);
  assert.equal(final.status, 'revision', final.error ?? '');
  assert.equal(times('componer'), 1);
  const encargo = asked.find(({ kind }) => kind === 'componer')?.prompt ?? '';
  assert.match(encargo, /Guion corregido por la persona\./);
  assert.match(encargo, /Solo percusión suave\./);
  assert.match(encargo, /Fondo oscuro con una sola tarjeta\./);
  // Lo aprobado se sigue consultando en la pieza y la confirmación queda en el historial.
  assert.equal(final.spec?.propuesta?.[2].texto, 'Solo percusión suave.');
  assert.equal(final.events?.filter(({ kind }) => kind === 'aprobacion').length, 1);
  assert.equal(final.jobs?.length, 2);
});

test('una propuesta con otra forma se rechaza sin tocar la guardada', async () => {
  const { call, get, create, preproduce } = await world();
  const id = await create({ format: 'motion' });
  await preproduce(id);
  for (const invalid of ['texto', { visual: 'x' }, [], [{ titulo: 'Color' }], [{ titulo: 3, texto: 'x' }]]) {
    assert.equal((await call('PATCH', `/api/items/${id}`, { propuesta: invalid })).status, 400);
  }
  assert.deepEqual((await get(id)).spec?.propuesta, propuesta);
});

test('al productor que no describe la propuesta completa se le pide lo que falta', async () => {
  let first = true;
  const { asked, create, preproduce } = await world((input) => {
    if (!first || !keys(input).includes('propuesta')) return undefined;
    first = false;
    return { ...preproduccion, propuesta: corregida('Intención sonora', ' ') };
  });
  const lista = await preproduce(await create({ format: 'motion' }));
  assert.deepEqual(lista.spec?.propuesta, propuesta);
  assert.equal(asked.length, 2);
  assert.match(asked[1].prompt, /«Intención sonora»/);
});

test('una pieza de antes conserva su propuesta de cuatro partes, con el nombre que tenía cada una', async () => {
  const { ctx, get, call, create, preproduce } = await world();
  const id = await create({ format: 'motion' });
  await preproduce(id);
  const { spec } = await get(id);
  const vieja = { visual: 'Fondo claro.', animaciones: 'Entra una palabra.', recursos: '', sonido: 'Silencio.' };
  ctx.store.updateItem(id, { spec: { ...spec, propuesta: vieja } as never });
  assert.deepEqual((await get(id)).spec?.propuesta, [
    { titulo: 'Dirección visual', texto: 'Fondo claro.' },
    { titulo: 'Animaciones', texto: 'Entra una palabra.' },
    { titulo: 'Intención sonora', texto: 'Silencio.' },
  ]);
  assert.equal((await call('POST', `/api/items/${id}/approve`)).body.status, 'produciendo');
});

for (const { name, fields, upload, material } of FORMATS) {
  test(`${name} sin material: aprobar espera la grabación y subirla produce una sola vez lo aprobado`, async () => {
    const { ctx, asked, call, get, drain, create, preproduce, times } = await world();
    const id = await create(fields);
    await preproduce(id);
    await call('PATCH', `/api/items/${id}`, { script: 'Guion para grabar.', propuesta: corregida('Dirección visual', 'Plano limpio.') });
    const aprobada = await call('POST', `/api/items/${id}/approve`);
    assert.equal(aprobada.status, 200, JSON.stringify(aprobada.body));
    assert.equal(aprobada.body.status, 'esperando-material');
    assert.equal(aprobada.body.spec?.script, 'Guion para grabar.');
    assert.equal(await ctx.queue.work(), false, 'sin grabación no se produce');

    const subida = await call('POST', upload(id), material);
    assert.equal(subida.status, 200, JSON.stringify(subida.body));
    assert.equal((await get(id)).status, 'produciendo');
    await drain();
    const final = await get(id);
    assert.equal(final.status, 'revision', final.error ?? '');
    assert.equal(final.iteration, 1);
    assert.equal(final.jobs?.length, 2, 'una preproducción y una producción');
    assert.equal(times('preproducir'), 1);
    assert.equal(final.spec?.script, 'Guion para grabar.');
    assert.equal(final.spec?.propuesta?.[0].texto, 'Plano limpio.');
    const encargo = asked.find(({ kind }) => kind === 'componer' || kind === 'editar')?.prompt ?? '';
    assert.match(encargo, /Guion para grabar\./);
    assert.match(encargo, /Plano limpio\./);
    assert.deepEqual(asked.map(({ kind }) => kind).filter((kind) => kind !== 'otro'), ['preproducir', 'componer']);
    assert.equal(final.spec?.guion, undefined);
  });

  test(`${name} con material previo: subirlo no reescribe lo corregido y aprobar pasa directo a producción`, async () => {
    const { call, get, drain, create, preproduce, times } = await world();
    const id = await create(fields);
    await preproduce(id);
    await call('PATCH', `/api/items/${id}`, { script: 'Mi guion.', propuesta: corregida('Dirección visual', 'Mi dirección.') });
    assert.equal((await call('POST', upload(id), material)).status, 200);
    await drain();
    const conMaterial = await get(id);
    assert.equal(conMaterial.status, 'preproduccion');
    assert.equal(conMaterial.spec?.script, 'Mi guion.');
    assert.equal(conMaterial.spec?.propuesta?.[0].texto, 'Mi dirección.');
    assert.equal(times('preproducir'), 1);

    assert.equal((await call('POST', `/api/items/${id}/approve`)).body.status, 'produciendo');
    assert.equal((await call('POST', `/api/items/${id}/approve`)).status, 409, 'aprobar dos veces no duplica');
    await drain();
    const final = await get(id);
    assert.equal(final.status, 'revision', final.error ?? '');
    assert.equal(final.jobs?.length, 2);
    assert.ok(!final.events?.some(({ detail }) => detail.includes('esperando-material')));
  });

  test(`${name} con el material antes de preproducir: la propuesta parte de la grabación`, async () => {
    const { ctx, asked, call, get, create, preproduce } = await world();
    const id = await create(fields);
    await call('POST', upload(id), material);
    await preproduce(id);
    assert.match(asked.find(({ kind }) => kind === 'preproducir')?.prompt ?? '', /inteligencia/, 'recibe lo que se dijo');
    assert.equal((await call('POST', `/api/items/${id}/approve`)).body.status, 'produciendo');
    assert.equal(ctx.store.listItemJobs(id).filter(({ status }) => status === 'queued').length, 1);
    assert.equal((await get(id)).status, 'produciendo');
  });

  test(`${name}: cambiar la grabación antes de producir conserva la aprobación y deja un solo encargo`, async () => {
    const { ctx, call, get, drain, create, preproduce, times } = await world();
    const id = await create(fields);
    await preproduce(id);
    await call('POST', `/api/items/${id}/approve`);
    await call('POST', upload(id), material);
    await call('POST', upload(id), material);
    assert.equal(ctx.store.listItemJobs(id).filter(({ status }) => status === 'queued').length, 1);
    await drain();
    const final = await get(id);
    assert.equal(final.status, 'revision', final.error ?? '');
    assert.equal(final.iteration, 1);
    assert.equal(times('preproducir'), 1);
    assert.deepEqual(final.spec?.propuesta, propuesta);
  });
}

test('iniciar desde una grabación trae guion y propuesta; lo corregido llega a la producción', async () => {
  const { asked, call, get, drain } = await world();
  const creada = await call('POST', '/api/items/from-video?name=clip.mov&profile=squai&channels=squai/instagram', Buffer.from('video'));
  assert.equal(creada.status, 201, JSON.stringify(creada.body));
  await drain();
  const { id } = creada.body;
  const lista = await get(id);
  assert.equal(lista.status, 'preproduccion', lista.error ?? '');
  assert.deepEqual(lista.spec?.propuesta, propuesta);
  assert.deepEqual(asked.map(({ kind }) => kind), ['planear']);

  await call('PATCH', `/api/items/${id}`, { propuesta: corregida('Cómo se mueve', 'Un solo acercamiento.') });
  assert.equal((await call('POST', `/api/items/${id}/approve`)).body.status, 'produciendo');
  await drain();
  const final = await get(id);
  assert.equal(final.status, 'revision', final.error ?? '');
  assert.equal(final.spec?.propuesta?.[1].texto, 'Un solo acercamiento.');
  assert.deepEqual(final.jobs?.map(({ action }) => action).sort(), ['plan', 'produce']);
});

test('reintentar una pieza que nació de una grabación y falló vuelve a completarla, sin otra pieza', async () => {
  let failures = 0;
  const { ctx, call, get, drain, clock } = await world((input) => {
    if (!keys(input).includes('scheduled_at') || failures >= 3) return undefined;
    failures += 1;
    throw new Error('Claude no respondió');
  });
  const { id } = (await call('POST', '/api/items/from-video?name=clip.mov&profile=squai&channels=squai/instagram', Buffer.from('video'))).body;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await drain();
    clock.advance(60 * 60000);
  }
  assert.equal((await get(id)).status, 'error');
  assert.equal((await call('POST', `/api/items/${id}/run`, { action: 'produce' })).status, 200);
  await drain();
  const lista = await get(id);
  assert.equal(lista.status, 'preproduccion', lista.error ?? '');
  assert.equal(lista.title, plan.title);
  assert.deepEqual(lista.spec?.propuesta, propuesta);
  assert.equal(ctx.store.listItems({}).length, 1);
});

test('una producción que falla se reintenta con lo aprobado, sin preproducir ni aprobar de nuevo', async () => {
  let broken = true;
  const { call, get, drain, create, preproduce, times, failRender } = await world();
  failRender(() => (broken ? 'Error: falta el timeline' : null));
  const id = await create({ format: 'motion' });
  await preproduce(id);
  await call('PATCH', `/api/items/${id}`, { script: 'Guion corregido.' });
  await call('POST', `/api/items/${id}/approve`);
  await drain();
  assert.equal((await get(id)).status, 'error');
  broken = false;
  assert.equal((await call('POST', `/api/items/${id}/run`, { action: 'produce' })).status, 200);
  await drain();
  const final = await get(id);
  assert.equal(final.status, 'revision', final.error ?? '');
  assert.equal(final.spec?.script, 'Guion corregido.');
  assert.equal(times('preproducir'), 1);
  assert.equal(final.events?.filter(({ kind }) => kind === 'aprobacion').length, 1);
});

test('escribir de nuevo la preproducción parte del guion y la propuesta corregidos', async () => {
  const { asked, call, create, preproduce, drain } = await world();
  const id = await create({ format: 'reel' });
  await preproduce(id);
  await call('PATCH', `/api/items/${id}`, { script: 'Guion corregido.', propuesta: corregida('Dirección visual', 'Mi dirección.') });
  await call('POST', `/api/items/${id}/run`, { action: 'produce' });
  await drain();
  const [, segunda] = asked.filter(({ kind }) => kind === 'preproducir');
  assert.match(segunda.prompt, /Guion corregido\./);
  assert.match(segunda.prompt, /Mi dirección\./);
});
