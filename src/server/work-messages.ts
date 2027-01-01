/**
 * Lo que la persona le escribe a quien trabaja, mientras trabaja. Queda en los eventos de su ejecución, así que sobrevive a
 * un reinicio, y le llega tal como lo escribió. Claude Code se lo entrega entre un paso y otro.
 */
import type { Context } from './context.ts';
import { InputError, type Job, type JobEvent, type WorkMessage } from './domain.ts';

const SAID = 'mensaje';
const READ = 'mensaje-leido';
const MAX_TEXT = 4000;

type Letter = { key: string; text: string };
/** Por donde un agente recibe lo que le escriben. */
export type Mailbox = {
  /** Ya puede recibir: se le entrega lo que no ha leído y, desde ahí, lo que llegue. Devuelve cómo dejar de recibir. */
  open(deliver: (letter: Letter) => void): () => void;
  /** Lo leyó. */
  read(key: string): void;
};

/** Quien puede recibir ahora, por ejecución. Si hay varios, el último en empezar. */
const open = new Map<string, ((letter: Letter) => void)[]>();

/** Lo que se escribe de un subagente dice de quién se habla: quien lo recibe es el que lo dirige. */
const letter = ({ key, about, text }: Pick<WorkMessage, 'key' | 'about' | 'text'>): Letter => ({ key, text: about ? `Sobre ${about}: ${text}` : text });

export function messagesOf(events: JobEvent[]): WorkMessage[] {
  const read = new Set(events.flatMap(({ kind, call }) => (kind === READ && call ? [call] : [])));
  return events.flatMap(({ kind, call, name, body, at }) => (kind === SAID && call ? [{ key: call, about: name || null, text: body, at, read: read.has(call) }] : []));
}

export function mailbox(ctx: Context, job: string): Mailbox {
  return {
    open(deliver) {
      open.set(job, [...(open.get(job) ?? []), deliver]);
      for (const said of messagesOf(ctx.store.listJobEvents(job))) if (!said.read) deliver(letter(said));
      return () => {
        const left = (open.get(job) ?? []).filter((each) => each !== deliver);
        if (left.length) open.set(job, left);
        else open.delete(job);
      };
    },
    read: (key) => ctx.store.addJobEvent(job, READ, '', '', { call: key }),
  };
}

/** Lo que escribió la persona. */
export function textOf(body: unknown): string {
  const { text } = (body ?? {}) as Record<string, unknown>;
  if (typeof text !== 'string' || !text.trim()) throw new InputError('Escribe un mensaje.');
  if (text.length > MAX_TEXT) throw new InputError(`El mensaje supera los ${MAX_TEXT} caracteres.`);
  return text.trim();
}

/** Con qué se reconoce un envío repetido. */
export function keyOf(body: unknown): string {
  const { key } = (body ?? {}) as Record<string, unknown>;
  if (typeof key !== 'string' || !/^[a-z0-9-]{8,64}$/i.test(key)) throw new InputError('Falta la clave del mensaje.');
  return key;
}

/** Guarda lo escrito y, si quien trabaja puede recibirlo ya, se lo entrega. `about`: el subagente del que se habla. */
export function say(ctx: Context, job: Job, body: unknown, about: string | null): void {
  const [text, key] = [textOf(body), keyOf(body)];
  if (job.status !== 'running') throw new InputError('Ya no está trabajando en eso. Pídelo en el chat.', 409);
  // Un envío repetido no lo duplica.
  if (messagesOf(ctx.store.listJobEvents(job.id)).some((said) => said.key === key)) return;
  ctx.store.addJobEvent(job.id, SAID, about ?? '', text, { call: key });
  open.get(job.id)?.at(-1)?.(letter({ key, about, text }));
}
