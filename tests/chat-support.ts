/** Un hilo del chat con un coordinador de prueba que hace las llamadas que se le den, y dos perfiles con documentos iguales. */
import assert from 'node:assert/strict';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Card, ConversationView, Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { activate, copies, login, proposal, setup, useTool } from './support.ts';

export const voice = (text: string) => `# Voz y tono\n\n${text}\n\nEscribe en español.\n`;
export const voicePath = '/files/bases/voz-y-tono.md';
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export type Proposal = Extract<Card, { type: 'propuesta' }>;
export type Call = [tool: string, args: Record<string, unknown>];

export async function scene() {
  /** Lo que hará el coordinador, una llamada por turno, y lo que le contestó cada herramienta. */
  const calls: Call[] = [];
  const results: string[] = [];
  /** Lo que recibió cada ejecución. */
  const inputs: ExecutorInput[] = [];
  const { ctx, clock, rendered, folderRenders, failRender, published, linkedin } = setup(async (input: ExecutorInput) => {
    inputs.push(input);
    if (input.agent !== 'coordinador') {
      const channel = /Canales activos: ([\w-]+\/\w+)/.exec(input.prompt)?.[1];
      return { ...structuredClone(proposal), copies: copies(proposal.copies[0].copy, channel) };
    }
    const [tool, args] = calls.shift() ?? assert.fail('Turno de más');
    results.push(JSON.stringify(await useTool(input, tool, args).catch((error: Error) => error.message)));
    return { respuesta: 'Listo.', piezas: [] };
  });
  activate(ctx);
  ctx.store.updateHook('aprobar-preproduccion', { enabled: false });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana', 'squai');
  ctx.workspace.profile('squai').write('bases', 'voz-y-tono.md', voice('Tono formal.'), 'archivos');
  ctx.workspace.profile('ana').write('bases', 'voz-y-tono.md', voice('Tono alegre.'), 'archivos');
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = async (method: string, path: string, data?: unknown, bytes?: Uint8Array | FormData) => {
    const result = await app.request(`/api${path}`, {
      method,
      headers: { cookie, ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
      body: (bytes as BodyInit | undefined) ?? (data === undefined ? undefined : JSON.stringify(data)),
    });
    return { status: result.status, body: await result.json() };
  };
  const cards = async (path: string) =>
    ((await call('GET', path)).body as ConversationView).messages.flatMap(({ cards }) => cards) as Proposal[];
  /** Un hilo en el que el coordinador hace esa llamada: uno nuevo, o el de `path` si se le escribe otra vez. */
  const say = async (text: string, next: Call, attachments: { id: string; use: string }[] = [], path?: string, refs: object[] = []) => {
    calls.push(next);
    const sent = await call('POST', path ? `${path}/messages` : '/profiles/squai/conversations', { key: crypto.randomUUID(), text, refs, attachments });
    assert.equal(sent.status, path ? 200 : 201, JSON.stringify(sent.body));
    await ctx.queue.work('chat');
    return `/profiles/squai/conversations/${(sent.body as ConversationView).id}`;
  };
  const decide = (id: string, action: 'confirm' | 'discard', profile = 'squai') =>
    call('POST', `/profiles/${profile}/proposals/${id}/${action}`);
  const agree = async (text: string, next: Call, attachments?: { id: string; use: string }[]) => {
    const path = await say(text, next, attachments);
    const [card] = await cards(path);
    assert.ok(card, results.at(-1));
    await decide(card.id, 'confirm');
    assert.equal((await cards(path))[0].status, 'confirmada', JSON.stringify((await cards(path))[0]));
    return card;
  };
  const read = async (profile = 'squai') => (await call('GET', `${voicePath}?profile=${profile}`)).body.content;
  /** Una pieza con su preproducción escrita, lista para aprobar. */
  const piece = async (title: string, profile_id = 'squai'): Promise<Item> => {
    const { id } = lifecycle.create(ctx, { title, format: 'carrusel', profile_id });
    await ctx.queue.work();
    const item = ctx.store.getItem(id) as Item;
    assert.equal(item.status, 'preproduccion', item.error ?? '');
    return item;
  };
  const request = async (path: string, init: RequestInit = {}) => app.request(`/api${path}`, { ...init, headers: { cookie } });
  return { ctx, clock, request, rendered, folderRenders, failRender, published, linkedin, results, inputs, call, say, cards, decide, agree, read, piece };
}
