/**
 * Herramientas propias para una ejecución del agente, como servidor MCP. Dos transportes: por stdio en un proceso aparte
 * (la revisión de HyperFrames, revision.ts) y por HTTP en este mismo proceso, para las que leen la base de datos.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Un servidor MCP como lo declara `--mcp-config` de Claude Code. */
export type StdioServer = { name: string; command: string; args: string[] };
export type HttpServer = { name: string; url: string; headers: Record<string, string> };
export type McpServer = StdioServer | HttpServer;

export type McpMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string };
};
export type ToolDeclaration = { name: string; description: string; inputSchema: object };
export type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };
export type Tool = ToolDeclaration & { run(args: Record<string, unknown>): unknown };

export const toolText = (text: string, isError = false): ToolResult => ({ content: [{ type: 'text', text }], isError });

/** La respuesta JSON-RPC a un mensaje, o null para una notificación. */
export async function answerRpc(
  name: string,
  tools: ToolDeclaration[],
  call: (tool: string, args: Record<string, unknown>) => Promise<ToolResult>,
  { id, method, params }: McpMessage,
): Promise<object | null> {
  if (id === undefined || id === null) return null;
  const reply = (result: object) => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    return reply({ protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name, version: '1.0.0' } });
  }
  if (method === 'ping') return reply({});
  if (method === 'tools/list') return reply({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
  if (method === 'tools/call') return reply(await call(params?.name ?? '', params?.arguments ?? {}));
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Método desconocido: ${method}` } };
}

const MAX_BODY = 1024 * 1024;

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error('Mensaje demasiado grande.');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function same(received: string | undefined, expected: string): boolean {
  const [a, b] = [Buffer.from(received ?? ''), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Sirve `tools` mientras dura una ejecución: solo en esta máquina, en un puerto libre y con una credencial de un solo
 * uso que deja de servir al cerrar. `explain` decide qué lee el agente de un fallo.
 */
export async function serveTools(name: string, tools: Tool[], explain: (error: unknown) => string): Promise<{ server: HttpServer; close(): void }> {
  const authorization = `Bearer ${randomBytes(32).toString('base64url')}`;
  const call = async (tool: string, args: Record<string, unknown>) => {
    const found = tools.find((candidate) => candidate.name === tool);
    if (!found) return toolText(`No existe la herramienta ${tool}.`, true);
    try {
      return toolText(JSON.stringify(await found.run(args)));
    } catch (error) {
      return toolText(explain(error), true);
    }
  };
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!same(request.headers.authorization, authorization)) return void response.writeHead(401).end();
    if (request.method !== 'POST') return void response.writeHead(405).end();
    let message: McpMessage;
    try {
      message = JSON.parse(await bodyOf(request)) as McpMessage;
    } catch {
      return void response.writeHead(400).end();
    }
    const answer = await answerRpc(name, tools, call, message);
    if (!answer) return void response.writeHead(202).end();
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
  }
  const http = createServer((request, response) => {
    handle(request, response).catch(() => response.destroy());
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  return {
    server: { name, url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`, headers: { Authorization: authorization } },
    close() {
      http.close();
      http.closeAllConnections();
    },
  };
}
