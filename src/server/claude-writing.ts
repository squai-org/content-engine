/**
 * Lo que Claude va escribiendo, leído de los eventos parciales de su stream (`--include-partial-messages`). Son los de la
 * API, uno por trozo: un bloque se abre, crece y se cierra. Sirve para mostrarlo mientras llega; la respuesta que se guarda
 * es la validada, al final.
 */
import type { Writing } from './agents.ts';

/** Un evento de la API de Claude dentro de una línea `stream_event`. Los tipos que no conoce se pasan por alto. */
export type StreamEvent = {
  type?: string;
  /** En `message_start`: el modelo que está respondiendo. */
  message?: { model?: string };
  content_block?: { type?: string; name?: string };
  delta?: { type?: string; thinking?: string; text?: string; partial_json?: string };
};

/** Con esta herramienta entrega Claude Code la respuesta que pide `--json-schema`. */
const ANSWER_TOOL = 'StructuredOutput';

/**
 * Las notas de avance llegan en un bloque de pensamiento propio, o en uno de texto; el razonamiento llega vacío.
 * https://platform.claude.com/docs/en/build-with-claude/thinking/progress-updates
 */
const kindOf = ({ type, name }: NonNullable<StreamEvent['content_block']>): Writing['kind'] | null =>
  type === 'thinking' || type === 'text' ? 'nota' : type === 'tool_use' && name === ANSWER_TOOL ? 'respuesta' : null;

/** Avisa con todo lo que lleva el bloque, no con el trozo: perder o repetir un aviso no descuadra el texto. */
export function writingReader(emit: (writing: Writing) => void): (event: StreamEvent) => void {
  let current: Writing | null = null;
  let blocks = 0;
  return ({ type, content_block, delta }) => {
    if (type === 'content_block_start' && content_block) {
      const kind = kindOf(content_block);
      current = kind && { kind, block: blocks++, text: '' };
      if (current) emit(current);
    } else if (type === 'content_block_delta' && current) {
      const more = delta?.thinking ?? delta?.text ?? delta?.partial_json;
      if (!more) return;
      current = { ...current, text: current.text + more };
      emit(current);
    } else if (type === 'content_block_stop') current = null;
  };
}

/** Lo que hay de un campo de texto en un JSON a medias. Un escape o un emoji cortado espera a estar completo. */
export function partialText(json: string, field: string): string {
  const start = new RegExp(`"${field}"\\s*:\\s*"`).exec(json);
  if (!start) return '';
  const rest = json.slice(start.index + start[0].length);
  const body = /^(?:[^"\\]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*/.exec(rest)?.[0] ?? '';
  try {
    // Un salto de línea sin escapar no es JSON válido, pero sin validar puede llegar.
    const text = JSON.parse(`"${body.replace(/[\u0000-\u001f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`) as string;
    return text.replace(/[\ud800-\udbff]$/, '');
  } catch {
    return '';
  }
}
