/**
 * Investigar y planear desde el chat. Una investigación devuelve hallazgos con sus fuentes; un plan trae además ideas
 * numeradas, y ninguna es una pieza hasta que la persona la elige. Qué se propone lo decide el planner; aquí se cuida que
 * elegir dos veces lo mismo no repita la pieza y que la agenda que se muestra sea la de ahora.
 */
import { agendaOf, isDay } from './agenda.ts';
import { ask, createIdeas, log, planTarget, type Run } from './agents.ts';
import type { AssignmentKind } from './assignments.ts';
import type { Opened } from './catalog.ts';
import type { Context } from './context.ts';
import { type Assignment, FORMATS, type Format, InputError, type Item, localClock, normalizeFormat, type Plan, type PlanIdea, type PlanView, type UsedReference, withoutAccents } from './domain.ts';
import { IDEA, planningBrief, REFERENCES_SCHEMA, usedOf } from './ideas.ts';
import type { HttpServer } from './mcp.ts';
import { type CitedSource, SOURCES_SCHEMA } from './web-sources.ts';

const string = { type: 'string' };
const FINDINGS = {
  aclaracion: { ...string, description: 'Una pregunta concreta si falta algo que cambie el resultado; si no, cadena vacía.' },
  resumen: { ...string, description: 'Para la persona, en Markdown sencillo: qué encontraste y qué significa para su pedido. Di qué afirmación sale de qué fuente.' },
  hipotesis: { type: 'array', items: string, description: 'Lo que supusiste y ninguna fuente respalda, una frase cada una. Vacío si no supusiste nada.' },
  referencias: REFERENCES_SCHEMA,
  fuentes: SOURCES_SCHEMA,
};
const schemaOf = (properties: object) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const RESEARCH_SCHEMA = schemaOf(FINDINGS);
const PLAN_SCHEMA = schemaOf({
  ...FINDINGS,
  desde: { ...string, description: 'El primer día que cubre el plan, AAAA-MM-DD.' },
  hasta: { ...string, description: 'El último día, AAAA-MM-DD.' },
  ideas: {
    type: 'array',
    description: 'Las ideas entre las que elige la persona, en el orden en que las propones. Vacío solo si hay aclaracion.',
    items: schemaOf({ ...IDEA.properties, motivo: { ...string, description: 'Por qué esta idea y por qué en esa fecha, en una o dos frases.' } }),
  },
});
type Answer = {
  aclaracion?: string;
  resumen?: string;
  hipotesis?: string[];
  referencias?: { id: string; motivo: string }[];
  fuentes?: CitedSource[];
  desde?: string;
  hasta?: string;
  ideas?: (Record<string, unknown> & { motivo?: string })[];
};

type Found = { answer: Answer; note: string; hypotheses: string[]; used: UsedReference[] };

/** Lo que el planner responde a un encargo que no crea piezas. */
async function consult(run: Run, assignment: Assignment, server: HttpServer, opened: Map<string, Opened>, schema: object, lines: (name: string) => string[]): Promise<{ question: string } | Found> {
  const target = planTarget(run.ctx, assignment.profile_id);
  if (!target) throw new InputError('El perfil ya no existe.', 404);
  const prompt = [...lines(target.profile.name), ...planningBrief(run, assignment, target)].join('\n\n');
  const answer = await ask<Answer>(run, prompt, schema, { noTools: true, web: true, servers: [server], drafts: true });
  const question = answer?.aclaracion?.trim();
  if (question) return { question };
  const note = answer?.resumen?.trim() ?? '';
  if (!note) throw new Error('El planner no devolvió un resumen ni una pregunta.');
  const hypotheses = (answer.hipotesis ?? []).map((text) => text.trim()).filter(Boolean);
  // Lo que abrió sin citarlo también cuenta: así se sabe con qué versión de la estrategia se planeó.
  const cited = usedOf(run, answer, opened);
  const used = [...cited, ...[...opened.values()].filter(({ id }) => !cited.some((source) => source.id === id)).map((source) => ({ ...source, reason: '' }))];
  return { answer, note, hypotheses, used };
}

export const investigacion: AssignmentKind = {
  agent: 'planner',
  async run(run, assignment, server, opened) {
    const found = await consult(run, assignment, server, opened, RESEARCH_SCHEMA, (name) => [
      `Investiga para ${name}, según este encargo del coordinador. Solo se te pide investigar: no propongas piezas ni un calendario.`,
      'Quédate dentro de lo que pide el encargo. Separa lo que dice una fuente de lo que supones.',
    ]);
    if ('question' in found) return found;
    const { note, used, hypotheses } = found;
    return { note, used, plan: { from: '', to: '', hypotheses, ideas: [] } };
  },
};

const instant = ({ scheduled_at }: Record<string, unknown>) => {
  const at = scheduled_at ? new Date(String(scheduled_at)) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toISOString() : '';
};

/** Una idea del planner como la guarda el plan; nada si no tiene título o su formato no existe. */
function planned({ motivo, ...idea }: NonNullable<Answer['ideas']>[number]): PlanIdea[] {
  const title = String(idea.title ?? '').trim();
  const format = normalizeFormat(idea.format);
  return title && format ? [{ idea: { ...idea, title, format, scheduled_at: instant(idea) }, reason: motivo?.trim() ?? '', item_id: null }] : [];
}

export const plan: AssignmentKind = {
  agent: 'planner',
  async run(run, assignment, server, opened) {
    const { ctx } = run;
    const { profile_id, conversation_id } = assignment;
    const { pieces, slots, max_pieces } = ctx.store.getPlanning(profile_id);
    const earlier = ctx.store.coordination.assignments(conversation_id).flatMap(({ plan: before }) => before?.ideas ?? []);
    const found = await consult(run, assignment, server, opened, PLAN_SCHEMA, (name) => [
      `Arma un plan de contenido para ${name}, según este encargo del coordinador. Es una propuesta: la persona elige qué ideas se vuelven piezas, y nada de lo que propongas se programa ni se publica.`,
      [
        'Consulta la estrategia si existe, y la ficha, los documentos y el research que sirvan al encargo. Si no hay estrategia, planea con lo que haya y no la inventes.',
        'Mira la agenda de esos días con `ver_agenda`: lo que ya tiene fecha no se mueve. Propón fecha solo si el encargo la necesita, y explica en `resumen` los huecos que quedan y los choques.',
        slots.length ? `Ritmo que prefiere el perfil: ${pieces} piezas por semana. El encargo o la estrategia pueden pedir otro.` : 'El perfil no ha dicho qué ritmo ni qué horarios prefiere: no los supongas como suyos.',
        `Un plan trae hasta ${max_pieces} ideas.`,
      ].join('\n'),
      ...(earlier.length ? [`Ya se propuso en este hilo. No lo repitas, salvo que el encargo pida retomarlo:\n${earlier.map(({ idea, item_id }) => `- ${idea.title}${item_id ? ' (ya es una pieza)' : ''}`).join('\n')}`] : []),
    ]);
    if ('question' in found) return found;
    const { answer, note, used, hypotheses } = found;
    const proposed = answer.ideas ?? [];
    const ideas = proposed.flatMap(planned).slice(0, max_pieces);
    if (ideas.length < proposed.length) log(run, 'step', 'Ideas descartadas', `${proposed.length - ideas.length} sin título, con un formato que no existe o por encima del máximo de ${max_pieces}.`);
    if (!ideas.length) throw new InputError('El plan llegó sin ideas que se puedan usar. Reinténtalo.');
    const [from, to] = isDay(answer.desde) && isDay(answer.hasta) && answer.desde <= answer.hasta ? [answer.desde, answer.hasta] : ['', ''];
    return { note, used, plan: { from, to, hypotheses, ideas } };
  },
};

const sameTitle = (a: unknown, b: unknown) => withoutAccents(String(a)).trim().toLowerCase() === withoutAccents(String(b)).trim().toLowerCase();

/** La pieza en que se volvió una idea: la que se creó con ella o la que el hilo ya tenía con ese título. */
function pieceOf(ctx: Context, { profile_id, conversation_id }: Assignment, { idea, item_id }: PlanIdea): Item | null {
  const created = item_id ? ctx.store.getItem(item_id) : null;
  if (created?.profile_id === profile_id) return created;
  return ctx.store.listItems().find((item) => item.profile_id === profile_id && item.conversation_id === conversation_id && sameTitle(item.title, idea.title)) ?? null;
}

/** Una idea elegida, y lo que cambia solo en su pieza. */
export type Choice = { number: number; format?: Format; note?: string };

function readChoice(value: unknown): Choice {
  const { numero, formato, indicacion } = (typeof value === 'number' ? { numero: value } : (value ?? {})) as Record<string, unknown>;
  const format = formato ? FORMATS.find((each) => each === formato) : undefined;
  if (formato && !format) throw new InputError(`El formato «${formato}» no existe.`);
  return { number: Number(numero), format, note: typeof indicacion === 'string' ? indicacion.trim() : '' };
}

/**
 * Crea las piezas de las ideas elegidas de un plan y las liga a su hilo. Una que ya es pieza se devuelve como está. Siguen
 * el camino de cualquier idea: nada queda aprobado ni programado.
 */
export function createPieces(ctx: Context, profile: string, id: string, choices: unknown): Item[] {
  const assignment = ctx.store.coordination.assignment(profile, id);
  if (!assignment) throw new InputError('No existe ese plan en este perfil.', 404);
  const target = planTarget(ctx, profile);
  if (!assignment.plan?.ideas.length || !target) throw new InputError('Ese encargo no tiene ideas para elegir.', 409);
  if (!Array.isArray(choices) || !choices.length) throw new InputError('Elige al menos una idea.');
  const { conversation_id, message_id } = assignment;
  const pieces: Item[] = [];
  ctx.store.coordination.changePlan(id, (saved) => {
    const ideas = [...saved.ideas];
    for (const { number, format, note } of choices.map(readChoice)) {
      const chosen = ideas[number - 1];
      if (!chosen) throw new InputError(`El plan no tiene la idea ${number}.`, 404);
      let piece = pieceOf(ctx, assignment, chosen);
      if (!piece) {
        const message = [chosen.idea.message, note && `Solo en esta pieza: ${note}`].filter(Boolean).join('\n\n');
        const { created, rejected } = createIdeas(ctx, target, [{ ...chosen.idea, message, format: format ?? chosen.idea.format }], { conversation_id, message_id });
        if (!created.length) throw new InputError(`La idea ${number} no se pudo crear: ${rejected.join('; ')}.`);
        [piece] = created;
      }
      ideas[number - 1] = { ...chosen, item_id: piece.id };
      pieces.push(piece);
    }
    return { ...saved, ideas };
  });
  return pieces;
}

/** El plan con la agenda y las piezas de ahora. `piece` la convierte quien arma la tarjeta. */
export function planView(ctx: Context, assignment: Assignment, saved: Plan): Omit<PlanView, 'ideas'> & { ideas: (Omit<PlanView['ideas'][number], 'piece'> & { piece: Item | null })[] } {
  const { timezone } = ctx.config;
  const { from, to, hypotheses, ideas } = saved;
  const day = new Intl.DateTimeFormat('es', { timeZone: 'UTC', day: 'numeric', month: 'long' });
  const moment = new Intl.DateTimeFormat('es', { timeZone: timezone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
  const free = from ? agendaOf(ctx, assignment.profile_id, from, to).free : [];
  const chosen = ideas.map(({ idea }) => instant(idea).slice(0, 16));
  return {
    hypotheses,
    period: from ? day.formatRange(new Date(from), new Date(to)) : '',
    free: free.filter((iso) => !chosen.includes(iso.slice(0, 16))).map((iso) => moment.format(new Date(iso))),
    ideas: ideas.map((each, index) => {
      const { idea, reason } = each;
      const piece = pieceOf(ctx, assignment, each);
      const at = instant(idea);
      return {
        number: index + 1,
        title: String(idea.title),
        message: String(idea.message ?? ''),
        format: idea.format as Format,
        when: at && moment.format(new Date(at)),
        reason,
        clashes: at && !piece ? clashes(ctx, assignment.profile_id, at) : [],
        piece,
      };
    }),
  };
}

/** Lo que el perfil ya tiene con fecha el día de una idea. */
function clashes(ctx: Context, profile: string, at: string): string[] {
  const { timezone } = ctx.config;
  const { date } = localClock(new Date(at), timezone);
  return agendaOf(ctx, profile, date, date).scheduled.map(({ title, scheduled_at }) =>
    scheduled_at?.slice(0, 16) === at.slice(0, 16)
      ? `Coincide con «${title}», a la misma hora.`
      : `Ese día también está «${title}», a las ${localClock(new Date(String(scheduled_at)), timezone).time}.`);
}
