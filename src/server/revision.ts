/**
 * Revisión visual del productor: las operaciones de `FolderReviewer` (composicion.ts) como herramientas MCP de una
 * sola carpeta. El adapter de Claude Code (claude.ts) lanza este archivo como servidor MCP por stdio con la carpeta de
 * la pieza fija en sus argumentos: el productor solo elige qué operación y en qué instantes, nunca rutas ni opciones
 * de la consola. Qué mirar en las capturas y cómo corregir es de la skill de composición, no de aquí.
 */
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { FolderReviewer } from './composicion.ts';
import { type FolderConfig, folderReviewer } from './engines.ts';

/** El nombre del servidor: sus herramientas llegan al agente como `mcp__hyperframes__<operación>`. */
export const REVIEW_SERVER = 'hyperframes';

/** Un servidor MCP por stdio, como lo declara `--mcp-config` de Claude Code. */
export type McpServer = { name: string; command: string; args: string[] };

/** El servidor de revisión para la carpeta `dir`, con la misma config de render que el servidor. */
export function reviewServer(config: FolderConfig, dir: string): McpServer {
  const fixed = { dir, dataDir: config.dataDir, ffmpegPath: config.ffmpegPath, headlessShellPath: config.headlessShellPath };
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

type Message = { jsonrpc?: string; id?: string | number | null; method?: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } };

const times = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((time): time is number => typeof time === 'number' && Number.isFinite(time) && time >= 0).slice(0, 24) : [];

/**
 * Atiende un mensaje JSON-RPC del protocolo MCP con las operaciones de `reviewer` sobre `dir`. Devuelve la respuesta,
 * o null para una notificación. Solo existen las cuatro operaciones, siempre sobre `dir`.
 */
export async function answerMcp(reviewer: FolderReviewer, dir: string, message: Message): Promise<object | null> {
  const { id, method, params } = message;
  if (id === undefined || id === null) return null;
  const reply = (result: object) => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    return reply({ protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: REVIEW_SERVER, version: '1.0.0' } });
  }
  if (method === 'ping') return reply({});
  if (method === 'tools/list') return reply({ tools: TOOLS });
  if (method === 'tools/call') {
    const args = params?.arguments ?? {};
    const operations: Record<string, () => Promise<{ ok: boolean; report: unknown }>> = {
      lint: () => reviewer.lint(dir),
      check: () => reviewer.check(dir, { at: times(args.at), transitions: args.transiciones === true }),
      snapshot: () => reviewer.snapshot(dir, { at: times(args.at) }),
      audio: () => reviewer.audio(dir),
    };
    const operation = operations[params?.name ?? ''];
    if (!operation) return reply({ content: [{ type: 'text', text: `No existe la operación ${params?.name}.` }], isError: true });
    try {
      const { ok, report } = await operation();
      return reply({ content: [{ type: 'text', text: JSON.stringify(report, null, 1) }], isError: !ok && !!(report as { error?: unknown })?.error });
    } catch (error) {
      return reply({ content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true });
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Método desconocido: ${method}` } };
}

/** Sirve MCP por stdio: un mensaje JSON por línea, como lo habla Claude Code. */
function serve(config: FolderConfig & { dir: string }) {
  const reviewer = folderReviewer(config);
  createInterface({ input: process.stdin }).on('line', async (line) => {
    if (!line.trim()) return;
    let message: Message;
    try {
      message = JSON.parse(line) as Message;
    } catch {
      return;
    }
    const response = await answerMcp(reviewer, config.dir, message);
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  });
}

if (import.meta.main) serve(JSON.parse(process.argv[2] ?? '{}') as FolderConfig & { dir: string });
