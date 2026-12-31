/**
 * Qué agente atiende cada encargo del chat: lo dice `contexto/encargos.md`, que se cambia como cualquier archivo. Aquí solo
 * se lee y se comprueba que cada encargo tenga un agente que exista.
 */
import { INITIAL_FILES } from './initial-files.ts';

/** El archivo dentro de la carpeta del manifiesto. */
export const ATTENDANTS = 'encargos.md';

const linesOf = (text: string) => [...text.matchAll(/^[-*][ \t]+([^:\r\n]+):(.*)$/gm)].map(([, kind, agent]) => [kind.trim(), agent.trim()] as const);
const FACTORY = new Map(linesOf(INITIAL_FILES[`contexto/${ATTENDANTS}`]));

/** Por qué el documento dejaría un encargo sin quien lo atienda; null si sirve. */
export function attendantsProblem(text: string, exists: (agent: string) => boolean): string | null {
  const lines = linesOf(text);
  const kinds = lines.map(([kind]) => kind);
  const unknown = kinds.find((kind) => !FACTORY.has(kind));
  if (unknown) return `«${unknown}» no es un encargo de esta lista: ${[...FACTORY.keys()].join(', ')}.`;
  const repeated = kinds.find((kind, index) => kinds.indexOf(kind) !== index);
  if (repeated) return `El documento nombra «${repeated}» dos veces.`;
  const missing = [...FACTORY.keys()].find((kind) => !kinds.includes(kind));
  if (missing) return `El documento no diría quién atiende «${missing}».`;
  const absent = lines.find(([, agent]) => !exists(agent));
  return absent ? `«${absent[0]}» quedaría con el agente «${absent[1]}», que no existe.` : null;
}

/** El agente que atiende ese encargo; el de fábrica si el documento ya no nombra uno que exista. */
export function attendantOf(kind: string, text: string | null, exists: (agent: string) => boolean): string {
  const named = new Map(linesOf(text ?? '')).get(kind);
  const agent = named && exists(named) ? named : FACTORY.get(kind);
  if (!agent) throw new Error(`Nadie atiende el encargo «${kind}».`);
  return agent;
}
