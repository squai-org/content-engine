/**
 * Las notas de cada perfil: leerlas, guardarlas con su historial, rehacer su índice y volver atrás un orden. Claude Code
 * carga el índice al empezar cada ejecución. Quien las ordena está en memory-run.ts (ADR-0011).
 */
import { createHash } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from './context.ts';
import { InputError, localClock, type VersionOrigin } from './domain.ts';
import { ideas, indexOf, loses, readNote, returning, without } from './memory-notes.ts';
import type { Batch, NoteChange } from './memory-store.ts';
import type { ActionKind } from './proposals.ts';
import { MEMORY_INDEX, memoryDir } from './workspace.ts';

type MemoryContext = Pick<Context, 'store' | 'workspace'>;
export type Notes = Record<string, string>;

/** Las notas vigentes del perfil, por archivo. */
export function notesOf(ctx: MemoryContext, profile: string): Notes {
  const files = ctx.workspace.files(profile);
  return Object.fromEntries(files.list('memoria').map((name) => [name, files.read('memoria', name) ?? '']));
}

export const dayOf = (ctx: Context, at: string) => localClock(new Date(at), ctx.config.timezone).date;
export const allIdeas = (notes: Notes) => Object.values(notes).flatMap(ideas);

/** Rehace el índice con las notas que hay. Es lo único de la memoria que reciben las ejecuciones sin pedirlo. */
export function refreshIndex(ctx: MemoryContext, profile: string): void {
  const notes = notesOf(ctx, profile);
  const folder = join(ctx.workspace.root, memoryDir(profile));
  if (!existsSync(folder)) return;
  const path = join(folder, MEMORY_INDEX);
  if (Object.keys(notes).length) writeFileSync(path, indexOf(notes));
  else rmSync(path, { force: true });
}

/** Guarda los cambios. Si algo sale de la memoria, ninguna conversación que lo haya recibido se retoma. */
export function write(ctx: MemoryContext, profile: string, changes: NoteChange[], origin: VersionOrigin): void {
  const files = ctx.workspace.files(profile);
  for (const { name, after } of changes) {
    if (after === null) files.retire('memoria', name, origin);
    else files.write('memoria', name, after, origin);
  }
  refreshIndex(ctx, profile);
  if (changes.some(({ before, after }) => before !== null && loses(before, after ?? ''))) ctx.store.memory.advance(profile);
}

/** Lo que la persona cambió en el chat. Lo que quitó no vuelve; lo que escribió de nuevo deja de estar quitado. */
export function saveByPerson(ctx: MemoryContext, profile: string, changes: NoteChange[], origin: VersionOrigin): void {
  write(ctx, profile, changes, origin);
  const kept = new Set(allIdeas(notesOf(ctx, profile)));
  ctx.store.memory.recall(profile, [...kept]);
  ctx.store.memory.forget(profile, changes.flatMap(({ before }) => ideas(before ?? '')).filter((idea) => !kept.has(idea)));
}

/** Algo que la persona ya no quiere: sale de las notas que lo dicen y no vuelve a ninguna. */
export function banish(ctx: MemoryContext, profile: string, text: string): void {
  const changes = Object.entries(notesOf(ctx, profile)).map(([name, before]) => ({ name, before, after: without(before, text) })).filter(({ before, after }) => before !== after);
  write(ctx, profile, changes, 'aprendizaje');
  ctx.store.memory.forget(profile, [text]);
  // Aunque ninguna nota lo dijera, una sesión pudo leerlo en Memoria o proponerlo: no se retoma.
  ctx.store.memory.advance(profile);
}

/** El orden que se desharía: el pedido o, sin número, el último que sigue en pie. */
function undoable(ctx: Context, profile: string, id: number): Batch {
  const { batch, batches } = ctx.store.memory;
  const standing = batches(profile).filter(({ undone_at }) => !undone_at);
  const found = id ? batch(profile, id) : standing[0];
  if (found && !found.undone_at) return found;
  const others = standing.map(({ id: number, at, summary }) => `${number} (${dayOf(ctx, at)}): ${summary}`);
  throw new InputError([
    found ? 'Ese orden ya se deshizo.' : id ? 'No existe ese orden.' : 'Claude todavía no ha ordenado las notas de este perfil.',
    ...(others.length ? [`Se puede deshacer:\n${others.join('\n')}`] : []),
  ].join(' '), found ? 409 : 404);
}

/** Los cambios que devuelven las notas a como estaban, y las que se quedan como están porque cambiaron después o dicen algo que la persona quitó. */
function undoing(ctx: MemoryContext, profile: string, { changes }: Batch): { back: NoteChange[]; kept: string[] } {
  const live = notesOf(ctx, profile);
  const forgotten = ctx.store.memory.forgotten(profile);
  const possible = changes.filter(({ name, before, after }) =>
    (live[name] ?? null) === after && !(before && returning(name, before, allIdeas(live), forgotten)));
  return {
    back: possible.map(({ name, before, after }) => ({ name, before: after, after: before })),
    kept: changes.filter((change) => !possible.includes(change)).map(({ name }) => name),
  };
}

const titleOf = (name: string) => `«${name.replace(/\.md$/, '')}»`;
const titles = (names: string[]) => new Intl.ListFormat('es').format(names.map(titleOf));

export const undoMemory: ActionKind<{ profile: string; batch: number }> = {
  prepare(ctx, profile, { orden }) {
    const batch = undoable(ctx, profile, Number(orden) || 0);
    const { back, kept } = undoing(ctx, profile, batch);
    if (!back.length) throw new InputError('Las notas de ese orden cambiaron después: no queda nada que devolver.', 409);
    // Lo que vuelve se lee antes de confirmar: la persona pudo borrar entretanto la nota en la que Claude lo había reunido.
    const lines = back.map(({ name, before, after }) => (after === null ? `Se quita ${titleOf(name)}.` : `${before === null ? 'Vuelve' : 'Queda como antes'} ${titleOf(name)}: ${readNote(name, after).description}`));
    return {
      payload: { profile, batch: batch.id },
      target: `memoria:${profile}`,
      summary: {
        title: `Deshacer el orden de la memoria del ${dayOf(ctx, batch.at)}`,
        detail: [
          `Lo que hizo Claude: ${batch.summary}`,
          ...lines,
          ...(kept.length ? [`Se dejan como están ${titles(kept)}: cambiaron después o dicen algo que quitaste.`] : []),
        ].join('\n'),
        short: `Lo que hizo Claude: ${batch.summary}`,
        confirm: 'Deshacer',
      },
    };
  },
  version: (ctx, profile, { batch }) =>
    createHash('sha256').update(JSON.stringify([notesOf(ctx, profile), ctx.store.memory.batch(profile, batch)?.undone_at])).digest('hex').slice(0, 12),
  run(ctx, { profile, batch: id }) {
    const batch = undoable(ctx, profile, id);
    write(ctx, profile, undoing(ctx, profile, batch).back, 'restauracion');
    ctx.store.memory.undone(id);
    return 'Las notas volvieron a como estaban.';
  },
};

