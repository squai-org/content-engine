/**
 * Lo que el coordinador puede hacer en un turno. Una capacidad nueva es una entrada en `COORDINATOR_TOOLS`: si tiene
 * consecuencias, llama a `propose` y la persona confirma; si la hace un especialista, llama a `assign`. El perfil, el
 * hilo y el mensaje salen del turno, nunca de los argumentos.
 */
import type { Run } from './agents.ts';
import { assign, resume } from './assignments.ts';
import { type Opened, readTools } from './catalog.ts';
import { consultResults } from './coordinator-results.ts';
import { type Assignment, InputError, type Message, PROFILE_TYPES } from './domain.ts';
import type { Tool, ToolDeclaration } from './mcp.ts';
import { propose } from './proposals.ts';

/** Cuántos encargos puede abrir un solo mensaje. */
const MAX_ASSIGNMENTS = 5;

export type Turn = {
  run: Run;
  profile: string;
  message: Message;
  opened: Map<string, Opened>;
  /** Encargos que este mismo mensaje ya abrió en un intento anterior y que este intento todavía no volvió a pedir. */
  earlier: Assignment[];
};
export type TurnTool = ToolDeclaration & { run(turn: Turn, args: Record<string, unknown>): unknown };

export const originOf = ({ profile, message }: Turn) => ({ profile_id: profile, conversation_id: message.conversation_id, message_id: message.id });

/**
 * Un turno cortado se repite entero, y el agente vuelve a pedir lo mismo con otras palabras. Lo que ese mensaje ya
 * encargó se devuelve en vez de encargarse otra vez.
 */
function once(turn: Turn, kind: string, brief: unknown): Assignment | null {
  const same = turn.earlier.filter((assignment) => assignment.kind === kind);
  const found = same.find((assignment) => assignment.brief === brief) ?? same[0];
  if (!found) return null;
  turn.earlier.splice(turn.earlier.indexOf(found), 1);
  return found;
}

const string = { type: 'string' };

export const COORDINATOR_TOOLS: TurnTool[] = [
  {
    name: 'encargar_idea',
    description:
      'Encarga al planner una idea de contenido para este perfil. El resultado aparece solo en el hilo cuando termine: no lo esperes ni lo inventes. Úsala una vez por idea pedida.',
    inputSchema: {
      type: 'object',
      properties: {
        encargo: { ...string, description: 'Qué quiere la persona, con sus condiciones y lo ya decidido en el hilo. El planner no ve la conversación.' },
        referencias: { type: 'array', items: string, description: 'Los id de `buscar` que la persona señaló o que hacen falta. Vacío si no hay.' },
      },
      required: ['encargo', 'referencias'],
      additionalProperties: false,
    },
    run(turn, { encargo, referencias }) {
      const { ctx } = turn.run;
      const before = once(turn, 'idea', encargo);
      if (before) return { encargo: before.id, estado: before.status, pedido: before.brief, ya_existia: true };
      if (ctx.store.coordination.assignments(turn.message.conversation_id).filter(({ message_id }) => message_id === turn.message.id).length >= MAX_ASSIGNMENTS) {
        throw new InputError(`Un mensaje admite hasta ${MAX_ASSIGNMENTS} encargos.`);
      }
      // Las piezas que citó la persona van siempre: son su versión de trabajo.
      const cited = turn.message.refs.map(({ id }) => `piezas:${id}`);
      const refs = [...new Set([...cited, ...(Array.isArray(referencias) ? referencias : [])])];
      const { id, status } = assign(ctx, originOf(turn), 'idea', { brief: encargo, refs });
      return { encargo: id, estado: status };
    },
  },
  {
    name: 'retomar_encargo',
    description: 'Sigue un encargo de este hilo que quedó con una pregunta, falló o se detuvo. No crea otro.',
    inputSchema: {
      type: 'object',
      properties: { encargo: { ...string, description: 'El id del encargo.' }, aclaracion: { ...string, description: 'Lo que respondió o cambió la persona; vacío si no cambió nada.' } },
      required: ['encargo', 'aclaracion'],
      additionalProperties: false,
    },
    run({ run: { ctx }, profile, message }, { encargo, aclaracion }) {
      const found = ctx.store.coordination.assignment(profile, String(encargo));
      if (found?.conversation_id !== message.conversation_id) throw new InputError('No existe ese encargo en este hilo.', 404);
      const { id, status } = resume(ctx, found, typeof aclaracion === 'string' ? aclaracion.trim() : '');
      return { encargo: id, estado: status };
    },
  },
  {
    name: 'consultar_resultados',
    description:
      'Lee las métricas de las publicaciones de este perfil y las muestra en una tarjeta del hilo. Sin argumentos usa el período reciente. `sugerencia` ofrece un siguiente encargo sin crearlo.',
    inputSchema: {
      type: 'object',
      properties: {
        desde: { ...string, description: 'Primer día, AAAA-MM-DD.' },
        hasta: { ...string, description: 'Último día, AAAA-MM-DD.' },
        red: { ...string, description: 'instagram o linkedin.' },
        cuenta: { ...string, description: 'El id de cuenta que devolvió una consulta anterior; requiere red.' },
        pieza: { ...string, description: 'El id de una pieza.' },
        sugerencia: { ...string, description: 'El siguiente encargo que propones, en una o dos frases.' },
      },
      additionalProperties: false,
    },
    run(turn, args) {
      return consultResults(turn.run.ctx, originOf(turn), args);
    },
  },
  {
    name: 'proponer_produccion',
    description: 'Prepara la producción de una pieza y se la muestra a la persona para que la confirme. No la produce.',
    inputSchema: {
      type: 'object',
      properties: { pieza: { ...string, description: 'El id de la pieza.' } },
      required: ['pieza'],
      additionalProperties: false,
    },
    run(turn, args) {
      const { id, status, summary } = propose(turn.run.ctx, originOf(turn), 'producir', args);
      return { propuesta: id, estado: status, titulo: summary.title };
    },
  },
  {
    name: 'proponer_alta_perfil',
    description: 'Prepara el alta de un perfil (una marca nueva) y se la muestra a la persona para que la confirme. No lo crea.',
    inputSchema: {
      type: 'object',
      properties: {
        nombre: { ...string, description: 'El nombre del perfil, como lo dio la persona.' },
        tipo: { ...string, enum: [...PROFILE_TYPES], description: 'Si es una empresa o una persona.' },
      },
      required: ['nombre', 'tipo'],
      additionalProperties: false,
    },
    run(turn, args) {
      const { id, status, summary } = propose(turn.run.ctx, originOf(turn), 'crear_perfil', args);
      return { propuesta: id, estado: status, titulo: summary.title };
    },
  },
];

export function coordinatorTools(turn: Turn): Tool[] {
  const { ctx, signal } = turn.run;
  return [
    ...readTools({ ctx, profile: turn.profile, opened: turn.opened }),
    ...COORDINATOR_TOOLS.map((tool) => ({
      ...tool,
      run(args: Record<string, unknown>) {
        // Un turno detenido no deja nada más hecho.
        signal?.throwIfAborted();
        return tool.run(turn, args);
      },
    })),
  ];
}
