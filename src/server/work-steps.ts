/**
 * Lo que hizo una ejecución, contado para la persona. Sale de lo que la ejecución ya registra: las herramientas que usó su
 * agente y los pasos que anota el servidor. Lo que no tiene una frase aquí o en `activity.ts` no se cuenta.
 */
import { AFTER_LOOKING, toolStory } from './activity.ts';
import type { Context } from './context.ts';
import type { ActivityStep, Job, JobEvent } from './domain.ts';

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

/** Los eventos de quien ayuda a un agente llevan su nombre delante. */
const isHelper = ({ name }: JobEvent) => name.includes(' · ');

/** Los eventos del último intento: un reintento empieza de cero. */
const lastAttempt = (ctx: Context, job: Job): JobEvent[] => (job.started_at ? ctx.store.listJobEvents(job.id).filter(({ at }) => at >= (job.started_at as string)) : []);

type Told = {
  /** Qué hace ahora, si su último paso lo dice. */
  now: string | null;
  percent: number | null;
  steps: ActivityStep[];
};

/** Recorre el último intento de una ejecución. Lo que se repite se cuenta una sola vez. */
export function tell(ctx: Context, profile: string, job: Job): Told {
  /** Las herramientas que aún no contestan, en el orden en que se pidieron. */
  const open: { doing: string; done(result: unknown): string }[] = [];
  const steps: string[] = [];
  let started: Phrase | null = null;
  let looked = false;
  const finish = (text: string) => { if (!steps.includes(text)) steps.push(text); };
  const settle = () => { if (started) finish(started.done); started = null; };
  for (const event of lastAttempt(ctx, job)) {
    if (isHelper(event)) continue;
    if (event.kind === 'step') {
      const phrase = serverStep(event.name);
      if (!phrase) continue;
      if (started && phrase.doing && started.done === phrase.done) { started = phrase; continue; }
      settle();
      if (phrase.doing) started = phrase;
      else finish(phrase.done);
    } else if (event.kind === 'tool') {
      settle();
      const story = toolStory(ctx, profile, event.name, event.body);
      looked = story?.looks ?? false;
      open.push(story ?? { doing: '', done: () => '' });
    } else if (event.kind === 'tool_result') {
      const story = open.shift();
      if (story?.doing && event.name !== 'error') finish(story.done(event.body));
    }
  }
  const phrase = started as Phrase | null;
  const running = job.status === 'running';
  // Al terminar, lo último que anunció también quedó hecho.
  if (!running && job.status === 'done') settle();
  const waitingFor = open.findLast(({ doing }) => doing)?.doing;
  return {
    now: running ? (phrase?.doing ?? waitingFor ?? (looked && !open.length ? AFTER_LOOKING : null)) : null,
    percent: running ? (phrase?.percent ?? null) : null,
    steps: steps.map((text, index) => ({ id: index + 1, text, status: 'hecho' })),
  };
}
