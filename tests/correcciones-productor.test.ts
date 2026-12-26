import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Item, Spec } from '../src/server/domain.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { mediaFolder } from '../src/server/media.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { copies, login, reelProposal, setup } from './support.ts';

// Correcciones y aprendizajes del productor (#190), probados por la API como los usa la persona.

const html = (scene: string) =>
  `<!doctype html><html><head></head><body><div data-composition-id="root">${scene}</div></body></html>`;

type Answer = { copies: { channel: string; copy: string; first_comment: string }[]; revision: string; learning?: string; learning_scope?: string };

/** Un perfil con la composición nativa y un productor falso: `write` decide qué escribe y qué responde en cada turno. */
function producerSetup(write: (input: ExecutorInput, turn: number) => Answer) {
  const productor: ExecutorInput[] = [];
  /** Los encargos del copy para la cuenta de otro perfil. */
  const guests: ExecutorInput[] = [];
  const env = setup(async (input) => {
    // El productor es quien entrega `revision` sin escuchar el MP4; lo demás recibe la respuesta de siempre.
    if (input.profile !== 'squai') {
      guests.push(input);
      return { copies: [{ channel: 'ana/linkedin', copy: `Ana v${guests.length}`, first_comment: '' }] };
    }
    const asked = (input.schema as { properties?: object }).properties ?? {};
    if ('aprobado' in asked || !('revision' in asked)) return 'propuesta' in asked ? reelProposal : {};
    productor.push(input);
    return write(input, productor.length);
  });
  applyWorkspaceUpdates(env.ctx, WORKSPACE_UPDATES.filter((update) => update.number === 144));
  return { ...env, productor, guests };
}

const compose = (input: ExecutorInput, scene: string) => {
  if (input.writable) writeFileSync(join(input.writable, 'index.html'), html(scene));
};

async function api(app: ReturnType<typeof createApp>, cookie: string, method: string, path: string, body?: unknown) {
  const response = await app.request(path, { method, headers: { cookie }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function inReview(env: ReturnType<typeof producerSetup>) {
  const { ctx } = env;
  const app = createApp(ctx);
  const cookie = await login(app);
  const created = lifecycle.create(ctx, { title: 'Una idea', format: 'motion', service: 'One', cta: 'Diagnóstico' });
  await ctx.queue.work();
  lifecycle.approve(ctx, created.id);
  await ctx.queue.work();
  const item = ctx.store.getItem(created.id) as Item;
  assert.equal(item.status, 'revision', item.error ?? '');
  return { app, cookie, item };
}

/** Pide ajustes con estas anotaciones por la API y deja trabajar la cola. */
async function askChanges(env: ReturnType<typeof producerSetup>, app: ReturnType<typeof createApp>, cookie: string, id: string, annotations: unknown[]) {
  const response = await api(app, cookie, 'PATCH', `/api/items/${id}`, { status: 'ajustes', annotations });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  await env.ctx.queue.work();
  return env.ctx.store.getItem(id) as Item;
}

test('una anotación sobre un instante del MP4 llega al mismo productor, que entrega otra versión sin animador ni revisor', async () => {
  const env = producerSetup((input, turn) => {
    compose(input, turn === 1 ? 'Cierre rápido' : 'Cierre lento');
    return { copies: copies('Copy'), revision: 'Revisé el cierre.' };
  });
  const { app, cookie, item } = await inReview(env);
  const revised = await askChanges(env, app, cookie, item.id, [{ target: 'general', at: 3.5, text: 'Aquí el texto se corta' }]);
  assert.equal(revised.status, 'revision', revised.error ?? '');
  assert.equal(revised.iteration, 2);
  // El historial de la pieza conserva la anotación con su instante.
  const asked = env.ctx.store.listEvents(item.id).filter((event) => event.kind === 'ajustes').map((event) => event.detail);
  assert.ok(asked.some((detail) => /0:03\.5/.test(detail) && /Aquí el texto se corta/.test(detail)), asked.join('\n'));
  // Un solo agente en todo el camino: el mismo productor compone y corrige.
  assert.equal(env.productor.length, 2);
  assert.equal(new Set(env.productor.map((input) => input.agent)).size, 1);
  assert.match(env.productor[1].prompt, /0:03\.5/);
  assert.match(env.productor[1].prompt, /Aquí el texto se corta/);
  // Un instante inválido no se acepta.
  const invalid = await api(app, cookie, 'PATCH', `/api/items/${item.id}`, { annotations: [{ target: 'general', at: -1, text: 'x' }] });
  assert.equal(invalid.status, 400);
});

const ANA = { accountId: '2', username: 'ana.funda', avatar: '', token: 'tok-ana', expiresAt: null };

/** El copy de cada canal que entrega el productor, con `tag` para distinguir versiones. */
const bothChannels = (tag: string) => [
  { channel: 'squai/instagram', copy: `Instagram ${tag}`, first_comment: '' },
  { channel: 'ana/linkedin', copy: `LinkedIn ${tag}`, first_comment: '' },
];

test('una corrección solo del copy de un destino conserva el MP4 y el copy de los demás destinos', async () => {
  const env = producerSetup((input, turn) => {
    compose(input, `Escena ${turn}`);
    return { copies: bothChannels(`v${turn}`), revision: 'ok' };
  });
  profiles.create(env.ctx, { name: 'Ana', type: 'persona' });
  env.ctx.store.saveChannel('ana', 'linkedin', ANA);
  const { app, cookie, item } = await inReview(env);
  lifecycle.activateChannel(env.ctx, item.id, 'ana', 'linkedin');
  // La primera versión todavía no tenía el canal de Ana: se lo pide como corrección de su copy.
  const renders = env.folderRenders.length;
  const composed = env.productor.length;
  const revised = await askChanges(env, app, cookie, item.id, [{ target: 'ana/linkedin', text: 'Más corto' }]);
  assert.equal(revised.status, 'revision', revised.error ?? '');
  assert.equal(revised.iteration, 2);
  // Ni composición ni render: el MP4 de la versión anterior sigue siendo el de la pieza.
  assert.equal(env.folderRenders.length, renders);
  assert.deepEqual(revised.assets, item.assets);
  // Es la cuenta de Ana: lo escribe el mismo productor, con los documentos de Ana y sin tocar la composición.
  assert.equal(env.productor.length, composed);
  assert.deepEqual(env.guests.map(({ agent, profile, writable }) => [agent, profile, writable]), [[env.productor[0].agent, 'ana', undefined]]);
  const copyOf = (network: string) => env.ctx.store.listPublications(item.id).find((entry) => entry.network === network)?.copy;
  assert.equal(copyOf('instagram'), 'Instagram v1');
  assert.equal(copyOf('linkedin'), 'Ana v1');
});

const GUION = 'Un agente no es un chat';

/** Una pieza de antes de la composición nativa: solo su MP4, sin carpeta del productor. */
function makeLegacy(env: ReturnType<typeof producerSetup>, item: Item): string {
  const { ctx } = env;
  compositionFolder(ctx.config).remove(item.id);
  const asset = `${item.id}/antiguo.mp4`;
  const media = mediaFolder(ctx.config);
  mkdirSync(dirname(media.path(asset)), { recursive: true });
  writeFileSync(media.path(asset), 'mp4 antiguo');
  const guion = { variant: 'concepto', beats: [{ role: 'gancho', text: GUION, visual: '', characters: [], cta: '', seconds: 4 }] };
  ctx.store.updateItem(item.id, { assets: [asset], spec: { template: 'componentes.html', slides: [], script: '', guion } as unknown as Spec });
  return asset;
}

test('en una pieza antigua, corregir el copy conserva su MP4 y ajustar lo audiovisual crea una composición nativa desde el guion', async () => {
  const env = producerSetup((input, turn) => {
    compose(input, `Escena ${turn}`);
    return { copies: copies(`Copy v${turn}`), revision: 'ok' };
  });
  const { app, cookie, item } = await inReview(env);
  const asset = makeLegacy(env, item);
  const copyFixed = await askChanges(env, app, cookie, item.id, [{ target: 'copy', text: 'Otra pregunta al final' }]);
  assert.equal(copyFixed.status, 'revision', copyFixed.error ?? '');
  assert.deepEqual(copyFixed.assets, [asset]);
  assert.equal(env.ctx.store.listPublications(item.id)[0].copy, 'Copy v2');

  const renders = env.folderRenders.length;
  const recomposed = await askChanges(env, app, cookie, item.id, [{ target: 'general', at: 1, text: 'Más aire al principio' }]);
  assert.equal(recomposed.status, 'revision', recomposed.error ?? '');
  assert.equal(env.folderRenders.length, renders + 1);
  assert.notDeepEqual(recomposed.assets, [asset]);
  // El productor parte del guion aprobado y de una carpeta nueva, sin el MP4 antiguo como fuente.
  const last = env.productor.at(-1) as ExecutorInput;
  assert.ok(last.prompt.includes(GUION));
  const delivery = (await api(app, cookie, 'GET', `/api/items/${item.id}/composicion`)).body as { files: string[] };
  assert.ok(delivery.files.includes('index.html'));
});

test('las versiones de trabajo se comparan y se recuperan aunque cambien los recursos de Biblioteca', async () => {
  const env = producerSetup((input, turn) => {
    compose(input, `<img src="recursos/icons/marca.svg">Escena ${turn}`);
    return { copies: copies(`Copy v${turn}`), revision: `Revisión ${turn}` };
  });
  const resource = join(env.ctx.workspace.root, 'assets', 'video', 'icons', 'marca.svg');
  mkdirSync(dirname(resource), { recursive: true });
  writeFileSync(resource, '<svg>original</svg>');
  const { app, cookie, item } = await inReview(env);
  await askChanges(env, app, cookie, item.id, [{ target: 'general', text: 'Otra escena' }, { target: 'copy', text: 'Otro copy' }]);
  // Cambia el recurso en Biblioteca después de entregar las dos versiones.
  writeFileSync(resource, '<svg>nuevo</svg>');

  const first = (await api(app, cookie, 'GET', `/api/items/${item.id}/composicion?version=1`)).body as { review: string; copies: { copy: string }[]; video: string | null };
  const second = (await api(app, cookie, 'GET', `/api/items/${item.id}/composicion?version=2`)).body as { review: string; copies: { copy: string }[] };
  assert.match(first.review, /^Revisión 1\n/);
  assert.match(second.review, /^Revisión 2\n/);
  assert.equal(first.copies[0].copy, 'Copy v1');
  assert.equal(second.copies[0].copy, 'Copy v2');
  const fileOf = async (version: number, path: string) =>
    (await app.request(`/api/items/${item.id}/composicion/archivo?version=${version}&path=${path}`, { headers: { cookie } })).text();
  assert.match(await fileOf(1, 'index.html'), /Escena 1/);
  assert.equal(await fileOf(1, 'recursos/icons/marca.svg'), '<svg>original</svg>');
  assert.equal((await app.request(first.video as string, { headers: { cookie } })).status, 200);

  // Recuperar la versión 1: vuelve su MP4 y su copy, sin componer ni renderizar otra vez.
  const renders = env.folderRenders.length;
  const calls = env.productor.length;
  const restore = await api(app, cookie, 'POST', `/api/items/${item.id}/versions/1/reproduce`);
  assert.equal(restore.status, 200, JSON.stringify(restore.body));
  await env.ctx.queue.work();
  const restored = env.ctx.store.getItem(item.id) as Item;
  assert.equal(restored.status, 'revision', restored.error ?? '');
  assert.equal(restored.iteration, 3);
  assert.equal(env.folderRenders.length, renders);
  assert.equal(env.productor.length, calls);
  assert.match(readFileSync(mediaFolder(env.ctx.config).path(restored.assets[0]), 'utf8'), /Escena 1/);
  assert.equal(env.ctx.store.listPublications(item.id)[0].copy, 'Copy v1');
  // El trabajo vuelve a ser la composición de la versión 1, con el recurso aprobado y no el nuevo de Biblioteca.
  assert.match(await fileOf(3, 'index.html'), /Escena 1/);
  assert.equal(await fileOf(3, 'recursos/icons/marca.svg'), '<svg>original</svg>');
});

test('una corrección no altera lo ya publicado en otro destino: su copy y su MP4 se conservan', async () => {
  const env = producerSetup((input, turn) => {
    compose(input, `Escena ${turn}`);
    return { copies: bothChannels(`v${turn}`), revision: 'ok' };
  });
  profiles.create(env.ctx, { name: 'Ana', type: 'persona' });
  env.ctx.store.saveChannel('ana', 'linkedin', ANA);
  const { app, cookie, item } = await inReview(env);
  lifecycle.activateChannel(env.ctx, item.id, 'ana', 'linkedin');
  // Instagram ya salió con la primera versión.
  env.ctx.store.updatePublication(item.id, 'squai', 'instagram', { status: 'publicada', assets: item.assets });
  const revised = await askChanges(env, app, cookie, item.id, [{ target: 'general', text: 'Otro ritmo' }, { target: 'copy', text: 'Otro copy' }]);
  assert.equal(revised.status, 'revision', revised.error ?? '');
  const published = env.ctx.store.listPublications(item.id).find((entry) => entry.network === 'instagram');
  assert.equal(published?.copy, 'Instagram v1');
  assert.deepEqual(published?.assets, item.assets);
  assert.ok(existsSync(mediaFolder(env.ctx.config).path(item.assets[0])));
  assert.equal(env.ctx.store.listPublications(item.id).find((entry) => entry.network === 'linkedin')?.copy, 'Ana v1');
});

const LESSON = 'Deja más aire alrededor del texto del cierre';

test('el productor propone un aprendizaje al corregir: pendiente no llega a otros encargos, aprobado sí, y se puede promover', async () => {
  const env = producerSetup((input, turn) => {
    compose(input, `Escena ${turn}`);
    const correcting = 'learning' in ((input.schema as { properties?: object }).properties ?? {});
    return { copies: copies('Copy'), revision: 'ok', ...(correcting ? { learning: LESSON, learning_scope: 'formato' } : {}) };
  });
  const { app, cookie, item } = await inReview(env);
  await askChanges(env, app, cookie, item.id, [{ target: 'general', at: 9, text: 'El cierre se ve apretado' }]);
  const listed = (await api(app, cookie, 'GET', '/api/aprendizajes?profile=squai')).body as { learnings: { id: number; text: string; status: string; item_id: string }[] };
  const proposed = listed.learnings.find((learning) => learning.text === LESSON);
  assert.ok(proposed, JSON.stringify(listed));
  assert.equal(proposed.status, 'pendiente');
  assert.equal(proposed.item_id, item.id);

  // Pendiente, otro encargo del perfil no lo recibe.
  const other = await inReview(env);
  assert.ok(!env.productor.at(-1)?.prompt.includes(LESSON));

  // Aprobado con alcance de formato, llega al siguiente motion del perfil.
  const approved = await api(app, cookie, 'POST', `/api/aprendizajes/${proposed.id}/aprobar`, { scope: 'formato', value: 'motion' });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  await inReview(env);
  assert.ok(env.productor.at(-1)?.prompt.includes(LESSON));
  assert.notEqual(other.item.id, item.id);

  // Promovido a un documento, deja de inyectarse aparte y queda en el documento del perfil.
  const promoted = await api(app, cookie, 'POST', `/api/aprendizajes/${proposed.id}/promover`, { kind: 'bases', name: 'sistema-de-video.md' });
  assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
  assert.match(env.ctx.workspace.profile('squai').read('bases', 'sistema-de-video.md') ?? '', new RegExp(LESSON));
});

test('un aprendizaje descartado no llega a ningún encargo', async () => {
  const env = producerSetup((input, turn) => {
    compose(input, `Escena ${turn}`);
    const correcting = 'learning' in ((input.schema as { properties?: object }).properties ?? {});
    return { copies: copies('Copy'), revision: 'ok', ...(correcting ? { learning: LESSON, learning_scope: 'global' } : {}) };
  });
  const { app, cookie, item } = await inReview(env);
  await askChanges(env, app, cookie, item.id, [{ target: 'general', text: 'El cierre se ve apretado' }]);
  const listed = (await api(app, cookie, 'GET', '/api/aprendizajes?profile=squai')).body as { learnings: { id: number; text: string }[] };
  const proposed = listed.learnings.find((learning) => learning.text === LESSON);
  assert.ok(proposed);
  assert.equal((await api(app, cookie, 'POST', `/api/aprendizajes/${proposed.id}/descartar`)).status, 200);
  await inReview(env);
  assert.ok(!env.productor.at(-1)?.prompt.includes(LESSON));
});

test('si el render de una corrección falla, el mismo productor recibe el diagnóstico y entrega la versión corregida', async () => {
  const env = producerSetup((input, turn) => {
    compose(input, turn === 2 ? 'roto' : `Escena ${turn}`);
    return { copies: copies('Copy'), revision: 'ok' };
  });
  env.failRender((page) => (page.includes('roto') ? 'Error: el texto del cierre se sale del lienzo' : null));
  const { app, cookie, item } = await inReview(env);
  const revised = await askChanges(env, app, cookie, item.id, [{ target: 'general', at: 2, text: 'Agranda el cierre' }]);
  assert.equal(revised.status, 'revision', revised.error ?? '');
  assert.equal(revised.iteration, 2);
  assert.equal(env.productor.length, 3);
  assert.match(env.productor[2].prompt, /se sale del lienzo/);
  assert.equal(new Set(env.productor.map((input) => input.agent)).size, 1);
  const delivery = (await api(app, cookie, 'GET', `/api/items/${item.id}/composicion`)).body as { iteration: number };
  assert.equal(delivery.iteration, 2);
  assert.match(await (await app.request(`/api/items/${item.id}/composicion/archivo?path=index.html`, { headers: { cookie } })).text(), /Escena 3/);
});
