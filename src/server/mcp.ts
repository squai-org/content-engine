/** Lo mínimo de MCP por stdio que hablan los servidores propios: iniciar, listar herramientas y llamarlas. */
import { createInterface } from 'node:readline';

/** Un servidor MCP por stdio, como lo declara `--mcp-config` de Claude Code. */
export type McpServer = { name: string; command: string; args: string[] };
export type McpMessage = { jsonrpc?: string; id?: string | number | null; method?: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } };
export type McpContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export type McpResult = { content: McpContent[]; isError: boolean };

/** Responde un mensaje; null para las notificaciones, que no llevan respuesta. */
export async function answerMessage(
  name: string,
  tools: object[],
  call: (tool: string, args: Record<string, unknown>) => McpResult | Promise<McpResult>,
  { id, method, params }: McpMessage,
): Promise<object | null> {
  if (id === undefined || id === null) return null;
  const reply = (result: object) => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    return reply({ protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name, version: '1.0.0' } });
  }
  if (method === 'ping') return reply({});
  if (method === 'tools/list') return reply({ tools });
  if (method === 'tools/call') return reply(await call(params?.name ?? '', params?.arguments ?? {}));
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Método desconocido: ${method}` } };
}

/** Sirve MCP por stdio: un mensaje JSON por línea, como lo habla Claude Code. */
export function serveMcp(answer: (message: McpMessage) => Promise<object | null>): void {
  createInterface({ input: process.stdin }).on('line', async (line) => {
    if (!line.trim()) return;
    let message: McpMessage;
    try {
      message = JSON.parse(line) as McpMessage;
    } catch {
      return;
    }
    const response = await answer(message);
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  });
}
