/**
 * Lo que hizo una ejecución, contado para la persona. Sale de lo que la ejecución ya registra: las herramientas que usó su
 * agente y los pasos que anota el servidor. Lo que no tiene una frase aquí o en `activity.ts` no se cuenta.
 */
import { AFTER_LOOKING, helpOf, toolStory } from './activity.ts';
import type { Context } from './context.ts';
import { type ActivityStep, HELPER_TOOL, type Job, type JobEvent, type WorkHelper, type WorkMessage } from './domain.ts';
import { messagesOf } from './work-messages.ts';

type Phrase = { doing?: string; done: string; percent?: number };

/** Los pasos que anota el servidor. Con `doing`, el paso anuncia algo que empieza; sin él, algo que ya terminó. */
const SERVER_STEPS: [RegExp, (match: RegExpExecArray) => Phrase][] = [
  [/^Render (\d+)%$/, ([, percent]) => ({ doing: `Renderizando el video: ${percent} %`, done: 'Renderizó el video', percent: Number(percent) })],
  [/^Render (\d+) de (\d+)$/, ([, part, of]) => ({ doing: `Renderizando la parte ${part} de ${of}`, done: 'Renderizó el video' })],
  [/^Montando tramo (\d+) de (\d+)$/, ([, part, of]) => ({ doing: `Montando el tramo ${part} de ${of}`, done: 'Montó los tramos' })],
  [/^Analizando grabación$/, () => ({ doing: 'Mirando tus grabaciones', done: 'Miró tus grabaciones' })],
  [/^Preparando el video$/, () => ({ doing: 'Preparando tu video', done: 'Preparó tu video' })],
  [/^Transcribiendo el audio$/, () => ({ doing: 'Transcribiendo tu video', done: 'Transcribió tu video' })],
  [/^Preparando la voz en off$/, () => ({ doing: 'Preparando la voz en off', done: 'Preparó la voz en off' })],
  [/^Transcribiendo la voz en off$/, () => ({ doing: 'Transcribiendo la voz en off', done: 'Transcribió la voz en off' })],
  [/^Búsqueda de audio$/, () => ({ done: 'Buscó la música y los sonidos' })],
  [/^Audio elegido$/, () => ({ done: 'Eligió la música y los sonidos' })],
  [/^Dibujando láminas$/, () => ({ doing: 'Dibujando las láminas', done: 'Dibujó las láminas' })],
  [/^Copy de (.+)$/, ([, where]) => ({ done: `Escribió el texto de ${where}` })],
  [/^Copy corregido$/, () => ({ done: 'Corrigió el texto' })],
  [/^Composición lista$/, () => ({ done: 'Terminó la composición' })],
  [/^Preproducción lista$/, () => ({ done: 'Dejó lista la preproducción' })],
  [/^Propuesta lista$/, () => ({ done: 'Dejó lista la pieza' })],
  [/^Ajustes aplicados$/, () => ({ done: 'Aplicó los ajustes' })],
  [/^Regenerada$/, () => ({ done: 'Rehízo la parte que pediste' })],
  [/^Pieza completada$/, () => ({ done: 'Completó los datos de la pieza' })],
  [/^Parrilla creada/, () => ({ done: 'Creó las piezas de la semana' })],
];

function serverStep(name: string): Phrase | null {
  for (const [pattern, phrase] of SERVER_STEPS) {
    const match = pattern.exec(name);
    if (match) return phrase(match);
  }
  return null;
}

/** Antes de anotar de quién era cada paso, los de quien ayudaba solo llevaban su nombre delante. */
const isMain = ({ helper, name }: JobEvent) => helper === null && !name.includes(' · ');

/** Los eventos del último intento: un reintento empieza de cero. */
const lastAttempt = (ctx: Context, job: Job): JobEvent[] => (job.started_at ? ctx.store.listJobEvents(job.id).filter(({ at }) => at >= (job.started_at as string)) : []);

type Told = {
  /** Qué hace ahora, si su último paso lo dice. */
  now: string | null;
  percent: number | null;
  steps: ActivityStep[];
};

/** Cuenta unos eventos en orden. Lo que se repite se cuenta una sola vez. `state`: si quien los hizo sigue, terminó bien o se quedó a medias. */
function narrate(ctx: Context, profile: string, events: JobEvent[], state: 'sigue' | 'termino' | 'a-medias'): Told {
  /** Las herramientas que aún no contestan, en el orden en que se pidieron. */
  const open: { call: string | null; doing: string; done(result: unknown): string }[] = [];
  const steps: string[] = [];
  let started: Phrase | null = null;
  let looked = false;
  const finish = (text: string) => { if (text && !steps.includes(text)) steps.push(text); };
  const settle = () => { if (started) finish(started.done); started = null; };
  for (const event of events) {
    if (event.kind === 'step') {
      const phrase = serverStep(event.name);
      if (!phrase) continue;
      if (started && phrase.doing && started.done === phrase.done) { started = phrase; continue; }
      settle();
      if (phrase.doing) started = phrase;
      else finish(phrase.done);
    } else if (event.kind === 'tool') {
      settle();
      const story = toolStory(ctx, profile, event.name.replace(/^.* · /, ''), event.body);
      looked = story?.looks ?? false;
      open.push({ call: event.call, ...(story ?? { doing: '', done: () => '' }) });
    } else if (event.kind === 'tool_result') {
      const at = event.call === null ? 0 : open.findIndex(({ call }) => call === event.call);
      const [story] = at < 0 ? [] : open.splice(at, 1);
      if (story?.doing && !event.name.endsWith('error')) finish(story.done(event.body));
    }
  }
  const phrase = started as Phrase | null;
  const running = state === 'sigue';
  // Al terminar, lo último que anunció también quedó hecho.
  if (state === 'termino') settle();
  const waitingFor = open.findLast(({ doing }) => doing)?.doing;
  return {
    now: running ? (phrase?.doing ?? waitingFor ?? (looked && !open.length ? AFTER_LOOKING : null)) : null,
    percent: running ? (phrase?.percent ?? null) : null,
    steps: steps.map((text, index) => ({ id: index + 1, text, status: 'hecho' })),
  };
}

/** Recorre el último intento de una ejecución, sin lo que hizo quien la ayudó. */
export const tell = (ctx: Context, profile: string, job: Job): Told =>
  narrate(ctx, profile, lastAttempt(ctx, job).filter(isMain), job.status === 'running' ? 'sigue' : job.status === 'done' ? 'termino' : 'a-medias');

/** Lo que la persona le escribió en el último intento. */
export const said = (ctx: Context, job: Job): WorkMessage[] => messagesOf(lastAttempt(ctx, job));

/** Con qué volvió un subagente, sin las indicaciones que Claude Code añade al final para el agente. */
const answered = (body: string) => body.replace(/\n*^agentId: [\s\S]*$/m, '').trim();

/** Quienes ayudaron en el último intento, cada uno con lo suyo aunque trabajaran a la vez. */
export function helpers(ctx: Context, profile: string, job: Job): WorkHelper[] {
  const events = lastAttempt(ctx, job);
  const results = new Map(events.flatMap((event) => (event.kind === 'tool_result' && event.call ? [[event.call, event]] : [])));
  return events.flatMap(({ kind, name, call, body, at }) => {
    if (kind !== 'tool' || !call || name.replace(/^.* · /, '') !== HELPER_TOOL) return [];
    const result = results.get(call);
    const failed = result?.name.endsWith('error') ?? false;
    const status = result ? (failed ? (job.status === 'cancelled' ? 'detenido' : 'fallido') : 'hecho') : job.status === 'running' ? 'en-curso' : 'detenido';
    const own = narrate(ctx, profile, events.filter(({ helper }) => helper === call), status === 'en-curso' ? 'sigue' : status === 'hecho' ? 'termino' : 'a-medias');
    const end = result?.at ?? job.finished_at ?? ctx.now().toISOString();
    return [{
      id: call,
      ...helpOf(body),
      status,
      now: status === 'en-curso' ? (own.now ?? 'Leyendo lo que le pidieron') : null,
      seconds: Math.max(0, Math.round((Date.parse(end) - Date.parse(at)) / 1000)),
      steps: own.steps,
      found: status === 'hecho' ? answered(result?.body ?? '') || null : null,
    } satisfies WorkHelper];
  });
}
