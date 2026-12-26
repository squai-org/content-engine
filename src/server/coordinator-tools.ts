/**
 * Lo que el coordinador puede hacer en un turno. Una capacidad nueva es una entrada en `COORDINATOR_TOOLS`: si tiene
 * consecuencias, llama a `propose` y la persona confirma; si la hace un especialista, llama a `assign`. El perfil, el
 * hilo y el mensaje salen del turno, nunca de los argumentos.
 */
import type { Run } from './agents.ts';
import { assign, resume } from './assignments.ts';
import { type Opened, readTools } from './catalog.ts';
import * as connections from './connections.ts';
import { consultResults } from './coordinator-results.ts';
import { type Assignment, InputError, type Message, PROFILE_TYPES, RESOURCE_KINDS } from './domain.ts';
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

function proposed(turn: Turn, kind: string, args: Record<string, unknown>) {
  const { id, status, summary } = propose(turn.run.ctx, originOf(turn), kind, args);
  return { propuesta: id, estado: status, titulo: summary.title };
}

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
    name: 'proponer_publicacion',
    description:
      'Prepara la aprobación de una pieza terminada para que salga ahora o en una fecha, y se la muestra a la persona para que la confirme. No la aprueba, programa ni publica.',
    inputSchema: {
      type: 'object',
      properties: {
        pieza: { ...string, description: 'El id de la pieza.' },
        cuando: { ...string, description: '«ahora», o la fecha y la hora locales que dijo la persona, como AAAA-MM-DD HH:MM. Vacío para la fecha que la pieza ya tiene.' },
      },
      required: ['pieza', 'cuando'],
      additionalProperties: false,
    },
    run(turn, args) {
      return proposed(turn, 'publicar', args);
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
    name: 'proponer_cambio',
    description:
      'Prepara un cambio permanente en uno o varios archivos y se lo muestra a la persona para que lo confirme. No lo aplica. Sirve para cualquier archivo que devuelvan `buscar` y `abrir`: documentos, fichas, research y notas de la memoria del perfil, plantillas, skills propias, reglas de las redes, manifiesto y agentes. También vuelve a una versión guardada. Abre antes cada archivo: `anterior` debe ser su texto exacto.',
    inputSchema: {
      type: 'object',
      properties: {
        alcance: { ...string, description: 'A qué aplica, en pocas palabras: «todas las piezas», «videos educativos», «el copy de Instagram».' },
        conflicto: { ...string, description: 'Qué instrucción vigente contradice el cambio y cómo queda resuelto; vacío si no contradice ninguna.' },
        cambios: {
          type: 'array',
          description: 'Solo los fragmentos que cambian, en un mismo pedido.',
          items: {
            type: 'object',
            properties: {
              archivo: { ...string, description: 'El id del archivo, como lo devuelven `buscar` y `abrir`.' },
              anterior: { ...string, description: 'El fragmento exacto que se reemplaza; vacío para añadir.' },
              seccion: { ...string, description: 'Al añadir, el título de la sección a la que pertenece; vacío para el final del documento.' },
              instruccion: { ...string, description: 'El texto nuevo; vacío para quitar `anterior`.' },
              restaurar: { type: 'integer', description: 'El número de la versión de `historial` a la que vuelve el archivo entero, con los demás campos vacíos; 0 para cambiar el texto.' },
              borrar: { type: 'boolean', description: 'true quita entera una nota de la memoria, con los demás campos vacíos. Solo sirve para notas.' },
            },
            required: ['archivo', 'anterior', 'seccion', 'instruccion', 'restaurar', 'borrar'],
            additionalProperties: false,
          },
        },
      },
      required: ['alcance', 'conflicto', 'cambios'],
      additionalProperties: false,
    },
    run(turn, args) {
      return proposed(turn, 'archivo', args);
    },
  },
  {
    name: 'proponer_deshacer_memoria',
    description:
      'Claude ordena solo sus notas de la memoria: une las repetidas y retira las que ya no aplican. Prepara deshacer una de esas veces y se lo muestra a la persona para que lo confirme.',
    inputSchema: {
      type: 'object',
      properties: { orden: { type: 'integer', description: 'El número del orden; 0 para el último.' } },
      required: ['orden'],
      additionalProperties: false,
    },
    run(turn, args) {
      return proposed(turn, 'deshacer-memoria', args);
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
    name: 'proponer_recurso',
    description: 'Prepara guardar en la Biblioteca de este perfil una imagen, forma, ícono, ilustración o fuente adjunta en este chat, para que la persona lo confirme.',
    inputSchema: {
      type: 'object',
      properties: {
        adjunto: { ...string, description: 'El id del adjunto.' },
        tipo: { ...string, enum: RESOURCE_KINDS.filter((kind) => kind !== 'logo'), description: 'Qué es. `svg` es una forma.' },
        descripcion: { ...string, description: 'Lo que la persona contó de él; vacío si no contó nada.' },
      },
      required: ['adjunto', 'tipo', 'descripcion'],
      additionalProperties: false,
    },
    run(turn, args) {
      return proposed(turn, 'recurso', args);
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
  {
    name: 'mostrar_conexion',
    description:
      'Muestra en el hilo el canal de este perfil en una red: qué cuenta tiene, si sigue conectada y el botón para conectarla o reconectarla. La persona autoriza en la red y confirma la cuenta en esa tarjeta: aquí no llegan contraseñas ni claves.',
    inputSchema: {
      type: 'object',
      properties: { red: { ...string, enum: ['instagram'] } },
      required: ['red'],
      additionalProperties: false,
    },
    run: (turn, { red }) => {
      if (red !== 'instagram') throw new InputError('Desde el chat solo se conecta Instagram.');
      return connections.show(turn.run.ctx, originOf(turn), red);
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
      return proposed(turn, 'recuperar-texto', args);
    },
  },
];

export function coordinatorTools(turn: Turn): Tool[] {
  const { ctx, signal } = turn.run;
  return [
    ...readTools({ ctx, profile: turn.profile, opened: turn.opened, editor: true }),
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
