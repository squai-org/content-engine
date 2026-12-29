/** El hilo en que se publica un archivo terminado, para sus pruebas: con reloj, cola, proveedor y redes simulados. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Context } from '../src/server/context.ts';
import { type ConversationView, type ItemView, type Output, zonedToUtc } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { linkedinAccount, login, setup, useTool } from './support.ts';

export const at = (date: string, time: string) => zonedToUtc(date, time, 'America/Bogota').toISOString();
export type Args = Record<string, unknown>;
export type Card = ConversationView['messages'][number]['cards'][number];
export type Proposed = Extract<Card, { type: 'propuesta' }>;
export type Prepared = { error?: string; pieza: string; falta: string[]; ya_confirmados: string[]; encargos: { encargo: string; estado: string }[]; propuesta: string | null };

export const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9, 9]);
export const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom video con su audio')]);
export const TOMORROW = '2027-03-30 16:00';

/** Un destino del pedido; lo que no se nombra queda como lo manda el agente cuando nadie lo mencionó. */
export const to = (canal: string, copy: string | null = null, more: Args = {}) => ({
  canal, formato: '', copy_estado: copy === null ? 'pendiente' : 'dado', copy: copy ?? '', comentario_estado: 'igual', comentario: '', indicacion: '', ...more,
});
export const written = (canal: string, more: Args = {}) => to(canal, null, { copy_estado: 'redactar', ...more });
export const kept = (canal: string, more: Args = {}) => to(canal, null, { copy_estado: 'igual', ...more });

/** El archivo con que quedó un destino. */
export const sentTo = (ctx: Context, id: string, network: string) => ctx.store.listPublications(id).find((entry) => entry.network === network)?.assets?.[0] ?? '';

/** El hilo de Squai el lunes 29 de marzo de 2027 a las 8:00 de Bogotá, con Instagram y LinkedIn conectados. */
export async function scene() {
  let turn: { name: string; args: Args } | null = null;
  let result!: Prepared;
  const drafts: ExecutorInput[] = [];
  const writes = { answer: (_input: ExecutorInput): Args => ({ copy: `Generado ${drafts.length}`, first_comment: '', motivo: 'Parte de la imagen.', aclaracion: '', fuentes: [] }) };
  const env = setup(async (input) => {
    if (input.agent !== 'coordinador') {
      drafts.push(input);
      return writes.answer(input);
    }
    if (turn) result = (await useTool(input, turn.name, turn.args)) as Prepared;
    return { respuesta: 'Listo.', piezas: [] };
  });
  const { ctx, clock } = env;
  clock.set('2027-03-29T08:00:00-05:00');
  env.instagram.connected = true;
  ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
  const app = createApp(ctx);
  const cookie = await login(app);
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(`/api/${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const api = async (method: string, path: string, body?: unknown) => {
    const { status, body: data } = await call(method, path, body);
    assert.ok(status < 300, `${method} ${path} → ${status} ${JSON.stringify(data)}`);
    return data;
  };
  const attach = async (name: string, bytes: Buffer) => {
    const id = crypto.randomUUID();
    const response = await app.request(`/api/profiles/squai/attachments/${id}?name=${encodeURIComponent(name)}`, { method: 'PUT', headers: { cookie }, body: new Uint8Array(bytes) });
    assert.equal(response.status, 201);
    return id;
  };
  let thread = '';
  const path = 'profiles/squai/conversations';
  /** Un mensaje de la persona, con lo que el coordinador hace en ese turno. */
  const say = async (args: Args | null, attachments: string[] = [], name = 'preparar_archivo') => {
    turn = args && { name, args: name === 'preparar_archivo' ? { pieza: '', adjunto: '', titulo: 'Taller', cuando: '', destinos: [], quitar: [], ...args } : args };
    const body = { text: 'Programa esta imagen', key: crypto.randomUUID(), attachments: attachments.map((id) => ({ id, use: 'publicar' })) };
    thread = (await api('POST', thread ? `${path}/${thread}/messages` : path, body)).id;
    await ctx.queue.work('chat');
    return result;
  };
  const cards = async () => ((await api('GET', `${path}/${thread}`)) as ConversationView).messages.flatMap((message) => message.cards);
  const proposals = async () => (await cards()).filter((card): card is Proposed => card.type === 'propuesta');
  const open = async () => (await proposals()).filter(({ status }) => status === 'propuesta');
  const decide = (id: string, action = 'confirm') => call('POST', `profiles/squai/proposals/${id}/${action}`);
  const items = async () => (await api('GET', 'items')) as ItemView[];
  const output = (id: string): Promise<Output> => api('GET', `items/${id}/output`);
  const work = async () => { while (ctx.store.listJobs().some(({ status }) => status === 'queued')) await ctx.queue.work('encargo'); };
  const tick = async (date?: string, time?: string) => {
    if (date && time) clock.set(at(date, time));
    await lifecycle.publishDue(ctx);
  };
  const stored = (asset: string) => readFileSync(join(ctx.config.dataDir, 'media', asset));
  return { ...env, app, call, api, attach, say, cards, proposals, open, decide, items, output, work, tick, stored, drafts, writes, thread: () => thread };
}
