import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { AgentEvent } from '../src/server/agents.ts';
import type { Usage } from '../src/server/domain.ts';
import { agentEvents, claudeArgs, claudeExecutor, claudeStream, missingWeb } from '../src/server/claude.ts';
import { deniedReads, deniedWrites } from '../src/server/isolation.ts';
import { loadConfig } from '../src/server/config.ts';
import { LimitReachedError, ProviderAuthError, SAFE_TOOLS } from '../src/server/domain.ts';

const fixture = (name: string) => readFileSync(join('tests/fixtures/claude', `${name}.jsonl`), 'utf8');

/** Pasa un transcript por el lector, entero o en trozos de `size` caracteres. */
function read(transcript: string, size = transcript.length) {
  const stream = claudeStream();
  const events = [];
  for (let start = 0; start < transcript.length; start += size) {
    events.push(...stream.push(transcript.slice(start, start + size)));
  }
  const end = stream.end();
  return { events: [...events, ...end.events], answer: end.answer };
}

test('stream de claude: structured_output es la respuesta', () => {
  const { events, answer } = read(fixture('structured-output'));
  assert.deepEqual(answer, {
    output: { copy: 'Tesis directa.', template: 'editorial.html', slides: [], script: '' },
  });
  assert.deepEqual(
    events.map((event) => [event.kind, event.name]),
    [
      ['thinking', ''],
      ['tool', 'Read'],
      ['tool_result', ''],
      ['text', ''],
    ],
  );
});

test('stream de claude: JSON dentro del texto de result', () => {
  assert.deepEqual(read(fixture('result-text')).answer, {
    output: { copy: 'Desde el resultado.', template: 'editorial.html', slides: [], script: '' },
  });
});

test('stream de claude: JSON solo en el último texto del asistente', () => {
  assert.deepEqual(read(fixture('last-text')).answer, {
    output: { copy: 'Desde el último texto.', template: 'editorial.html', slides: [], script: '' },
  });
});

test('stream de claude: is_error es un error con el texto de result', () => {
  assert.deepEqual(read(fixture('is-error')).answer, { error: 'Claude AI usage limit reached|1764900000' });
});

test('stream de claude: el tope de turnos es un tope alcanzado con mensaje claro, aunque haya JSON a medias', () => {
  const stream = claudeStream();
  stream.push(fixture('max-turns'));
  const { answer, usage } = stream.end();
  assert.deepEqual(answer, { error: 'El agente alcanzó su tope de turnos sin terminar (16 turnos).', limit: true });
  assert.equal(usage?.cost_usd, 0.83);
});

test('stream de claude: el tope de presupuesto es un tope alcanzado con su costo', () => {
  const stream = claudeStream();
  stream.push(fixture('max-budget'));
  const { answer, usage } = stream.end();
  assert.deepEqual(answer, {
    error: 'El agente superó el presupuesto máximo de la ejecución sin terminar (gastó $3.0412).',
    limit: true,
  });
  assert.equal(usage?.cost_usd, 3.0412);
});

test('stream de claude: sin JSON es un error', () => {
  assert.deepEqual(read(fixture('no-json')).answer, { error: 'Claude no devolvió JSON.', text: 'No encontré las bases.' });
});

test('stream de claude: líneas partidas entre trozos y sin salto final', () => {
  const transcript = fixture('structured-output').trimEnd();
  const whole = read(transcript);
  for (const size of [1, 7, 64]) assert.deepEqual(read(transcript, size), whole);
  assert.equal(whole.events.length, 4);
});

test('stream de claude: sin línea result no hay respuesta', () => {
  const lines = fixture('structured-output').trimEnd().split('\n');
  const { events, answer } = read(`${lines.slice(0, -1).join('\n')}\nbasura que no es JSON\n`);
  assert.equal(answer, null);
  assert.equal(events.length, 4);
});

test('eventos del stream de claude', () => {
  const events = agentEvents({
    type: 'assistant',
    message: {
      content: [
        { type: 'thinking', thinking: 'pienso' },
        { type: 'text', text: 'Leo las bases.' },
        { type: 'tool_use', name: 'Read', input: { file_path: 'bases/icp.md' } },
      ],
    },
  });
  assert.deepEqual(
    events.map((event) => [event.kind, event.name]),
    [
      ['thinking', ''],
      ['text', ''],
      ['tool', 'Read'],
    ],
  );
  assert.equal(events[2].body, '{"file_path":"bases/icp.md"}');
  const [result] = agentEvents({
    type: 'user',
    message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: '# ICP' }], is_error: true }] },
  });
  assert.deepEqual(result, { kind: 'tool_result', name: 'error', body: '# ICP' });
  assert.deepEqual(agentEvents({ type: 'system' }), []);
});

const SCHEMA = { type: 'object', required: ['copy'] };

test('argumentos de claude: presupuesto del server; modelo, turnos y esfuerzo del frontmatter como flags', () => {
  const args = claudeArgs(
    { agent: 'revisor', prompt: 'Hola', schema: SCHEMA, tools: ['Read'], model: 'claude-sonnet-5-5', maxTurns: 20, effort: 'high' },
    2.5,
  );
  const flag = (name: string) => args[args.indexOf(name) + 1];
  assert.deepEqual(args.slice(0, 4), ['-p', 'Hola', '--agent', 'revisor']);
  assert.equal(flag('--max-budget-usd'), '2.5');
  assert.equal(flag('--json-schema'), JSON.stringify(SCHEMA));
  assert.equal(flag('--model'), 'claude-sonnet-5-5');
  assert.equal(flag('--max-turns'), '20');
  assert.equal(flag('--effort'), 'high');
  const bare = claudeArgs({ agent: 'revisor', prompt: 'Hola', schema: SCHEMA, tools: ['Read'] }, 2.5);
  for (const name of ['--model', '--max-turns', '--effort', '--fallback-model']) assert.ok(!bare.includes(name), name);
});

test('argumentos de claude: las carpetas fuera del workspace que el agente puede leer van en --add-dir', () => {
  const args = claudeArgs({ agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read'], dirs: ['/data/media/abc'] }, 3);
  assert.equal(args[args.indexOf('--add-dir') + 1], '/data/media/abc');
  assert.ok(args[args.indexOf('--add-dir') + 2].startsWith('--'));
  assert.ok(!claudeArgs({ agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read'] }, 3).includes('--add-dir'));
});

test('argumentos de claude: solo herramientas seguras y nunca leer el research', () => {
  const args = claudeArgs({ agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read', 'Bash', 'Write', 'Grep'] }, 3);
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Grep');
  assert.deepEqual(args.slice(args.indexOf('--allowedTools')), ['--allowedTools', 'Read(./**)']);
  const denied = args.slice(args.indexOf('--disallowedTools') + 1, args.indexOf('--allowedTools'));
  assert.deepEqual(denied, ['Read(./bases/perfiles/*/research/**)', 'Read(./.versiones/bases/perfiles/*/research/**)']);
  for (const tool of ['Bash', 'Write', 'Edit']) assert.ok(!args.includes(tool), tool);
  // Sin `tools` en el frontmatter rige el conjunto SAFE_TOOLS completo (comportamiento previo a #38).
  const none = claudeArgs({ agent: 'revisor', prompt: 'p', schema: SCHEMA, tools: [] }, 3);
  assert.equal(none[none.indexOf('--tools') + 1], SAFE_TOOLS.join(','));
  assert.deepEqual(none.slice(none.indexOf('--allowedTools')), ['--allowedTools', 'Read(./**)', 'WebSearch', 'WebFetch', 'Skill']);
});

test('argumentos de claude: con carpeta de escritura solo escribe y lee ahí y en el workspace, sin red ni consola, y niega lo demás sin preguntar', () => {
  const dir = process.platform === 'win32' ? 'C:\\data\\composiciones\\abc\\trabajo' : '/data/composiciones/abc/trabajo';
  const rule = process.platform === 'win32' ? '//c/data/composiciones/abc/trabajo/**' : '//data/composiciones/abc/trabajo/**';
  const args = claudeArgs({ agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read', 'Glob', 'Write', 'Edit', 'Bash', 'WebFetch', 'Skill'], writable: dir }, 3);
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Glob,Write,Edit,Skill');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.equal(args[args.indexOf('--add-dir') + 1], dir);
  const allowed = args.slice(args.indexOf('--allowedTools') + 1);
  assert.deepEqual(allowed, ['Read(./**)', `Read(${rule})`, `Edit(${rule})`, 'Skill']);
  for (const tool of ['Bash', 'WebFetch', 'WebSearch', 'Read', 'Write', 'Edit']) assert.ok(!allowed.includes(tool), tool);
  // Sin carpeta de escritura, Write y Edit siguen fuera aunque se pidan.
  const plain = claudeArgs({ agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read', 'Write'] }, 3);
  assert.equal(plain[plain.indexOf('--tools') + 1], 'Read');
  assert.equal(plain[plain.indexOf('--permission-mode') + 1], 'dontAsk');
});

test('el presupuesto por ejecución se configura en el server', () => {
  const env = { ADMIN_PASSWORD: 'x', SESSION_SECRET: 'y' };
  assert.equal(loadConfig(env).agentMaxBudgetUsd, 3);
  assert.equal(loadConfig({ ...env, AGENT_MAX_BUDGET_USD: '1.5' }).agentMaxBudgetUsd, 1.5);
  for (const value of ['0', '-1', 'mucho']) {
    assert.throws(() => loadConfig({ ...env, AGENT_MAX_BUDGET_USD: value }), /AGENT_MAX_BUDGET_USD/);
  }
});

// Windows no lanza un script con shebang sin shell; CI corre en Linux.
const posixOnly = { skip: process.platform === 'win32' && 'el claude falso es un script con shebang' };

const workspace = mkdtempSync(join(tmpdir(), 'ce-claude-'));

function fakeClaude(prompt: string, signal?: AbortSignal, onEvent?: (event: AgentEvent) => void) {
  const bin = resolve('tests/fixtures/claude/fake-claude.mjs');
  chmodSync(bin, 0o755);
  return claudeExecutor(bin, 3)({ agent: 'planner', prompt, schema: SCHEMA, tools: ['Read', 'WebSearch'], cwd: workspace, profile: 'squai', signal, onEvent });
}

test('claudeExecutor lanza claude con el prompt tal cual y lee su stream en trozos', posixOnly, async () => {
  const events: AgentEvent[] = [];
  const output = await fakeClaude('structured-output', undefined, (event) => events.push(event));
  assert.deepEqual(output, { copy: 'Tesis directa.', template: 'editorial.html', slides: [], script: '' });
  const [echo, ...rest] = events;
  const args = JSON.parse(echo.body) as string[];
  assert.deepEqual(args.slice(0, 4), ['-p', 'structured-output', '--agent', 'planner']);
  assert.deepEqual(args, claudeArgs({ agent: 'planner', prompt: 'structured-output', schema: SCHEMA, tools: ['Read', 'WebSearch'], denied: [...deniedReads(workspace, 'squai'), ...deniedWrites('squai')] }, 3));
  assert.deepEqual(args.slice(args.indexOf('--allowedTools')), ['--allowedTools', 'Read(./**)', 'WebSearch']);
  assert.deepEqual(
    rest.map((event) => event.kind),
    ['thinking', 'tool', 'tool_result', 'text'],
  );
  await assert.rejects(fakeClaude('is-error'), (error) => !(error instanceof LimitReachedError));
  await assert.rejects(fakeClaude('max-turns'), LimitReachedError);
});

test('quien lee la web conserva WebFetch, y se nota si Claude arrancó sin ella', () => {
  const args = claudeArgs({ agent: 'planner', prompt: 'p', schema: SCHEMA, tools: ['Read', 'WebSearch', 'WebFetch'], noTools: true, web: true }, 3);
  assert.ok(args.includes('Agent(web-fetch)'), 'sin su ayudante, Claude Code deja WebFetch a quien la pidió');
  assert.deepEqual(missingWeb(args, ['WebSearch', 'Agent']), ['WebFetch']);
  assert.deepEqual(missingWeb(args, ['WebSearch', 'WebFetch']), []);
  const composer = claudeArgs({ agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read', 'WebFetch'], writable: '/data/pieza' }, 3);
  assert.ok(!composer.includes('Agent(web-fetch)') && !composer.includes('WebFetch'), 'quien compone sigue sin web');
});

test('claudeExecutor entrega un pedido largo íntegro por stdin', posixOnly, async () => {
  assert.deepEqual(await fakeClaude('Diseño'.repeat(6000)), { received: true });
});

test('claudeExecutor: cancelar mata el proceso', posixOnly, async () => {
  const controller = new AbortController();
  const running = fakeClaude('hang', controller.signal, () => controller.abort());
  await assert.rejects(running, /Ejecución cancelada/);
});

test('stream de claude: el uso sale de la línea result', () => {
  const stream = claudeStream();
  stream.push(fixture('structured-output'));
  assert.deepEqual(stream.end().usage, {
    cost_usd: 0.12,
    input_tokens: 1200,
    output_tokens: 340,
    cache_read_tokens: 8000,
    cache_write_tokens: 2500,
    turns: 3,
    duration_ms: 41234,
    session_id: '5f1c',
  });
});

test('stream de claude: una ejecución con error conserva su costo y sin result no hay uso', () => {
  const failed = claudeStream();
  failed.push(fixture('is-error'));
  const usage = failed.end().usage;
  assert.equal(usage?.cost_usd, 0.04);
  assert.equal(usage?.cache_write_tokens, 900);

  const lines = fixture('structured-output').trimEnd().split('\n');
  const cut = claudeStream();
  cut.push(`${lines.slice(0, -1).join('\n')}\n`);
  assert.equal(cut.end().usage, null);
});

test('claudeExecutor entrega el uso aunque Claude responda con error', posixOnly, async () => {
  const bin = resolve('tests/fixtures/claude/fake-claude.mjs');
  chmodSync(bin, 0o755);
  const used: Usage[] = [];
  await assert.rejects(
    claudeExecutor(bin, 3)({
      agent: 'planner',
      prompt: 'is-error',
      schema: SCHEMA,
      tools: [],
      profile: 'squai',
      cwd: workspace,
      onUsage: (usage) => used.push(usage),
    }),
    /usage limit/,
  );
  assert.deepEqual(used.map((usage) => usage.cost_usd), [0.04]);
});

test('argumentos de claude: la sesión no se guarda en disco, ningún agente la reanuda', () => {
  const args = claudeArgs({ agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read'] }, 3);
  assert.ok(args.includes('--no-session-persistence'));
  assert.ok(!args.includes('--resume') && !args.includes('--continue'));
});

test('argumentos de claude: un hilo del chat guarda su sesión y retoma solo la suya, sin herramientas ni servidores de la máquina', () => {
  const input = { agent: 'coordinador', prompt: 'p', schema: SCHEMA, tools: ['Read'], noTools: true };
  const first = claudeArgs({ ...input, session: { resume: null } }, 3);
  assert.ok(!first.includes('--no-session-persistence') && !first.includes('--resume'));
  const next = claudeArgs({ ...input, session: { resume: '3c1f' } }, 3);
  assert.equal(next[next.indexOf('--resume') + 1], '3c1f');
  assert.ok(!next.includes('--continue') && !next.includes('--allowedTools'));
  assert.equal(next[next.indexOf('--tools') + 1], '');
  assert.ok(next.includes('--strict-mcp-config'));
});

test('stream de claude: sin sesión iniciada en el servidor, el error se distingue de cualquier otro', () => {
  const lines = (error?: string) => [
    { type: 'assistant', error, message: { content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } },
    { type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' },
  ].map((line) => JSON.stringify(line)).join('\n');
  assert.deepEqual(read(lines('authentication_failed')).answer, { error: 'Not logged in · Please run /login', auth: true });
  assert.deepEqual(read(lines()).answer, { error: 'Not logged in · Please run /login' });
});

test('claude sin sesión iniciada rechaza con su propio error', { skip: process.platform === 'win32' }, async () => {
  const bin = join(tmpdir(), `claude-sin-sesion-${process.pid}`);
  writeFileSync(bin, `#!/usr/bin/env node
console.log(JSON.stringify({ type: 'assistant', error: 'authentication_failed', message: { content: [] } }));
console.log(JSON.stringify({ type: 'result', is_error: true, result: 'Not logged in' }));
`);
  chmodSync(bin, 0o755);
  const asked = claudeExecutor(bin, 3)({ agent: 'coordinador', prompt: 'p', schema: SCHEMA, tools: [], profile: 'squai', cwd: workspace });
  await assert.rejects(asked, ProviderAuthError);
});

test('argumentos de claude: los servidores MCP del servidor son los únicos y sus herramientas quedan permitidas', () => {
  const dir = process.platform === 'win32' ? 'C:\\data\\composiciones\\abc\\trabajo' : '/data/composiciones/abc/trabajo';
  const server = { name: 'hyperframes', command: process.execPath, args: ['revision.ts', JSON.stringify({ dir })] };
  const args = claudeArgs({ agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read', 'Write', 'Bash'], writable: dir, servers: [server] }, 3);
  assert.ok(args.includes('--strict-mcp-config'));
  const config = JSON.parse(args[args.indexOf('--mcp-config') + 1]);
  assert.deepEqual(config, { mcpServers: { hyperframes: { type: 'stdio', command: process.execPath, args: server.args } } });
  const allowed = args.slice(args.indexOf('--allowedTools') + 1);
  assert.ok(allowed.includes('mcp__hyperframes'));
  assert.ok(!allowed.includes('Bash'));
  // Sin servidores no se carga ninguno de la máquina.
  const plain = claudeArgs({ agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read'] }, 3);
  assert.ok(!plain.includes('--mcp-config'));
});

// El CLI limita las herramientas al `tools` del archivo del agente aunque --tools pida más.
test('argumentos de claude: con carpeta de escritura la definición del agente no le quita Write, Edit ni la revisión', () => {
  const definition = '---\nname: productor\ndescription: Compone piezas.\ntools: Read, Glob, Grep, Skill\nskills: copy-instagram, diseno-pieza\n---\n\nEres el creador de contenido.\n';
  const server = { name: 'composicion', command: 'node', args: [] };
  const input = { agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read', 'Write', 'Edit'], definition };

  const args = claudeArgs({ ...input, writable: resolve('/data/composiciones/abc'), servers: [server] }, 3);
  assert.deepEqual(JSON.parse(args[args.indexOf('--agents') + 1]), {
    productor: {
      description: 'Compone piezas.',
      prompt: 'Eres el creador de contenido.',
      tools: ['Read', 'Write', 'Edit', 'mcp__composicion'],
      skills: ['copy-instagram', 'diseno-pieza'],
    },
  });
  assert.equal(args[args.indexOf('--agent') + 1], 'productor');
  const search = { name: 'recursos', command: 'node', args: [] };
  const reading = claudeArgs({ ...input, tools: ['Read'], servers: [search] }, 3);
  assert.deepEqual(JSON.parse(reading[reading.indexOf('--agents') + 1]).productor.tools, ['Read', 'mcp__recursos'], 'también sin carpeta de escritura');
  assert.ok(!claudeArgs(input, 3).includes('--agents'), 'sin carpeta de escritura ni servidores rige el archivo del agente');
  // Las instrucciones que conserva una pieza mandan sobre el archivo de ahora, con las herramientas de esta ejecución.
  const kept = claudeArgs({ ...input, tools: ['Read'], instructions: definition.replace('Eres el creador', 'Eras el creador') }, 3);
  const { prompt, tools } = JSON.parse(kept[kept.indexOf('--agents') + 1]).productor;
  assert.deepEqual([prompt, tools], ['Eras el creador de contenido.', ['Read']]);
});
