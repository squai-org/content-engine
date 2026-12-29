/** Lo que el coordinador puede hacer con los aprendizajes: preparar la tarjeta. Guardar, corregir o retirar lo decide la persona. */
import type { TurnTool } from './coordinator-tools.ts';
import { LEARNING_SCOPES } from './domain.ts';
import { draftFromChat, LEARNING_CHANGES } from './learning-cards.ts';
import { propose } from './proposals.ts';

const string = { type: 'string' };
const DESTINATION = { ...string, description: 'El id del documento o la skill del perfil donde la persona pidió guardarlo, como lo devuelve `buscar`; vacío si no dijo dónde.' };

function offered({ run: { ctx }, profile, message }: Parameters<TurnTool['run']>[0], kind: string, args: Record<string, unknown>) {
  const { id, status, summary } = propose(ctx, { profile_id: profile, conversation_id: message.conversation_id, message_id: message.id }, kind, args);
  return { propuesta: id, estado: status, titulo: summary.title };
}

export const LEARNING_TOOLS: TurnTool[] = [
  {
    name: 'proponer_aprendizaje',
    description: 'Prepara guardar como aprendizaje del perfil una regla que dictó la persona, o cambia una propuesta de aprendizaje abierta, y se lo muestra para que lo confirme. No lo guarda.',
    inputSchema: {
      type: 'object',
      properties: {
        propuesta: { ...string, description: 'El id de la propuesta de aprendizaje abierta que se cambia; vacío para una nueva.' },
        texto: { ...string, description: 'La regla, en una frase. Al cambiar una propuesta, vacío si la frase queda igual.' },
        alcance: { ...string, enum: [...LEARNING_SCOPES, ''], description: 'A qué piezas llega: todas (`global`), un formato o un servicio. Al cambiar una propuesta, vacío si queda igual.' },
        valor: { ...string, description: 'El formato o el servicio del alcance; vacío con `global`.' },
        pieza: { ...string, description: 'El id de la pieza de la que sale; vacío si no sale de una.' },
        motivo: { ...string, description: 'Por qué, con lo que dijo la persona.' },
        destino: DESTINATION,
      },
      required: ['propuesta', 'texto', 'alcance', 'valor', 'pieza', 'motivo', 'destino'],
      additionalProperties: false,
    },
    run: (turn, args) => offered(turn, 'aprendizaje', { aprendizaje: draftFromChat(turn.run.ctx, turn.profile, args), destino: args.destino }),
  },
  {
    name: 'proponer_cambio_aprendizaje',
    description: 'Prepara corregir, retirar o promover a un documento o skill del perfil un aprendizaje ya aprobado, y se lo muestra a la persona para que lo confirme.',
    inputSchema: {
      type: 'object',
      properties: {
        aprendizaje: { ...string, description: 'Su id, como lo devuelve `buscar` en la sección `memoria`: `memoria:learning/<número>`.' },
        accion: { ...string, enum: [...LEARNING_CHANGES] },
        texto: { ...string, description: 'Con `corregir`, cómo queda entero; vacío en las demás.' },
        destino: { ...DESTINATION, description: `Con \`promover\`. ${DESTINATION.description}` },
      },
      required: ['aprendizaje', 'accion', 'texto', 'destino'],
      additionalProperties: false,
    },
    run: (turn, args) => offered(turn, 'cambio-aprendizaje', args),
  },
];
