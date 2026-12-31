/**
 * Revisión visual del productor: las operaciones de `FolderReviewer` (composicion.ts) como herramientas MCP de una
 * sola carpeta. El adapter de Claude Code (claude.ts) lanza este archivo como servidor MCP por stdio con la carpeta de
 * la pieza fija en sus argumentos: el productor solo elige qué operación y en qué instantes, nunca rutas ni opciones
 * de la consola. Qué mirar en las capturas y cómo corregir es de la skill de composición, no de aquí.
 */
import { fileURLToPath } from 'node:url';
import { answerMessage, type McpMessage, type StdioServer, serveMcp } from './mcp.ts';
import type { FolderReviewer } from './composicion.ts';
import { capturesIn, compositionPrint, lookLog } from './looks.ts';
import { type FolderConfig, folderReviewer } from './engines.ts';

/** El nombre del servidor: sus herramientas llegan al agente como `mcp__hyperframes__<operación>`. */
export const REVIEW_SERVER = 'hyperframes';

/** El servidor de revisión para la carpeta `dir`, con la misma config de render que el servidor. `looks`: dónde anota las capturas. */
export function reviewServer(config: FolderConfig, dir: string, visualOnly = false, looks?: string): StdioServer {
  const fixed = { dir, dataDir: config.dataDir, ffmpegPath: config.ffmpegPath, headlessShellPath: config.headlessShellPath, visualOnly, looks };
  return { name: REVIEW_SERVER, command: process.execPath, args: [fileURLToPath(import.meta.url), JSON.stringify(fixed)] };
}

const instants = {
  type: 'array',
  items: { type: 'number', minimum: 0 },
  maxItems: 24,
  description: 'Instantes en segundos del video.',
} as const;

const TOOLS = [
  {
    name: 'lint',
    description: 'Valida la composición de la carpeta de la pieza con `hyperframes lint` y devuelve los hallazgos en JSON.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'check',
    description:
      'Ejecuta `hyperframes check` sobre la carpeta de la pieza (lint, runtime, layout, movimiento y contraste) y devuelve el resultado estructurado en JSON. `at` añade instantes; `transiciones` muestrea cada borde de animación.',
    inputSchema: { type: 'object', properties: { at: instants, transiciones: { type: 'boolean' } }, additionalProperties: false },
  },
  {
    name: 'snapshot',
    description:
      'Captura fotogramas de la composición con `hyperframes snapshot`. Sin `at`, el juego de revisión: cada escena, una tira alrededor de cada corte y los fotogramas a ancho de móvil. Con `at`, esos instantes. Devuelve las rutas de las imágenes para abrirlas.',
    inputSchema: { type: 'object', properties: { at: instants }, additionalProperties: false },
  },
  {
    name: 'audio',
    description:
      'Renderiza un borrador MP4 de la carpeta y mide su audio con `hyperframes audio`: dónde caen los sonidos, sonoridad, picos y silencios.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

const times = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((time): time is number => typeof time === 'number' && Number.isFinite(time) && time >= 0).slice(0, 24) : [];

/**
 * Atiende un mensaje JSON-RPC del protocolo MCP con las operaciones de `reviewer` sobre `dir`. Devuelve la respuesta,
 * o null para una notificación. Solo existen las cuatro operaciones, siempre sobre `dir`.
 */
export async function answerMcp(reviewer: FolderReviewer, dir: string, message: McpMessage, visualOnly = false, looks?: string): Promise<object | null> {
  const available = visualOnly ? TOOLS.filter(tool => tool.name !== 'audio') : TOOLS;
  return answerMessage(REVIEW_SERVER, available, async (tool, args) => {
    const operations: Record<string, () => Promise<{ ok: boolean; report: unknown }>> = {
      lint: () => reviewer.lint(dir),
      check: () => reviewer.check(dir, { at: times(args.at), transitions: args.transiciones === true }),
      snapshot: async () => {
        const before = looks && compositionPrint(dir);
        const result = await reviewer.snapshot(dir, { at: times(args.at) });
        // Si la carpeta cambió mientras se capturaba, no se sabe de qué composición son las imágenes.
        if (looks && before && result.ok && compositionPrint(dir) === before) lookLog(looks).captured(before, capturesIn(result.report));
        return result;
      },
      audio: () => reviewer.audio(dir),
    };
    const operation = operations[tool];
    if (!available.some(entry => entry.name === tool)) return { content: [{ type: 'text', text: `No existe la operación ${tool}.` }], isError: true };
    try {
      const { ok, report } = await operation();
      return { content: [{ type: 'text', text: JSON.stringify(report, null, 1) }], isError: !ok && !!(report as { error?: unknown })?.error };
    } catch (error) {
      return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true };
    }
  }, message);
}

if (import.meta.main) {
  const config = JSON.parse(process.argv[2] ?? '{}') as FolderConfig & { dir: string; visualOnly?: boolean; looks?: string };
  const reviewer = folderReviewer(config);
  serveMcp((message) => answerMcp(reviewer, config.dir, message, config.visualOnly, config.looks));
}
