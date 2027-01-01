/**
 * Lo mínimo de MCP que hablan los servidores propios: iniciar, listar herramientas y llamarlas. Por stdio, en un proceso
 * aparte; o por HTTP dentro de este, para las herramientas que escriben en la base o recuerdan lo que hizo la ejecución.
 */
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createInterface } from 'node:readline';

/** Un servidor MCP como lo declara `--mcp-config` de Claude Code. */
export type StdioServer = { name: string; command: string; args: string[] };
export type HttpServer = { name: string; url: string; headers: Record<string, string> };
export type McpServer = StdioServer | HttpServer;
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

export type ToolDeclaration = { name: string; description: string; inputSchema: object };
/** Una herramienta de `serveTools`. Lo que devuelve viaja como JSON; un `McpResult`, tal cual. */
export type Tool = ToolDeclaration & { run(args: Record<string, unknown>): unknown };

const text = (value: string, isError = false): McpResult => ({ content: [{ type: 'text', text: value }], isError });
const isResult = (value: unknown): value is McpResult => typeof value === 'object' && value !== null && 'content' in value && 'isError' in value;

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

export type Served = { server: HttpServer; close(): void };

/** Sirve `tools` mientras dura una ejecución. `explain` decide qué lee el agente de un fallo. */
export function serveTools(name: string, tools: Tool[], explain: (error: unknown) => string): Promise<Served> {
  const declared = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  const call = async (tool: string, args: Record<string, unknown>) => {
    const found = tools.find((candidate) => candidate.name === tool);
    if (!found) return text(`No existe la herramienta ${tool}.`, true);
    try {
      const result = await found.run(args);
      return isResult(result) ? result : text(JSON.stringify(result));
    } catch (error) {
      return text(explain(error), true);
    }
  };
  return serveHttp(name, (message) => answerMessage(name, declared, call, message));
}

/**
 * Lleva a HTTP un servidor por stdio mientras dura una ejecución. Su proceso lo lanza la app y no Claude: así puede leer la
 * base o dibujar, y en la sala de Claude no hace falta que exista nada de eso.
 */
export async function serveStdio({ name, command, args }: StdioServer): Promise<Served> {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map<McpMessage['id'], (answer: object) => void>();
  const failure = (id: McpMessage['id']) => ({ jsonrpc: '2.0', id, error: { code: -32000, message: `El servidor ${name} se cerró.` } });
  let closed = false;
  const end = () => {
    closed = true;
    for (const [id, answer] of waiting) answer(failure(id));
    waiting.clear();
  };
  child.on('error', end).on('exit', end);
  // Si se cerró mientras se le escribía, quien espera ya recibió el fallo.
  child.stdin.on('error', () => {});
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const answer = JSON.parse(line) as McpMessage;
      waiting.get(answer.id)?.(answer);
      waiting.delete(answer.id);
    } catch {
      // No es un mensaje.
    }
  });
  const { server, close } = await serveHttp(name, async (message) => {
    const { id } = message;
    if (closed) return failure(id);
    const answer = id === undefined || id === null ? null : new Promise<object>((resolve) => waiting.set(id, resolve));
    child.stdin.write(`${JSON.stringify(message)}\n`);
    return answer;
  });
  return {
    server,
    close() {
      close();
      child.stdin.end();
      child.kill();
    },
  };
}

/** Solo en esta máquina, en un puerto libre y con una credencial de un solo uso que deja de servir al cerrar. */
async function serveHttp(name: string, respond: (message: McpMessage) => Promise<object | null>): Promise<Served> {
  const authorization = `Bearer ${randomBytes(32).toString('base64url')}`;
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!same(request.headers.authorization, authorization)) return void response.writeHead(401).end();
    if (request.method !== 'POST') return void response.writeHead(405).end();
    let message: McpMessage;
    try {
      message = JSON.parse(await bodyOf(request)) as McpMessage;
    } catch {
      return void response.writeHead(400).end();
    }
    const answer = await respond(message);
    if (!answer) return void response.writeHead(202).end();
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
  }
  const http = createServer((request, response) => {
    handle(request, response).catch(() => response.destroy());
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  // Una ejecución que quedó colgada no impide que el proceso termine.
  http.unref();
  return {
    server: { name, url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`, headers: { Authorization: authorization } },
    close() {
      http.close();
      http.closeAllConnections();
    },
  };
}
