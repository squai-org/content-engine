import assert from 'node:assert/strict';
import { chmodSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { AgentEvent } from '../src/server/agents.ts';
import { agentEvents, claudeExecutor, claudeStream } from '../src/server/claude.ts';

const fixture = (name: string) => readFileSync(join('tests/fixtures/claude', `${name}.jsonl`), 'utf8');

/** Pasa un transcript por el lector, entero o en trozos de `size` caracteres. */
function read(transcript: string, size = transcript.length) {
  const stream = claudeStream();
  const events = [];
  for (let start = 0; start < transcript.length; start += size) {
    events.push(...stream.push(transcript.slice(start, start + size)));
  }
  const end = stream.end();
  return { events: [...events, ...end.events], answer: end.answer, costUsd: end.costUsd };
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

test('stream de claude: el costo sale de la línea result', () => {
  assert.equal(read(fixture('structured-output')).costUsd, 0.12);
  assert.equal(read(fixture('is-error')).costUsd, 0);
  assert.equal(read('{"type":"assistant"}\n').costUsd, null);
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

test('stream de claude: sin JSON es un error', () => {
  assert.deepEqual(read(fixture('no-json')).answer, { error: 'Claude no devolvió JSON.' });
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

// Windows no lanza un script con shebang sin shell; CI corre en Linux.
const posixOnly = { skip: process.platform === 'win32' && 'el claude falso es un script con shebang' };

const SCHEMA = { type: 'object', required: ['copy'] };

function fakeClaude(prompt: string, signal?: AbortSignal, onEvent?: (event: AgentEvent) => void) {
  const bin = resolve('tests/fixtures/claude/fake-claude.mjs');
  chmodSync(bin, 0o755);
  return claudeExecutor(bin)({ agent: 'planner', prompt, schema: SCHEMA, cwd: tmpdir(), signal, onEvent });
}

test('claudeExecutor lanza claude con el prompt tal cual y lee su stream en trozos', posixOnly, async () => {
  const events: AgentEvent[] = [];
  const output = await fakeClaude('structured-output', undefined, (event) => events.push(event));
  assert.deepEqual(output, { copy: 'Tesis directa.', template: 'editorial.html', slides: [], script: '' });
  const [echo, ...rest] = events;
  const args = JSON.parse(echo.body) as string[];
  assert.deepEqual(args.slice(0, 4), ['-p', 'structured-output', '--agent', 'planner']);
  assert.equal(args[args.indexOf('--json-schema') + 1], JSON.stringify(SCHEMA));
  assert.deepEqual(
    rest.map((event) => event.kind),
    ['thinking', 'tool', 'tool_result', 'text'],
  );
  await assert.rejects(fakeClaude('is-error'), /Claude AI usage limit reached/);
});

test('claudeExecutor: cancelar mata el proceso', posixOnly, async () => {
  const controller = new AbortController();
  const running = fakeClaude('hang', controller.signal, () => controller.abort());
  await assert.rejects(running, /Ejecución cancelada/);
});
