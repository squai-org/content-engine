// La sala donde corre Claude (ADR 0367): qué existe ahí dentro, con qué variables y qué pasa si no se puede abrir.
// Casi todo corre con un `claude` falso que cuenta lo que ve; lo que depende del de verdad, contra una API falsa.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { AgentEvent, ExecutorInput } from '../src/server/agents.ts';
import { claudeExecutor } from '../src/server/claude.ts';
import { installedVersion } from '../src/server/claude-version.ts';
import { salaNotice, salaProblem } from '../src/server/sala.ts';
import { claudeBin, emptyHome, fakeApi, installed, useFakeApi } from './claude-instalado.ts';

const problem = await salaProblem();
const withSala = { skip: problem !== null && `sin bubblewrap: ${problem}`, timeout: 120_000 };
const withClaude = { ...withSala, skip: withSala.skip || (!installed && 'no hay claude en esta máquina') };
const posix = { skip: process.platform === 'win32' && 'el claude falso es un script con shebang' };
const schema = { type: 'object', properties: { listo: { type: 'boolean' } }, required: ['listo'] };

/** Los datos de una instalación con dos perfiles, la base y las claves de la app en el entorno. */
function scene(t: TestContext) {
  const { home, root, write } = emptyHome();
  const data = join(home, 'datos');
  const paths = {
    ana: join(root, 'bases/perfiles/ana/ficha.md'), bruno: join(root, 'bases/perfiles/bruno/ficha.md'), general: join(root, 'contexto/manifiesto.md'),
    base: join(data, 'content.db'), suya: join(data, 'media/suya/foto.md'), otra: join(data, 'media/otra/foto.md'), hilo: join(home, '.claude/projects/x/hilo.jsonl'),
    sesion: join(home, '.claude/sessions/1.json'), nueva: join(home, '.claude/lo-que-venga/1.json'),
  };
  for (const [name, path] of Object.entries(paths)) write(path, name);
  write(join(root, '.claude/agents/productor.md'), '---\nname: productor\ndescription: x\ntools: Read, Skill\n---\n\nCompones.\n');
  const work = join(data, 'composiciones/suya/trabajo');
  mkdirSync(work, { recursive: true });
  const before = { ...process.env };
  t.after(() => { process.env = before; });
  for (const name of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC)_/.test(name) || name === 'CLAUDECODE') delete process.env[name];
  Object.assign(process.env, { HOME: home, SESSION_SECRET: 'CLAVE', ADMIN_PASSWORD: 'CLAVE', IG_ACCESS_TOKEN: 'CLAVE' });
  return { home, root, paths, work, write };
}

/** Un `claude` que devuelve lo que calcula `body`. */
function fake(home: string, body: string): string {
  const bin = join(home, 'bin', 'claude');
  mkdirSync(join(home, 'bin'), { recursive: true });
  writeFileSync(bin, `#!${process.execPath}\nconst fs = require('node:fs');\nconst answer = (output) => console.log(JSON.stringify({ type: 'result', structured_output: output }));\n${body}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

const input = (root: string, extra: Partial<ExecutorInput> = {}): ExecutorInput =>
  ({ agent: 'productor', prompt: 'p', tools: ['Read', 'Skill'], schema, profile: 'ana', cwd: root, ...extra });

test('en la sala solo existen el perfil, lo General y las carpetas del trabajo', withSala, async (t) => {
  const { home, root, paths, work } = scene(t);
  const bin = fake(home, `answer(Object.entries(${JSON.stringify(paths)}).filter(([, path]) => fs.existsSync(path)).map(([name]) => name));`);
  const seen = await claudeExecutor(bin, 3, { isolated: true })(input(root, { dirs: [join(home, 'datos/media/suya')], writable: work }));
  assert.deepEqual(seen, ['ana', 'general', 'suya']);
});

test('Claude no recibe las claves de la app, con sala o sin ella', posix, async (t) => {
  const { home, root } = scene(t);
  const bin = fake(home, "answer({ claves: Object.entries(process.env).filter(([, value]) => value === 'CLAVE').map(([name]) => name), home: process.env.HOME });");
  for (const isolated of [true, false]) assert.deepEqual(await claudeExecutor(bin, 3, { isolated })(input(root)), { claves: [], home });
  // También cuando solo se le pregunta la versión.
  const version = fake(home, "console.log(process.env.SESSION_SECRET ? '0.0.1' : '1.2.3');");
  assert.equal(await installedVersion(version), '1.2.3');
});

test('una herramienta de la app tiene 15 minutos, también si tarda sin decir nada', posix, async (t) => {
  const { home, root } = scene(t);
  const bin = fake(home, 'answer([process.env.MCP_TOOL_TIMEOUT, process.env.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT]);');
  assert.deepEqual(await claudeExecutor(bin, 3)(input(root)), ['900000', '900000']);
});

test('en la sala se escribe en la carpeta del trabajo y en ninguna otra', withSala, async (t) => {
  const { home, root, paths, work } = scene(t);
  const targets = { trabajo: join(work, 'index.html'), ana: paths.ana, general: paths.general, agente: join(root, '.claude/agents/productor.md') };
  const bin = fake(home, `answer(Object.entries(${JSON.stringify(targets)}).filter(([, path]) => { try { fs.writeFileSync(path, 'CAMBIADO'); return true; } catch { return false; } }).map(([name]) => name));`);
  assert.deepEqual(await claudeExecutor(bin, 3, { isolated: true })(input(root, { writable: work })), ['trabajo']);
  assert.equal(readFileSync(targets.trabajo, 'utf8'), 'CAMBIADO', 'lo que escribió queda fuera de la sala');
  assert.equal(readFileSync(paths.ana, 'utf8'), 'ana');
});

test('detener una ejecución en la sala le avisa a Claude y espera a que cierre', withSala, async (t) => {
  const { home, root, work } = scene(t);
  const [started, closed] = [join(work, 'empezo'), join(work, 'cerro')];
  const bin = fake(home, `process.on('SIGTERM', () => { fs.writeFileSync('${closed}', ''); process.exit(0); }); setInterval(() => {}, 1000); fs.writeFileSync('${started}', '');`);
  const stop = new AbortController();
  const asked = claudeExecutor(bin, 3, { isolated: true })(input(root, { writable: work, signal: stop.signal }));
  // Si no llega a empezar, falla con su motivo en vez de esperar.
  while (!existsSync(started)) await Promise.race([asked, new Promise((wait) => setTimeout(wait, 20))]);
  stop.abort();
  await assert.rejects(asked, /cancelada/);
  assert.ok(existsSync(closed));
});

const read = (file_path: string) => ({ name: 'Read', input: { file_path } });

test('Claude Code real en la sala: lee lo suyo, usa los servidores de la app y retoma su sesión; la de otro perfil no', withClaude, async (t) => {
  const { home, root, paths, write } = scene(t);
  // Un servidor por stdio, como el de la revisión o el de los recursos: lee la base, que en la sala no existe.
  write(join(home, 'servidor.mjs'), `
    import { readFileSync } from 'node:fs';
    import { createInterface } from 'node:readline';
    const reply = (id, result) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
    createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method } = JSON.parse(line);
      if (method === 'initialize') reply(id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'recursos', version: '1' } });
      if (method === 'tools/list') reply(id, { tools: [{ name: 'ver', description: 'x', inputSchema: { type: 'object' } }] });
      if (method === 'tools/call') reply(id, { content: [{ type: 'text', text: 'LEIDO-' + readFileSync(${JSON.stringify(paths.base)}, 'utf8') }], isError: false });
    });`);
  const api = await fakeApi([read(paths.ana), read(paths.bruno), { name: 'mcp__recursos__ver', input: {} }]);
  useFakeApi(t, home, api);
  const events: AgentEvent[] = [];
  let id = '';
  const ask = (profile: string, resume: string | null) => claudeExecutor(claudeBin, 3, { isolated: true })(input(root, {
    profile, session: { resume }, onSession: (session) => { id = session; }, onEvent: (event) => events.push(event),
    servers: [{ name: 'recursos', command: process.execPath, args: [join(home, 'servidor.mjs')] }],
  }));
  assert.deepEqual(await ask('ana', null), { listo: true });
  const results = events.filter(({ kind }) => kind === 'tool_result').map(({ name, body }) => [name, body]);
  assert.match(results[0].join(), /ana/);
  assert.equal(results[1][0], 'error');
  assert.match(results[2].join(), /LEIDO-base/);
  const first = id;
  await ask('ana', first);
  await assert.rejects(ask('bruno', first), /No conversation found/);
});

test('sin bubblewrap Claude trabaja como antes y queda dicho por qué', posix, async (t) => {
  const { home, root, paths } = scene(t);
  const bin = fake(home, `answer(fs.existsSync(${JSON.stringify(paths.base)}));`);
  const script = `
    import { claudeExecutor } from ${JSON.stringify(new URL('../src/server/claude.ts', import.meta.url).href)};
    import { salaNotice, salaProblem } from ${JSON.stringify(new URL('../src/server/sala.ts', import.meta.url).href)};
    const seen = await claudeExecutor(${JSON.stringify(bin)}, 3, { isolated: true })(${JSON.stringify(input(root))});
    console.log(JSON.stringify([seen, salaNotice(await salaProblem())]));`;
  const { stdout, stderr } = spawnSync(process.execPath, [...process.execArgv.filter((arg) => !arg.startsWith('--test')), '--input-type=module', '-e', script], { encoding: 'utf8', env: { HOME: home, PATH: '' } });
  assert.ok(stdout, stderr);
  const [seen, notice] = JSON.parse(stdout);
  assert.equal(seen, true, 'sin sala, lo de fuera sigue ahí: lo protegen los permisos');
  assert.match(notice, /falta instalar bubblewrap|solo funciona en Linux/);
  assert.equal(salaNotice(null), null);
});
