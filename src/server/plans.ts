/**
 * Investigar y planear desde el chat. Una investigación devuelve hallazgos con sus fuentes; un plan trae además ideas
 * numeradas, y ninguna es una pieza hasta que la persona la elige. Qué se propone lo decide el planner; aquí se cuida que
 * elegir dos veces lo mismo no repita la pieza y que la agenda que se muestra sea la de ahora.
 */
import { agendaOf, isDay } from './agenda.ts';
import { ask, type AskOptions, createIdeas, log, planTarget, type Run } from './agents.ts';
import type { AssignmentKind } from './assignments.ts';
import * as automations from './automations.ts';
import type { Opened } from './catalog.ts';
import type { Context } from './context.ts';
import type { Outcome } from './coordination-store.ts';
import { cardPiece } from './destinations.ts';
import { type Assignment, FORMATS, type Format, InputError, type Item, localClock, normalizeFormat, type Plan, type PlanIdea, type PlanView, type UsedReference, withoutAccents, zonedToUtc } from './domain.ts';
import { type Cited, IDEA, planningBrief, REFERENCES_SCHEMA, schemaOf, usedOf } from './ideas.ts';
import { advance, readsNext } from './research.ts';
import { answersOnly, type Materials, SOURCES_SCHEMA } from './web-sources.ts';

const string = { type: 'string' };
const FINDINGS = {
  aclaracion: { ...string, description: 'Una pregunta concreta si falta algo que cambie el resultado o un dato que nadie ha dado, como una cifra o un precio; si no, cadena vacía.' },
  resumen: { ...string, description: 'Para la persona, en Markdown sencillo: qué encontraste y qué significa para su pedido. Di qué afirmación sale de qué fuente.' },
  hipotesis: { type: 'array', items: string, description: 'Lo que supusiste y ninguna fuente respalda, una frase cada una. Vacío si no supusiste nada.' },
  referencias: REFERENCES_SCHEMA,
  fuentes: SOURCES_SCHEMA,
};
const RESEARCH_SCHEMA = schemaOf(FINDINGS);
const PLAN_SCHEMA = schemaOf({
  ...FINDINGS,
  desde: { ...string, description: 'El primer día que cubre el plan, AAAA-MM-DD.' },
  hasta: { ...string, description: 'El último día, AAAA-MM-DD.' },
  ideas: {
    type: 'array',
    description: 'Las ideas entre las que elige la persona, en el orden en que las propones. Vacío solo si hay aclaracion.',
    items: {
      ...IDEA,
      properties: { ...IDEA.properties, motivo: { ...string, description: 'Por qué esta idea y por qué en esa fecha, en una o dos frases.' } },
      required: [...IDEA.required, 'motivo'],
    },
  },
});
type Answer = Cited & {
  aclaracion?: string;
  resumen?: string;
  hipotesis?: string[];
  desde?: string;
  hasta?: string;
  ideas?: (Record<string, unknown> & { motivo?: string })[];
};

type Found = { answer: Answer; note: string; hypotheses: string[]; used: UsedReference[] };

/** Lo que recibe el planner para un encargo que no crea piezas. `sources`: las páginas ya leídas, si no puede navegar. */
function planningPrompt(run: Run, assignment: Assignment, materials: Materials, lines: (name: string) => string[], sources = ''): string {
  const target = planTarget(run.ctx, assignment.profile_id);
  if (!target) throw new InputError('El perfil ya no existe.', 404);
  return [...lines(target.profile.name), ...planningBrief(run, assignment, target, !sources), sources, materials.references.brief].filter(Boolean).join('\n\n');
}

/** Lo que responde a un encargo que no crea piezas quien lo atiende. */
async function consult(run: Run, prompt: string, schema: object, opened: Map<string, Opened>, options: AskOptions): Promise<{ question: string } | Found> {
  const answer = await ask<Answer>(run, prompt, schema, options);
  const question = answer?.aclaracion?.trim();
  if (question) return { question };
  const note = answer?.resumen?.trim() ?? '';
  if (!note) throw new Error('El agente no devolvió un resumen ni una pregunta.');
  const hypotheses = (answer.hipotesis ?? []).map((text) => text.trim()).filter(Boolean);
  // Lo que abrió sin citarlo también cuenta: así se sabe con qué versión de la estrategia se planeó.
  const cited = usedOf(run, answer, opened);
  const used = [...cited, ...[...opened.values()].filter(({ id }) => !cited.some((source) => source.id === id)).map((source) => ({ ...source, reason: '' }))];
  return { answer, note, hypotheses, used };
}

/** Un resumen de lo consultado, sin ideas ni período. */
export async function findings(run: Run, prompt: string, opened: Map<string, Opened>, options: AskOptions): Promise<Outcome> {
  const found = await consult(run, prompt, RESEARCH_SCHEMA, opened, options);
  if ('question' in found) return found;
  const { note, used, hypotheses } = found;
  return { note, used, plan: { from: '', to: '', hypotheses, ideas: [] } };
}

export const investigacion: AssignmentKind = {
  needsReferences: (ctx, { id }) => !readsNext(ctx, id),
  async run(run, assignment, materials, opened) {
    const prompt = (sources?: string) => planningPrompt(run, assignment, materials, (name) => [
      `Investiga para ${name}, según este encargo del coordinador. Solo se te pide investigar: no propongas piezas ni un calendario.`,
    ], sources);
    if (!run.ctx.store.research.has(assignment.id)) return findings(run, prompt(), opened, answersOnly(materials));
    return advance(run, assignment, (sources) => {
      const request = prompt(sources);
      return (options) => findings(run, request, opened, { ...answersOnly(materials), web: false, console: false, ...options });
    });
  },
};

/**
 * El instante de una fecha que propuso el planner; vacío si no trae hora, no se entiende o ya pasó. Sin desfase es la hora
 * del perfil: leerla como la del servidor la correría.
 */
function instant(ctx: Context, value: unknown): string {
  const text = String(value ?? '').trim();
  const [, date, time] = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(text) ?? [];
  if (!/T\d/.test(text) || (date && !isDay(date))) return '';
  const at = date ? zonedToUtc(date, time, ctx.config.timezone) : new Date(text);
  return at > ctx.now() ? at.toISOString() : '';
}

/** Una idea del planner como la guarda el plan; nada si no tiene título o su formato no existe. */
function planned(ctx: Context, { motivo, ...idea }: NonNullable<Answer['ideas']>[number]): PlanIdea[] {
  const title = String(idea.title ?? '').trim();
  const format = normalizeFormat(idea.format);
  return title && format ? [{ idea: { ...idea, title, format, scheduled_at: instant(ctx, idea.scheduled_at) }, reason: motivo?.trim() ?? '', item_id: null }] : [];
}

export const plan: AssignmentKind = {
  async run(run, assignment, materials, opened) {
    const { ctx } = run;
    const { profile_id, conversation_id } = assignment;
    const { pieces, slots, max_pieces } = ctx.store.getPlanning(profile_id);
    const earlier = ctx.store.coordination.assignments(conversation_id).flatMap(({ plan: before }) => before?.ideas ?? []);
    const prompt = planningPrompt(run, assignment, materials, (name) => [
      `Arma un plan de contenido para ${name}, según este encargo del coordinador. Es una propuesta: la persona elige qué ideas se vuelven piezas, y nada de lo que propongas se programa ni se publica.`,
      [
        'Con `ver_agenda` ves lo que ya tiene fecha y los horarios preferidos que siguen libres.',
        slots.length ? `Ritmo que prefiere el perfil: ${pieces} piezas por semana.` : 'El perfil no ha dicho qué ritmo ni qué horarios prefiere.',
        `Un plan trae hasta ${max_pieces} ideas.`,
      ].join('\n'),
      ...(earlier.length ? [`Ya se propuso en este hilo:\n${earlier.map(({ idea, item_id }) => `- ${idea.title}${item_id ? ' (ya es una pieza)' : ''}`).join('\n')}`] : []),
    ]);
    const found = await consult(run, prompt, PLAN_SCHEMA, opened, answersOnly(materials));
    if ('question' in found) return found;
    const { answer, note, used, hypotheses } = found;
    const proposed = answer.ideas ?? [];
    const valid = proposed.flatMap((each) => planned(ctx, each));
    const ideas = valid.slice(0, max_pieces);
    if (valid.length < proposed.length) log(run, 'step', 'Ideas descartadas', `${proposed.length - valid.length} sin título o con un formato que no existe.`);
    if (!ideas.length) throw new InputError('El plan llegó sin ideas que se puedan usar. Reinténtalo.');
    const cut = valid.length - ideas.length;
    const [from, to] = isDay(answer.desde) && isDay(answer.hasta) && answer.desde <= answer.hasta ? [answer.desde, answer.hasta] : ['', ''];
    return { note: cut ? `${note}\n\nEl plan traía ${cut} más: el máximo de este perfil es ${max_pieces} por planificación.` : note, used, plan: { from, to, hypotheses, ideas } };
  },
};

const sameTitle = (a: unknown, b: unknown) => withoutAccents(String(a)).trim().toLowerCase() === withoutAccents(String(b)).trim().toLowerCase();

/**
 * La pieza en que se volvió una idea: la que se creó con ella o, si el plan repite uno anterior, la que el hilo ya tenía con
 * ese título. Dos ideas del plan con el mismo título, una por red, no comparten pieza: ahí también cuenta el formato.
 */
function chosenPiece(items: Item[], conversation: string, { ideas }: Plan, each: PlanIdea): Item | null {
  const { idea, item_id } = each;
  const created = items.find(({ id }) => id === item_id);
  if (created) return created;
  const twins = ideas.filter((other) => other !== each && sameTitle(other.idea.title, idea.title));
  const same = items.filter((item) => item.conversation_id === conversation && sameTitle(item.title, idea.title) && !twins.some((twin) => twin.item_id === item.id));
  return same.find(({ format }) => format === idea.format) ?? (twins.length ? null : (same[0] ?? null));
}

const piecesOf = (ctx: Context, profile: string) => ctx.store.listItems().filter(({ profile_id }) => profile_id === profile);

/** Una idea elegida, y lo que cambia solo en su pieza. */
type Choice = { number: number; format?: Format; note: string };

function readChoice(value: unknown): Choice {
  const { numero, formato, indicacion } = (typeof value === 'number' ? { numero: value } : (value ?? {})) as Record<string, unknown>;
  const format = formato ? FORMATS.find((each) => each === formato) : undefined;
  if (formato && !format) throw new InputError(`El formato «${formato}» no existe.`);
  return { number: Number(numero), format, note: typeof indicacion === 'string' ? indicacion.trim() : '' };
}

/** La pieza de una idea elegida. `before`: ya existía. `note`: lo que quien la pidió tiene que saber. */
export type Chosen = { piece: Item; before: boolean; note: string };

/**
 * Crea las piezas de las ideas elegidas de un plan y las liga a su hilo. Una que ya es pieza se devuelve como está. Siguen
 * el camino de cualquier idea nueva, con sus automatizaciones: nada queda aprobado para publicar ni programado.
 */
export function createPieces(ctx: Context, profile: string, id: string, choices: unknown): Chosen[] {
  const assignment = ctx.store.coordination.assignment(profile, id);
  if (!assignment) throw new InputError('No existe ese plan en este perfil.', 404);
  const target = planTarget(ctx, profile);
  if (!assignment.plan?.ideas.length || !target) throw new InputError('Ese encargo no tiene ideas para elegir.', 409);
  if (!Array.isArray(choices) || !choices.length) throw new InputError('Elige al menos una idea.');
  const { conversation_id, message_id } = assignment;
  const pieces: Chosen[] = [];
  ctx.store.coordination.changePlan(id, (saved) => {
    const ideas = [...saved.ideas];
    for (const { number, format, note } of choices.map(readChoice)) {
      const chosen = ideas[number - 1];
      if (!chosen) throw new InputError(`El plan no tiene la idea ${number}.`, 404);
      const existing = chosenPiece(piecesOf(ctx, profile), conversation_id, { ...saved, ideas }, chosen);
      if (existing) {
        const ignored = note || (format && format !== existing.format);
        pieces.push({ piece: existing, before: true, note: ignored ? 'Ya era una pieza, así que lo que cambia no se aplicó: ajusta esa pieza.' : '' });
      } else {
        const idea = {
          ...chosen.idea,
          message: [chosen.idea.message, note && `Solo en esta pieza: ${note}`].filter(Boolean).join('\n\n'),
          format: format ?? chosen.idea.format,
          // Pudo pasar desde que se propuso.
          scheduled_at: instant(ctx, chosen.idea.scheduled_at),
        };
        const { created, rejected } = createIdeas(ctx, target, [idea], { conversation_id, message_id });
        if (!created.length) throw new InputError(`La idea ${number} no se pudo crear: ${rejected.join('; ')}.`);
        pieces.push({ piece: created[0], before: false, note: '' });
      }
      ideas[number - 1] = { ...chosen, item_id: pieces[pieces.length - 1].piece.id };
    }
    return { ...saved, ideas };
  });
  return pieces;
}

/** El plan con la agenda y las piezas de ahora. */
export function planView(ctx: Context, { profile_id, conversation_id }: Assignment, saved: Plan): PlanView {
  const { timezone } = ctx.config;
  const { from, to, hypotheses, ideas } = saved;
  if (!ideas.length) return { hypotheses, period: '', free: [], produces: false, ideas: [] };
  const day = new Intl.DateTimeFormat('es', { timeZone: 'UTC', day: 'numeric', month: 'long' });
  const moment = new Intl.DateTimeFormat('es', { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
  const items = piecesOf(ctx, profile_id);
  const minute = (iso: unknown) => String(iso ?? '').slice(0, 16);
  const local = (iso: string) => localClock(new Date(iso), timezone);
  const views = ideas.map((each, index): PlanView['ideas'][number] => {
    const { idea, reason } = each;
    const at = String(idea.scheduled_at ?? '');
    const piece = chosenPiece(items, conversation_id, saved, each);
    /** Lo que ya tiene fecha ese día y las otras ideas a la misma hora: lo que se elige junto sale junto. */
    const clashes = !at ? [] : [
      ...items
        .filter((item) => item.id !== piece?.id && item.scheduled_at && local(item.scheduled_at).date === local(at).date && !ideas.some(({ item_id }) => item_id === item.id))
        .map(({ title, scheduled_at }) => (minute(scheduled_at) === minute(at) ? `Coincide con «${title}», a la misma hora.` : `Ese día también está «${title}», a las ${local(scheduled_at as string).time}.`)),
      ...ideas.flatMap((other, position) => (other !== each && minute(other.idea.scheduled_at) === minute(at) ? [`La idea ${position + 1} tiene la misma hora.`] : [])),
    ];
    return {
      number: index + 1,
      title: String(idea.title),
      message: String(idea.message ?? ''),
      format: idea.format as Format,
      when: at && moment.format(new Date(at)),
      reason,
      clashes,
      piece: piece && cardPiece(ctx, piece),
    };
  });
  const taken = ideas.map(({ idea }) => minute(idea.scheduled_at));
  return {
    hypotheses,
    period: from ? day.formatRange(new Date(from), new Date(to)) : '',
    free: from ? agendaOf(ctx, profile_id, from, to).free.filter((iso) => !taken.includes(minute(iso))).map((iso) => moment.format(new Date(iso))) : [],
    produces: automations.onStatus(ctx.store, 'idea').some(({ action }) => action === 'produce'),
    ideas: views,
  };
}
