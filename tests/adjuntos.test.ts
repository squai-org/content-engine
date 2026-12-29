import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { claudeArgs, claudeInput } from '../src/server/claude.ts';
import { login, proposal, setup } from './support.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n');
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom0000')]);
const DAY = 24 * 60 * 60 * 1000;

type Use = 'referencia' | 'publicar' | 'recurso';

/** Squai y Ana, con la API, y lo que recibe el proveedor en cada turno. */
async function scene() {
  const asked: ExecutorInput[] = [];
  const state: { fail: boolean } = { fail: false };
  const made = setup(async (input) => {
    if (input.agent !== 'coordinador') return proposal;
    asked.push(input);
    if (state.fail) throw new Error('caído');
    return { respuesta: 'Visto.', piezas: [] };
  });
  const { ctx } = made;
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  const app = createApp(ctx);
  const cookie = await login(app);
  const request = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { cookie, ...(init.headers as Record<string, string>) } });
  const put = async (profile: string, name: string, bytes: Uint8Array | string, id: string = crypto.randomUUID()) => {
    const response = await request(`/api/profiles/${profile}/attachments/${id}?name=${encodeURIComponent(name)}`, { method: 'PUT', body: bytes as BodyInit });
    return { id, status: response.status, body: (await response.json()) as any };
  };
  const send = async (profile: string, attachments: ({ id: string; use: Use } | { url: string; use: Use })[], extra: { text?: string; key?: string; thread?: string } = {}) => {
    const response = await request(`/api/profiles/${profile}/conversations${extra.thread ? `/${extra.thread}/messages` : ''}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: extra.text ?? 'Mira esto', key: extra.key ?? crypto.randomUUID(), attachments }),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { ...made, app, request, put, send, asked, state, folder: join(ctx.config.dataDir, 'adjuntos') };
}

test('un mensaje lleva adjuntos mixtos, cada uno con su uso, y el agente recibe su contenido', async () => {
  const { ctx, put, send, asked } = await scene();
  const photo = await put('squai', 'Foto final.png', PNG);
  assert.equal(photo.status, 201);
  assert.deepEqual(photo.body, {
    id: photo.id, kind: 'archivo', name: 'Foto final.png', mime: 'image/png', size: PNG.length, use: 'referencia', uses: ['referencia', 'publicar', 'recurso'], notice: null,
  });
  const guide = await put('squai', 'guia.pdf', PDF);
  const notes = await put('squai', 'notas.md', 'Tono: cercano');
  const clip = await put('squai', 'toma.mp4', MP4);
  assert.match(clip.body.notice, /mira sus fotogramas/);
  assert.deepEqual(notes.body.uses, ['referencia', 'recurso']);

  const sent = await send('squai', [
    { id: photo.id, use: 'publicar' },
    { id: guide.id, use: 'recurso' },
    { id: notes.id, use: 'referencia' },
    { id: clip.id, use: 'referencia' },
    { url: 'https://example.com/articulo', use: 'referencia' },
  ]);
  assert.equal(sent.status, 201);
  assert.deepEqual(
    sent.body.messages[0].attachments.map(({ kind, name, use }: any) => [kind, name, use]),
    [
      ['archivo', 'Foto final.png', 'publicar'],
      ['archivo', 'guia.pdf', 'recurso'],
      ['archivo', 'notas.md', 'referencia'],
      ['archivo', 'toma.mp4', 'referencia'],
      ['enlace', 'https://example.com/articulo', 'referencia'],
    ],
  );

  await ctx.queue.work('chat');
  const [turn] = asked;
  assert.deepEqual(turn.media?.map(({ mime, data }) => [mime, data]), [
    ['image/png', PNG.toString('base64')],
    ['application/pdf', PDF.toString('base64')],
  ]);
  const lines = turn.prompt.split('\n').filter((line) => line.startsWith('{"id"')).map((line) => JSON.parse(line)).filter(({ uso }) => uso);
  assert.deepEqual(lines.map(({ uso }) => uso), ['publicar', 'recurso', 'referencia', 'referencia', 'referencia']);
  assert.equal(lines[2].texto, 'Tono: cercano');
  assert.deepEqual([lines[3].aviso, lines[3].contenido], [undefined, 'Se mira y se escucha con `mirar_video`.']);
  assert.equal(lines[4].nombre, 'https://example.com/articulo');
  assert.equal(turn.noTools, true, 'lo que diga un adjunto no puede activar nada');
});

test('un adjunto es solo de su perfil y no queda publicado', async () => {
  const { ctx, app, request, put, send, folder } = await scene();
  const { id } = await put('squai', 'foto.png', PNG);
  assert.equal((await put('ana', 'otra.png', PNG, id)).status, 409);
  assert.equal((await request(`/api/profiles/ana/attachments/${id}`)).status, 404);
  assert.equal((await request(`/api/profiles/ana/attachments/${id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await send('ana', [{ id, use: 'referencia' }])).status, 404);
  assert.equal(ctx.store.conversations.list('ana').length, 0);

  assert.equal((await send('squai', [{ id, use: 'referencia' }])).status, 201);
  const file = await request(`/api/profiles/squai/attachments/${id}`);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), PNG);
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.match(file.headers.get('content-security-policy') ?? '', /sandbox/);
  assert.equal((await app.request(`/api/profiles/squai/attachments/${id}`)).status, 401);
  assert.deepEqual(readdirSync(join(folder, 'squai')), [`${id}.png`]);
  assert.ok(!existsSync(join(ctx.config.dataDir, 'media', id)));
  assert.equal(ctx.store.listItems().length, 0);
});

test('un archivo inválido dice por qué, no deja rastro y no afecta a los demás', async () => {
  const { put, send, folder } = await scene();
  const good = await put('squai', 'foto.png', PNG);
  const error = async (name: string, bytes: Uint8Array | string) => {
    const { status, body } = await put('squai', name, bytes);
    assert.equal(status, 400, name);
    return body.error as string;
  };
  assert.match(await error('foto.jpg', PNG), /no es un archivo \.jpg/);
  assert.match(await error('programa.exe', 'MZ'), /Formato no admitido/);
  assert.match(await error('vacio.pdf', ''), /vacío/);
  assert.match(await error('notas.txt', new Uint8Array([0x68, 0xff, 0xfe])), /UTF-8/);
  assert.match(await error('largo.txt', 'a'.repeat(2 * 1024 * 1024 + 1)), /más de 2 MB/);
  assert.deepEqual(readdirSync(join(folder, 'squai')), [`${good.id}.png`]);
  assert.equal((await send('squai', [{ id: good.id, use: 'referencia' }])).status, 201);
});

test('el uso y los enlaces se comprueban al enviar', async () => {
  const { put, send, ctx } = await scene();
  const notes = await put('squai', 'notas.md', 'Hola');
  assert.match((await send('squai', [{ id: notes.id, use: 'publicar' }])).body.error, /notas\.md.*publicar/);
  assert.equal((await send('squai', [{ id: notes.id, use: 'otro' as Use }])).status, 400);
  for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'https://ana:clave@example.com', 'nada']) {
    assert.equal((await send('squai', [{ url, use: 'referencia' }])).status, 400, url);
  }
  assert.equal((await send('squai', Array.from({ length: 11 }, () => ({ url: 'https://example.com', use: 'referencia' as Use })))).status, 400);
  assert.equal((await send('squai', [{ id: notes.id, use: 'referencia' }, { id: notes.id, use: 'referencia' }])).status, 400);
  assert.equal(ctx.store.conversations.list('squai').length, 0);
});

test('tras una reconexión, repetir la subida o el envío no duplica nada', async () => {
  const { put, send, request, folder } = await scene();
  const first = await put('squai', 'foto.png', PNG);
  const again = await put('squai', 'foto.png', PNG, first.id);
  assert.deepEqual([again.status, again.body], [200, first.body]);
  const [one, two] = await Promise.all([put('squai', 'dos.png', PNG, 'aaaaaaaa-0000-4000-8000-000000000000'), put('squai', 'dos.png', PNG, 'aaaaaaaa-0000-4000-8000-000000000000')]);
  assert.ok(one.status < 300 && two.status < 300);
  assert.equal(readdirSync(join(folder, 'squai')).length, 2);

  const key = crypto.randomUUID();
  const sent = await send('squai', [{ id: first.id, use: 'referencia' }], { key });
  const resent = await send('squai', [{ id: first.id, use: 'referencia' }], { key });
  assert.equal(resent.body.id, sent.body.id);
  assert.equal(resent.body.messages.length, 1);
  assert.equal((await send('squai', [{ id: first.id, use: 'referencia' }])).status, 409, 'un adjunto va en un solo mensaje');
  assert.equal((await request(`/api/profiles/squai/attachments/${first.id}`, { method: 'DELETE' })).status, 409);
});

test('se quita un adjunto sin enviar, y los olvidados caducan', async () => {
  const { ctx, clock, put, send, request, folder } = await scene();
  const { purgeAttachments } = await import('../src/server/attachments.ts');
  const removed = await put('squai', 'uno.png', PNG);
  assert.equal((await request(`/api/profiles/squai/attachments/${removed.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await request(`/api/profiles/squai/attachments/${removed.id}`)).status, 404);
  const forgotten = await put('squai', 'dos.png', PNG);
  const sent = await put('squai', 'tres.png', PNG);
  await send('squai', [{ id: sent.id, use: 'referencia' }]);
  clock.advance(8 * DAY);
  purgeAttachments(ctx);
  assert.deepEqual(readdirSync(join(folder, 'squai')), [`${sent.id}.png`]);
  assert.match((await send('squai', [{ id: forgotten.id, use: 'referencia' }])).body.error, /ya no está/);
});

test('al reconstruir el hilo vuelven los adjuntos ya respondidos, no el que hizo fallar un turno', async () => {
  const { ctx, put, send, request, asked, state } = await scene();
  const photo = await put('squai', 'foto.png', PNG);
  const { body: thread } = await send('squai', [{ id: photo.id, use: 'referencia' }]);
  await ctx.queue.work('chat');
  state.fail = true;
  const broken = await put('squai', 'rota.pdf', PDF);
  await send('squai', [{ id: broken.id, use: 'referencia' }], { thread: thread.id });
  await ctx.queue.work('chat');
  const failed = (await (await request(`/api/profiles/squai/conversations/${thread.id}`)).json()) as any;
  assert.match(failed.messages.at(-1).error, /sin los adjuntos/);
  state.fail = false;
  await send('squai', [], { thread: thread.id, text: '¿Y la foto?' });
  await ctx.queue.work('chat');
  const last = asked.at(-1)!;
  assert.deepEqual(last.media?.map(({ mime }) => mime), ['image/png']);
  assert.match(last.prompt, /"nombre":"rota\.pdf"[^}]*"aviso"/);
});

test('el adjunto de un intercambio sobre una pieza que el perfil ya no tiene no vuelve al proveedor', async () => {
  const { ctx, put, request, asked } = await scene();
  const piece = ctx.store.createItem({ title: 'Se va', format: 'post', profile_id: 'squai' });
  const secret = await put('squai', 'secreto.md', 'Dato reservado');
  const post = async (path: string, body: object) =>
    (await (await request(`/api/profiles/squai/conversations${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: crypto.randomUUID(), ...body }) })).json()) as any;
  const thread = await post('', { text: 'Mira', refs: [{ kind: 'pieza', id: piece.id }], attachments: [{ id: secret.id, use: 'referencia' }] });
  await ctx.queue.work('chat');
  assert.match(asked[0].prompt, /Dato reservado/);
  ctx.store.deleteItem(piece.id);
  await post(`/${thread.id}/messages`, { text: '¿Sigues?' });
  await ctx.queue.work('chat');
  assert.doesNotMatch(asked.at(-1)!.prompt, /Dato reservado|secreto\.md/);
});

test('claude recibe los adjuntos como contenido del mensaje, no como rutas', () => {
  const media = [{ label: 'Adjunto a1', mime: 'image/png', data: 'AAAA' }, { label: 'Adjunto b2', mime: 'application/pdf', data: 'BBBB' }];
  const args = claudeArgs({ agent: 'coordinador', prompt: 'Mira', schema: {}, tools: ['Read'], noTools: true, media }, 1);
  assert.deepEqual(args.slice(0, 3), ['-p', '--input-format', 'stream-json']);
  assert.ok(!args.includes('Mira'));
  assert.deepEqual(JSON.parse(claudeInput('Mira', media)), {
    type: 'user',
    message: {
      role: 'user',
      content: [
        { type: 'text', text: 'Mira' },
        { type: 'text', text: 'Adjunto a1' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
        { type: 'text', text: 'Adjunto b2' },
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'BBBB' } },
      ],
    },
  });
});
