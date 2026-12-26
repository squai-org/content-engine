// Lo mismo que `aislamiento.test.ts`, contra el Claude Code instalado: sus permisos son los que cumplen el límite. Habla
// con una API falsa en esta máquina, así que no gasta ni sale a la red. Sin `claude` en el PATH (como en CI) no corre.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { AgentEvent, ExecutorInput } from '../src/server/agents.ts';
import { claudeExecutor } from '../src/server/claude.ts';

const installed = process.platform !== 'win32' && spawnSync('claude', ['--version']).status === 0;

type Call = { name: string; input: Record<string, unknown> };

/** Una API que hace que el agente use esas herramientas, una por turno, y responda; guarda el primer pedido que recibió. */
async function fakeApi(calls: Call[]) {
  const requests: string[] = [];
  let step = 0;
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (!request.url?.startsWith('/v1/messages') || request.url.includes('count_tokens')) return response.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}');
    const asked = JSON.parse(body) as { model: string; tools?: { name: string }[] };
    const main = asked.tools?.some(({ name }) => name === 'StructuredOutput');
    if (main) requests.push(body);
    const call = main ? (calls[step++] ?? { name: 'StructuredOutput', input: { listo: true } }) : null;
    const block = call ? { type: 'tool_use', id: `uso_${step}`, name: call.name, input: {} } : { type: 'text', text: '' };
    const delta = call ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } : { type: 'text_delta', text: 'fin' };
    const usage = { input_tokens: 1, output_tokens: 1 };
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
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  return { requests, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) };
}

test('Claude Code real: leer o buscar en otro perfil falla, y su memoria no llega', { skip: !installed && 'no hay claude en esta máquina', timeout: 120_000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ce-real-'));
  const root = join(home, 'datos', 'workspace');
  const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  const profile = (id: string) => join(root, 'bases', 'perfiles', id);
  for (const [id, decoy] of [['ana', 'PALABRA-DE-ANA'], ['bruno', 'PALABRA-DE-BRUNO']]) {
    write(join(profile(id), 'ficha.md'), decoy);
    write(join(root, '.versiones', 'bases', 'perfiles', id, 'ficha.md.json'), decoy);
  }
  write(join(root, '.claude', 'agents', 'productor.md'), '---\nname: productor\ndescription: x\ntools: Read, Glob, Grep\nmemory: user\n---\n\nEscribes.\n');
  write(join(root, 'contexto', 'manifiesto.md'), 'PALABRA-GENERAL');
  write(join(home, 'datos', 'media', 'suya', 'foto.md'), 'PALABRA-DE-SU-PIEZA');
  write(join(home, 'datos', 'media', 'otra', 'foto.md'), 'PALABRA-DE-BRUNO');
  symlinkSync(profile('bruno'), join(profile('ana'), 'enlace'));
  // Lo que Claude Code guarda para todos los perfiles, que comparten la carpeta de trabajo.
  const project = join(home, '.claude', 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'));
  write(join(project, 'hilo.jsonl'), 'PALABRA-DE-BRUNO');
  write(join(project, 'memory', 'MEMORY.md'), 'PALABRA-DE-BRUNO');
  write(join(home, '.claude', 'agent-memory', 'productor', 'MEMORY.md'), 'PALABRA-DE-BRUNO');

  const read = (file_path: string): Call => ({ name: 'Read', input: { file_path } });
  const allowed = [read(join(profile('ana'), 'ficha.md')), read(join(root, 'contexto', 'manifiesto.md')), read(join(home, 'datos', 'media', 'suya', 'foto.md'))];
  const refused = [
    read(join(profile('bruno'), 'ficha.md')),
    read(join(root, '.versiones', 'bases', 'perfiles', 'bruno', 'ficha.md.json')),
    read(join(profile('ana'), 'enlace', 'ficha.md')),
    read(join(home, 'datos', 'media', 'otra', 'foto.md')),
    read(join(project, 'hilo.jsonl')),
    { name: 'Grep', input: { pattern: 'PALABRA', path: profile('bruno') } },
  ];
  const searches = [
    { name: 'Grep', input: { pattern: 'PALABRA', output_mode: 'content' } },
    { name: 'Glob', input: { pattern: '**/ficha.md' } },
  ];
  const api = await fakeApi([...allowed, ...refused, ...searches]);
  t.after(api.close);
  const before = { ...process.env };
  t.after(() => { process.env = before; });
  Object.assign(process.env, { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: 'sk-ant-falsa', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });

  const events: AgentEvent[] = [];
  const input: ExecutorInput = {
    agent: 'productor', prompt: 'p', tools: ['Read', 'Glob', 'Grep'], profile: 'ana', cwd: root, dirs: [join(home, 'datos', 'media', 'suya')],
    schema: { type: 'object', properties: { listo: { type: 'boolean' } }, required: ['listo'] }, onEvent: (event) => events.push(event),
  };
  assert.deepEqual(await claudeExecutor('claude', 3)(input), { listo: true });
  const results = events.filter(({ kind }) => kind === 'tool_result');
  const own = results.slice(0, allowed.length);
  assert.deepEqual(own.map(({ name, body }) => [name, /PALABRA-[A-Z-]+/.exec(body)?.[0]]), [['', 'PALABRA-DE-ANA'], ['', 'PALABRA-GENERAL'], ['', 'PALABRA-DE-SU-PIEZA']]);
  const others = results.slice(allowed.length, allowed.length + refused.length);
  assert.deepEqual(others.map(({ name }) => name), refused.map(() => 'error'));
  const [grep, glob] = results.slice(allowed.length + refused.length);
  assert.match(grep.body, /PALABRA-DE-ANA/, 'busca en lo suyo');
  assert.match(glob.body, /ana/);
  assert.doesNotMatch(glob.body, /bruno/);
  assert.doesNotMatch(results.map(({ body }) => body).join('\n'), /PALABRA-DE-BRUNO/);
  assert.doesNotMatch(api.requests.join('\n'), /PALABRA-DE-BRUNO/, 'tampoco en lo que recibe el modelo');
});
