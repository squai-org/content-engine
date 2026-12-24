/**
 * Lo que el coordinador puede hacer en un turno. Una capacidad nueva es una entrada en `COORDINATOR_TOOLS`: si tiene
 * consecuencias, llama a `propose` y la persona confirma; si la hace un especialista, llama a `assign`. El perfil, el
 * hilo y el mensaje salen del turno, nunca de los argumentos.
 */
import type { Run } from './agents.ts';
import { assign, resume } from './assignments.ts';
import { type Opened, readTools } from './catalog.ts';
import { type Assignment, InputError, type Message } from './domain.ts';
import type { Tool, ToolDeclaration } from './mcp.ts';
import { copyToCorrect } from './lifecycle.ts';
import { propose } from './proposals.ts';
import { channelOfPiece } from './texts.ts';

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

/** Encarga un trabajo una sola vez por mensaje, con las piezas que citó la persona entre las referencias. */
function delegate(turn: Turn, kind: string, brief: unknown, asked: unknown, target?: Assignment['target']) {
  const { ctx } = turn.run;
  const before = once(turn, kind, brief);
  if (before) return { encargo: before.id, estado: before.status, pedido: before.brief, ya_existia: true };
  if (ctx.store.coordination.assignments(turn.message.conversation_id).filter(({ message_id }) => message_id === turn.message.id).length >= MAX_ASSIGNMENTS) {
    throw new InputError(`Un mensaje admite hasta ${MAX_ASSIGNMENTS} encargos.`);
  }
  // Las piezas que citó la persona van siempre: son su versión de trabajo.
  const cited = turn.message.refs.map(({ id }) => `piezas:${id}`);
  const refs = [...new Set([...cited, ...(Array.isArray(asked) ? asked : [])])];
  const { id, status } = assign(ctx, originOf(turn), kind, { brief, refs, target });
  return { encargo: id, estado: status };
}

const REFERENCES = { type: 'array', items: string, description: 'Los id de `buscar` que la persona señaló o que hacen falta. Vacío si no hay.' };
const CHANNEL = { ...string, description: 'El canal, como `perfil/red`. Vacío si la pieza sale en uno solo.' };

export const COORDINATOR_TOOLS: TurnTool[] = [
  {
    name: 'encargar_idea',
    description:
      'Encarga al planner una idea de contenido para este perfil. El resultado aparece solo en el hilo cuando termine: no lo esperes ni lo inventes. Úsala una vez por idea pedida.',
    inputSchema: {
      type: 'object',
      properties: {
        encargo: { ...string, description: 'Qué quiere la persona, con sus condiciones y lo ya decidido en el hilo. El planner no ve la conversación.' },
        referencias: REFERENCES,
      },
      required: ['encargo', 'referencias'],
      additionalProperties: false,
    },
    run: (turn, { encargo, referencias }) => delegate(turn, 'idea', encargo, referencias),
  },
  {
    name: 'encargar_texto',
    description:
      'Encarga una pieza de texto nueva para el LinkedIn de este perfil. Queda por revisar y aparece sola en el hilo cuando termine: no la esperes ni la inventes. No sirve para cambiar una que ya existe.',
    inputSchema: {
      type: 'object',
      properties: {
        encargo: { ...string, description: 'Qué quiere la persona, con sus condiciones y lo ya decidido en el hilo. Quien escribe no ve la conversación.' },
        referencias: REFERENCES,
      },
      required: ['encargo', 'referencias'],
      additionalProperties: false,
    },
    run: (turn, { encargo, referencias }) => delegate(turn, 'texto', encargo, referencias),
  },
  {
    name: 'corregir_texto',
    description:
      'Encarga otra versión del texto de una pieza en un solo canal, a partir de una versión guardada. Las demás versiones y los demás canales quedan igual. Sirve para un cambio puntual y para probar otra dirección.',
    inputSchema: {
      type: 'object',
      properties: {
        pieza: { ...string, description: 'El id de la pieza.' },
        canal: CHANNEL,
        version: { type: 'integer', description: 'De qué versión parte; 0 si es la que está en uso.' },
        pedido: { ...string, description: 'Qué se cambia y qué se conserva, con las palabras de la persona.' },
      },
      required: ['pieza', 'canal', 'version', 'pedido'],
      additionalProperties: false,
    },
    run(turn, { pieza, canal, version, pedido }) {
      const { ctx } = turn.run;
      const id = String(pieza);
      if (ctx.store.getItem(id)?.profile_id !== turn.profile) throw new InputError('No existe esa pieza en este perfil.', 404);
      // Si la persona citó una versión de esta pieza, se corrige esa y no otra.
      const cited = turn.message.refs.filter((ref) => ref.id === id).flatMap(({ copy }) => copy ?? []);
      const from = cited.length === 1 ? cited[0] : { ...channelOfPiece(ctx, id, canal), number: Number(version) || null };
      const { publication, base } = copyToCorrect(ctx, id, from.profile_id, from.network, from.number);
      return delegate(turn, 'correccion', pedido, [], {
        item_id: id, profile_id: from.profile_id, network: from.network, number: base.number, working: publication.copy_version,
      });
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
    name: 'proponer_version',
    description: 'Prepara volver a una versión guardada del texto de un canal y se la muestra a la persona para que la confirme. No la cambia.',
    inputSchema: {
      type: 'object',
      properties: {
        pieza: { ...string, description: 'El id de la pieza.' },
        canal: CHANNEL,
        version: { type: 'integer', description: 'La versión; 0 para la anterior: aquella de la que partió la que está en uso.' },
      },
      required: ['pieza', 'canal', 'version'],
      additionalProperties: false,
    },
    run(turn, args) {
      const { id, status, summary } = propose(turn.run.ctx, originOf(turn), 'recuperar-texto', args);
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
