/**
 * Verificación exhaustiva y acotada de la publicación programada (`lifecycle.publishDue`).
 *
 * Node corre un solo hilo: el código de publicar solo se intercala con lo que hace la persona en sus
 * `await`, y el único `await` de publishDue es la llamada a la red. Este explorador corre el código real
 * (store en memoria, red falsa) y, en cada llamada a la red, prueba cada resultado (sale o falla) y cada
 * acción de la persona por la misma vía que la API (lifecycle.edit, retryPublication, remove). Recorre todos
 * los caminos dentro de los límites y revisa en cada uno:
 *
 *   P1  aprobación: la red solo recibe una pieza que la persona tiene aprobada en ese momento.
 *   P2  una vez: cada pieza sale a lo más una vez en cada canal (las que salieron no se repiten).
 *   P3  fecha: la red no recibe una pieza antes de su fecha programada.
 *
 * Límites (variables de entorno): PIEZAS (2), ACCIONES (1), TICKS (2); OMITIR excluye acciones.
 * Correr: node --test verification/publicacion.check.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as lifecycle from '../src/server/lifecycle.ts';
import type { ChannelKey, Item } from '../src/server/domain.ts';
import { activate, copies, proposal, setup } from '../tests/support.ts';

const PIEZAS = Number(process.env.PIEZAS ?? 2);
const ACCIONES = Number(process.env.ACCIONES ?? 1);
const TICKS = Number(process.env.TICKS ?? 2);
/** Acciones que no se exploran, separadas por coma (por ejemplo `borrar`): para buscar más allá de un hallazgo conocido. */
const OMITIR = new Set((process.env.OMITIR ?? '').split(',').filter(Boolean));
const DAY_MS = 86_400_000;

/** Cada pieza es de squai y sale en dos canales: el Instagram de squai y el de Ana, una persona del equipo. */
const CHANNELS: ChannelKey[] = [
  { profile_id: 'squai', network: 'instagram' },
  { profile_id: 'ana', network: 'instagram' },
];
const ACCOUNT = { username: '', avatar: '', token: 'tok', expiresAt: null };

type Kind = 'desaprobar' | 'reaprobar' | 'reintentar' | 'borrar' | 'posponer';
type Act = { kind: Kind; piece: number; channel: number };
type Step = { result: 'sale' | 'falla'; act: Act | null };
type Violation = { property: 'P1' | 'P2' | 'P3'; text: string; trace: string[]; path: Step[] };
type Run = { calls: number; violations: Violation[] };

const title = (piece: number) => `P${piece + 1}`;
const where = (channel: number) => `${CHANNELS[channel].profile_id}/${CHANNELS[channel].network}`;

/** Todas las acciones posibles: reintentar es por canal; las demás, por pieza. */
function actions(): Act[] {
  const pieces = Array.from({ length: PIEZAS }, (_, piece) => piece);
  return pieces.flatMap((piece) => [
    { kind: 'desaprobar' as const, piece, channel: -1 },
    { kind: 'reaprobar' as const, piece, channel: -1 },
    ...CHANNELS.map((_, channel) => ({ kind: 'reintentar' as const, piece, channel })),
    { kind: 'borrar' as const, piece, channel: -1 },
    { kind: 'posponer' as const, piece, channel: -1 },
  ].filter((act) => !OMITIR.has(act.kind)));
}

const label = (act: Act) => `${act.kind} ${title(act.piece)}${act.channel >= 0 ? ` en ${where(act.channel)}` : ''}`;

async function run(path: Step[]): Promise<Run> {
  const answer = { ...proposal, copies: [...copies('Copy squai', 'squai/instagram'), ...copies('Copy Ana', 'ana/instagram')] };
  const { ctx, clock, instagram } = setup(async () => answer);
  activate(ctx);
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.store.saveChannel('ana', 'instagram', { ...ACCOUNT, accountId: '2' });
  const items: Item[] = [];
  const tomorrow = new Date(ctx.now().getTime() + DAY_MS).toISOString();
  for (let piece = 0; piece < PIEZAS; piece += 1) {
    const created = lifecycle.create(ctx, { title: title(piece), format: 'carrusel' }, CHANNELS);
    await ctx.queue.work();
    items.push(lifecycle.edit(ctx, created.id, { status: 'aprobada', scheduled_at: tomorrow }));
  }
  // Todas vencen hace un minuto: dentro de las 24 horas en que todavía se publican.
  clock.advance(DAY_MS + 60_000);

  // Lo que la persona decidió, según las acciones que la app le aceptó.
  const approved = items.map(() => true);
  const dueAt = items.map((item) => new Date(item.scheduled_at as string).getTime());
  const sent = new Map<string, number>();
  const trace: string[] = [];
  const violations: Violation[] = [];
  const violate = (property: Violation['property'], text: string) =>
    violations.push({ property, text, trace: [...trace], path });

  async function apply(act: Act): Promise<void> {
    const id = items[act.piece].id;
    try {
      if (act.kind === 'desaprobar') {
        lifecycle.edit(ctx, id, { status: 'revision' });
        approved[act.piece] = false;
      } else if (act.kind === 'reaprobar') {
        lifecycle.edit(ctx, id, { status: 'aprobada' });
        approved[act.piece] = true;
      } else if (act.kind === 'reintentar') {
        const { profile_id, network } = CHANNELS[act.channel];
        lifecycle.retryPublication(ctx, id, profile_id, network);
        approved[act.piece] = true;
      } else if (act.kind === 'borrar') {
        await lifecycle.remove(ctx, id);
        approved[act.piece] = false;
      } else {
        const later = new Date(ctx.now().getTime() + 7 * DAY_MS).toISOString();
        lifecycle.edit(ctx, id, { scheduled_at: later });
        dueAt[act.piece] = Date.parse(later);
      }
      trace.push(`  la persona: ${label(act)} → aceptado (la pieza queda en ${ctx.store.getItem(id)?.status ?? 'borrada'})`);
    } catch (error) {
      trace.push(`  la persona: ${label(act)} → rechazado (${(error as Error).message})`);
    }
  }

  let calls = 0;
  instagram.publish = async (channel, request) => {
    const index = calls;
    calls += 1;
    const piece = items.findIndex((_, other) => title(other) === request.title);
    const key = `${request.title} en ${channel.profile_id}/${channel.network}`;
    trace.push(`publishDue manda ${key} a la red (pieza guardada en ${ctx.store.getItem(items[piece].id)?.status ?? 'borrada'})`);
    if (!approved[piece]) violate('P1', `${key} salió a la red aunque la persona sacó la pieza de aprobada.`);
    if (ctx.now().getTime() < dueAt[piece]) violate('P3', `${key} salió a la red antes de su fecha.`);
    const step = path[index] ?? { result: 'sale', act: null };
    if (step.act) await apply(step.act);
    if (step.result === 'falla') {
      trace.push('  la red responde: falla');
      throw new Error('Falla de red simulada.');
    }
    const times = (sent.get(key) ?? 0) + 1;
    sent.set(key, times);
    trace.push('  la red responde: publicada');
    if (times > 1) violate('P2', `${key} se publicó ${times} veces.`);
    return { id: `${key}#${times}`, permalink: `https://instagram.com/p/${request.title}` };
  };

  for (let tick = 1; tick <= TICKS; tick += 1) {
    trace.push(`— tick ${tick} del programador —`);
    await lifecycle.publishDue(ctx);
  }
  return { calls, violations };
}

/** Recorre en profundidad todos los caminos con a lo más ACCIONES acciones de la persona. */
async function explore(): Promise<{ runs: number; found: Map<string, Violation> }> {
  const acts = actions();
  const found = new Map<string, Violation>();
  let runs = 0;
  const weight = (violation: Violation) => violation.path.filter((step) => step.act).length * 100 + violation.path.length;
  async function visit(prefix: Step[], used: number, known?: Run): Promise<void> {
    const result = known ?? (await run(prefix));
    if (!known) {
      runs += 1;
      for (const violation of result.violations) {
        const best = found.get(violation.property);
        if (!best || weight(violation) < weight(best)) found.set(violation.property, violation);
      }
    }
    if (result.calls <= prefix.length) return;
    for (const outcome of ['sale', 'falla'] as const) {
      for (const act of [null, ...(used < ACCIONES ? acts : [])]) {
        const step: Step = { result: outcome, act };
        // El paso por omisión (sale, sin acción) es el que ya corrió en `result`: se sigue sin repetirlo.
        const same = outcome === 'sale' && act === null;
        await visit([...prefix, step], used + (act ? 1 : 0), same ? result : undefined);
      }
    }
  }
  await visit([], 0);
  return { runs, found };
}

test(`publicación programada: P1, P2 y P3 en todos los caminos (${PIEZAS} piezas, ${ACCIONES} acciones, ${TICKS} ticks)`, async () => {
  const { runs, found } = await explore();
  const report = [...found.values()]
    .sort((a, b) => a.property.localeCompare(b.property))
    .map((violation) => `${violation.property}: ${violation.text}\nContraejemplo más corto:\n${violation.trace.join('\n')}`)
    .join('\n\n');
  console.log(`${runs} caminos explorados.`);
  assert.equal(found.size, 0, report);
});
