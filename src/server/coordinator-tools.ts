/**
 * Lo que el coordinador puede hacer en un turno. Una capacidad nueva es una entrada en `COORDINATOR_TOOLS`: si tiene
 * consecuencias, llama a `propose` y la persona confirma; si la hace un especialista, llama a `assign`. El perfil, el
 * hilo y el mensaje salen del turno, nunca de los argumentos.
 */
import type { Run } from './agents.ts';
import { assign, resume } from './assignments.ts';
import { type Opened, readTools } from './catalog.ts';
import { consultResults } from './coordinator-results.ts';
import { type Assignment, BRAND_FIELDS, BRAND_SOURCES, InputError, type Message, PROFILE_TYPES } from './domain.ts';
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

function proposed(turn: Turn, kind: string, args: Record<string, unknown>) {
  const { id, status, summary } = propose(turn.run.ctx, originOf(turn), kind, args);
  return { propuesta: id, estado: status, titulo: summary.title };
}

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
      return proposed(turn, 'producir', args);
    },
  },
  {
    name: 'proponer_ajuste',
    description: 'Prepara un cambio solo para una pieza y se lo muestra a la persona para que lo confirme. No cambia la marca ni otras piezas.',
    inputSchema: {
      type: 'object',
      properties: {
        pieza: { ...string, description: 'El id de la pieza.' },
        indicacion: { ...string, description: 'Qué cambia en ella, completo: quien la produce no ve la conversación. Un recurso se cita con la `ref` que devuelve `abrir`.' },
      },
      required: ['pieza', 'indicacion'],
      additionalProperties: false,
    },
    run(turn, args) {
      return proposed(turn, 'ajustar', args);
    },
  },
  {
    name: 'proponer_marca',
    description:
      'Prepara un cambio permanente en la marca de este perfil y se lo muestra a la persona para que lo confirme. No lo aplica. Abre antes cada documento que cambies: `anterior` debe ser su texto exacto.',
    inputSchema: {
      type: 'object',
      properties: {
        campo: { ...string, enum: Object.keys(BRAND_FIELDS), description: 'Qué parte de la marca cambia.' },
        alcance: { ...string, description: 'A qué piezas aplica, en pocas palabras: «todas las piezas», «videos educativos».' },
        conflicto: { ...string, description: 'Qué instrucción vigente contradice el cambio y cómo queda resuelto; vacío si no contradice ninguna.' },
        cambios: {
          type: 'array',
          description: 'Solo los fragmentos que cambian, en un mismo pedido.',
          items: {
            type: 'object',
            properties: {
              fuente: { ...string, enum: Object.keys(BRAND_SOURCES), description: 'El documento donde vive esa instrucción.' },
              anterior: { ...string, description: 'El fragmento exacto que se reemplaza; vacío para añadir.' },
              seccion: { ...string, description: 'Al añadir, el título de la sección a la que pertenece; vacío para el final del documento.' },
              instruccion: { ...string, description: 'El texto nuevo; vacío para quitar `anterior`.' },
            },
            required: ['fuente', 'anterior', 'seccion', 'instruccion'],
            additionalProperties: false,
          },
        },
      },
      required: ['campo', 'alcance', 'conflicto', 'cambios'],
      additionalProperties: false,
    },
    run(turn, args) {
      return proposed(turn, 'marca', args);
    },
  },
  {
    name: 'proponer_logo',
    description: 'Prepara el cambio del logo del perfil con una imagen adjunta en este chat, para que la persona lo confirme.',
    inputSchema: {
      type: 'object',
      properties: { adjunto: { ...string, description: 'El id del adjunto.' } },
      required: ['adjunto'],
      additionalProperties: false,
    },
    run(turn, args) {
      return proposed(turn, 'logo', args);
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
      return proposed(turn, 'crear_perfil', args);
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
