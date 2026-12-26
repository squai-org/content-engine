// Un agente puede pedirle a otro que explore, con sus mismos permisos y dentro de su presupuesto.
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { AgentEvent, ExecutorInput } from '../src/server/agents.ts';
import { claudeArgs, claudeExecutor, claudeStream } from '../src/server/claude.ts';
import { agentSettings, createWorkspace } from '../src/server/workspace.ts';

const posixOnly = { skip: process.platform === 'win32' && 'el claude falso es un script con shebang' };
const EXPLORER = '---\nname: explorador\ndescription: Explora referencias.\ntools: Read, Glob, WebSearch\nmodel: claude-haiku-5-5\nmaxTurns: 8\n---\n\nMiras y resumes.\n';
const PRODUCER = '---\nname: productor\ndescription: Compone.\ntools: Read, Glob, Grep, Skill, Agent(explorador)\n---\n\nCompones.\n';
const agentsOf = (args: string[]) => JSON.parse(args[args.indexOf('--agents') + 1]);
const list = (args: string[], flag: string) => {
  const from = args.indexOf(flag) + 1;
  const to = args.findIndex((arg, index) => index >= from && arg.startsWith('--'));
  return args.slice(from, to < 0 ? undefined : to);
};

test('el archivo del agente dice a cuáles puede pedir ayuda', () => {
  const { settings, problems } = agentSettings(PRODUCER);
  assert.deepEqual([settings.tools, settings.subagents, problems], [['Read', 'Glob', 'Grep', 'Skill'], ['explorador'], []]);
  // `Agent` suelto abriría cualquiera, también los de fábrica de Claude Code.
  for (const tool of ['Agent', 'Agent(../x)', 'Task']) assert.match(agentSettings(PRODUCER.replace('Agent(explorador)', tool)).problems.join(' '), /no permitidas/);
});

test('argumentos de claude: quien ayuda solo tiene lo que también puede quien le pide, y nunca escribe', () => {
  const input = { agent: 'productor', prompt: 'p', schema: {}, tools: ['Read', 'Glob', 'Write', 'Edit', 'Skill'], definition: PRODUCER, helpers: { explorador: EXPLORER } };
  const args = claudeArgs({ ...input, writable: resolve('/data/composiciones/abc'), denied: ['Read(./bases/perfiles/ana/**)'] }, 3);
  const { productor, explorador } = agentsOf(args);
  assert.deepEqual(productor.tools, ['Read', 'Glob', 'Write', 'Edit', 'Skill', 'Agent(explorador)']);
  // Componer no tiene red: tampoco quien ayuda a componer.
  assert.deepEqual(explorador, { description: 'Explora referencias.', prompt: 'Miras y resumes.', tools: ['Read', 'Glob'], model: 'claude-haiku-5-5', maxTurns: 8 });
  assert.equal(list(args, '--tools')[0], 'Read,Glob,Write,Edit,Skill,Agent');
  assert.ok(list(args, '--allowedTools').includes('Agent(explorador)'));
  assert.ok(list(args, '--disallowedTools').includes('Read(./bases/perfiles/ana/**)'), 'las reglas valen para los dos');
  assert.deepEqual(agentsOf(claudeArgs({ ...input, tools: ['Read', 'WebSearch'] }, 3)).explorador.tools, ['Read', 'WebSearch']);
  const alone = claudeArgs({ ...input, helpers: {} }, 3);
  assert.doesNotMatch(alone.join(' '), /Agent/);
});

test('stream de claude: lo que dice quien ayuda se ve con su nombre y no se toma por la respuesta', () => {
  const stream = claudeStream();
  const lines = [
    { type: 'assistant', message: { content: [{ type: 'text', text: '{"de":"productor"}' }, { type: 'tool_use', id: 'u1', name: 'Agent', input: { subagent_type: 'explorador', prompt: 'Mira' } }] } },
    { type: 'assistant', parent_tool_use_id: 'u1', message: { content: [{ type: 'tool_use', id: 'u2', name: 'Read', input: {} }] } },
    { type: 'assistant', parent_tool_use_id: 'u1', message: { content: [{ type: 'text', text: '{"de":"explorador"}' }] } },
    { type: 'result', subtype: 'success', result: '' },
  ];
  const events = stream.push(`${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
  assert.deepEqual(events.map(({ kind, name }) => [kind, name]), [['text', ''], ['tool', 'Agent'], ['tool', 'explorador · Read'], ['text', 'explorador']]);
  assert.deepEqual(stream.end().answer, { output: { de: 'productor' } });
});

/** Un `claude` de esa versión que devuelve sus argumentos y su entorno. */
function fakeClaude(version: string): string {
  const bin = join(mkdtempSync(join(tmpdir(), 'ce-sub-')), 'claude');
  writeFileSync(bin, `#!/usr/bin/env node
if (process.argv[2] === '--version') { console.log('${version} (Claude Code)'); process.exit(); }
const { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS } = process.env;
console.log(JSON.stringify({ type: 'result', structured_output: { args: process.argv.slice(2), env: [CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS] } }));
`);
  chmodSync(bin, 0o755);
  return bin;
}

test('solo se activan en la versión de Claude Code en que se comprobaron', posixOnly, async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'ce-sub-ws-'));
  const { files } = createWorkspace(cwd);
  files(null).write('agents', 'productor.md', PRODUCER, 'archivos');
  files(null).write('agents', 'explorador.md', EXPLORER, 'archivos');
  const ask = async (version: string, events: AgentEvent[] = []) => {
    const input: ExecutorInput = { agent: 'productor', prompt: 'p', schema: {}, tools: ['Read'], subagents: ['explorador', 'no-existe'], cwd, profile: 'squai', onEvent: (event) => events.push(event) };
    return (await claudeExecutor(fakeClaude(version), 3)(input)) as { args: string[]; env: string[] };
  };
  const pinned = readFileSync('deploy/claude-code.version', 'utf8').trim();
  const { args, env } = await ask(pinned);
  assert.deepEqual(Object.keys(agentsOf(args)), ['productor', 'explorador']);
  assert.deepEqual(env, ['1', '1'], 'espera a quien ayuda, y los de fábrica de Claude Code no existen');
  assert.ok(!(await ask('9.9.9')).args.join(' ').includes('Agent('));
});
