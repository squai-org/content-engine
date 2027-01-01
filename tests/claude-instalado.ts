// El Claude Code instalado contra una API falsa en esta máquina: no gasta ni sale a la red.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';

/** El que usaría la app: el de `CLAUDE_BIN` o el del PATH. */
export const claudeBin = process.env.CLAUDE_BIN ?? 'claude';
/** Falso donde no hay `claude` en el PATH: esas pruebas no corren. */
export const installed = process.platform !== 'win32' && spawnSync(claudeBin, ['--version']).status === 0;
export const realClaude = { skip: !installed && 'no hay claude en esta máquina', timeout: 120_000 };

export type Call = { name: string; input: Record<string, unknown> };
type Asked = { model: string; system?: unknown; messages: unknown[]; tools?: { name: string }[] };

/**
 * Una API que hace que el agente use esas herramientas, una por turno, y responda. `helper` son las de un subagente, que se
 * reconoce porque sus instrucciones traen SOY-SUBAGENTE. Guarda lo que recibió de cada uno. `host`: en qué dirección de esta máquina responde. Un `null` responde solo texto.
 */
export async function fakeApi(calls: (Call | null)[], helper: Call[] = [], inputTokens: () => number = () => 1, host = '127.0.0.1') {
  const requests: string[] = [];
  const helped: Asked[] = [];
  const steps = { main: 0, helper: 0 };
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (!request.url?.startsWith('/v1/messages') || request.url.includes('count_tokens')) return response.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}');
    const asked = JSON.parse(body) as Asked;
    const main = asked.tools?.some(({ name }) => name === 'StructuredOutput');
    const sub = !main && JSON.stringify(asked.system ?? '').includes('SOY-SUBAGENTE');
    if (main) requests.push(body);
    if (sub) helped.push(asked);
    const call = main ? (steps.main < calls.length ? calls[steps.main++] : (steps.main++, { name: 'StructuredOutput', input: { listo: true } })) : sub ? (helper[steps.helper++] ?? null) : null;
    const block = call ? { type: 'tool_use', id: `uso_${main ? 'a' : 'b'}_${steps.main}_${steps.helper}`, name: call.name, input: {} } : { type: 'text', text: '' };
    const delta = call ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } : { type: 'text_delta', text: 'fin' };
    const usage = { input_tokens: inputTokens(), output_tokens: 1 };
    const events = [
      { type: 'message_start', message: { id: `m${Math.random()}`, type: 'message', role: 'assistant', model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage } },
      { type: 'content_block_start', index: 0, content_block: block },
      { type: 'content_block_delta', index: 0, delta },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage },
      { type: 'message_stop' },
    ];
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
  });
  await new Promise<void>((ready) => server.listen(0, host, ready));
  return { requests, helped, url: `http://${host}:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) };
}

/** Un equipo vacío, con su `~/.claude` y un workspace, en el que corre el Claude Code de la prueba. */
export function emptyHome() {
  const home = mkdtempSync(join(tmpdir(), 'ce-real-'));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  const root = join(home, 'datos', 'workspace');
  mkdirSync(root, { recursive: true });
  return { home, root, write };
}

/** Deja que Claude Code hable solo con esa API y use solo esa carpeta personal, mientras dure la prueba. */
export function useFakeApi(t: TestContext, home: string, api: { url: string; close(): void }): void {
  t.after(api.close);
  const before = { ...process.env };
  t.after(() => { process.env = before; });
  // Los ajustes de otra sesión de Claude Code en esta máquina no son los de la app.
  for (const name of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC)_/.test(name) || name === 'CLAUDECODE') delete process.env[name];
  Object.assign(process.env, { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: 'sk-ant-falsa', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
}
