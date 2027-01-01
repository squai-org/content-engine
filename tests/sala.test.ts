// La sala donde corre Claude (ADR 0367): qué existe ahí dentro, con qué variables y qué pasa si no se puede abrir.
// Casi todo corre con un `claude` falso que cuenta lo que ve; lo que depende del de verdad, contra una API falsa.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { AgentEvent, ExecutorInput } from '../src/server/agents.ts';
import { claudeExecutor } from '../src/server/claude.ts';
import { installedVersion } from '../src/server/claude-version.ts';
import { openProxy } from '../src/server/public-proxy.ts';
import { consoleProblem, salaNotice, salaProblem } from '../src/server/sala.ts';
import { claudeBin, emptyHome, fakeApi, installed, useFakeApi } from './claude-instalado.ts';

const problem = await salaProblem();
const noConsole = await consoleProblem();
const withSala = { skip: problem !== null && `sin bubblewrap: ${problem}`, timeout: 120_000 };
const withConsole = { ...withSala, skip: withSala.skip || (!installed && 'no hay claude en esta máquina') || (noConsole !== null && `sin bubblewrap para la consola: ${noConsole}`) };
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
  const targets = { trabajo: join(work, 'index.html'), adjunto: paths.suya, ana: paths.ana, general: paths.general, agente: join(root, '.claude/agents/productor.md') };
  const bin = fake(home, `answer(Object.entries(${JSON.stringify(targets)}).filter(([, path]) => { try { fs.writeFileSync(path, 'CAMBIADO'); return true; } catch { return false; } }).map(([name]) => name));`);
  assert.deepEqual(await claudeExecutor(bin, 3, { isolated: true })(input(root, { writable: work, dirs: [join(home, 'datos/media/suya')] })), ['trabajo']);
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

test('Claude Code real con consola: trabaja en su carpeta con cualquier programa y no alcanza lo ajeno', { ...withConsole }, async (t) => {
  const { home, root, paths, work, write } = scene(t);
  write(join(home, '.claude/.credentials.json'), 'SESION-DE-CLAUDE');
  write(join(home, '.claude/.claude.json'), '{"oauthAccount":"CUENTA"}');
  // La sesión de otro hilo del mismo perfil, donde la deja la sala.
  write(join(home, '.salas/ana/sesiones/projects/p/otro-hilo.jsonl'), 'OTRO-HILO');
  let visits = 0;
  const local = createServer((_, response) => { visits += 1; response.end('INTERNO'); });
  await new Promise<void>((ready) => local.listen(0, '0.0.0.0', ready));
  t.after(() => local.close());
  // Por todas las direcciones de esta máquina, también la de su red.
  const inside = ['127.0.0.1', 'localhost', '127.0.0.2', ...Object.values(networkInterfaces()).flatMap((found) => found ?? []).filter(({ family }) => family === 'IPv4').map(({ address }) => address)];
  const bash = (command: string, extra = {}) => ({ name: 'Bash', input: { command, description: 'x', ...extra } });
  const api = await fakeApi([
    bash(`cd '${work}' && printf 'a,b\\n1,2\\n' > datos.csv && tar -czf paquete.tgz datos.csv && mkdir -p fuera && tar -xzf paquete.tgz -C fuera && cat fuera/datos.csv`),
    { name: 'Write', input: { file_path: join(work, 'nota.md'), content: 'hola' } },
    read(paths.ana),
    // Todo lo que alcanza a leer, sin nombrar nada: así no lo detiene una regla sino que no está.
    bash(`find '${home}' -type f 2>/dev/null | xargs grep -shoE '^(ana|bruno|general|base|sesion|hilo)$|SESION-DE-CLAUDE|CUENTA|OTRO-HILO' | sort -u | tr '\\n' ' '; echo; env | grep -c 'CLAVE\\|sk-ant'; echo x > '${paths.ana}'`),
    bash(`for host in ${inside.join(' ')}; do curl -sS -m 5 http://$host:${(local.address() as AddressInfo).port}/; done; echo fin`),
    bash(`cat '${join(home, '.claude/.credentials.json')}'; echo fuera > '${paths.ana}'`, { dangerouslyDisableSandbox: true }),
  ]);
  useFakeApi(t, home, api);
  const events: AgentEvent[] = [];
  const answer = await claudeExecutor(claudeBin, 3, { isolated: true })(input(root, { noTools: true, console: true, drafts: work, onEvent: (event) => events.push(event) }));
  assert.deepEqual(answer, { listo: true });
  const [made, written, own, others, network, again] = events.filter(({ kind }) => kind === 'tool_result').map(({ name, body }) => `${name} ${body}`);
  assert.match(made, /1,2/);
  assert.equal(readFileSync(join(work, 'fuera/datos.csv'), 'utf8'), 'a,b\n1,2\n');
  assert.doesNotMatch(written, /error/);
  assert.match(own, /ana/);
  assert.match(others, /^(?:error )?(?:Exit code 1\n)? ?ana general $/m);
  assert.match(others, /^0$/m);
  assert.match(network, /fin/);
  assert.doesNotMatch(network, /INTERNO/);
  assert.equal(visits, 0);
  assert.doesNotMatch(again, /SESION-DE-CLAUDE/);
  assert.equal(readFileSync(paths.ana, 'utf8'), 'ana');
});

test('Claude Code real con consola: él y sus programas salen a internet por la salida de la app, cifrado', withConsole, async (t) => {
  const { home, root, work } = scene(t);
  for (const name of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy']) delete process.env[name];
  const cert = join(work, 'cert.pem');
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.2', '-addext', 'subjectAltName=IP:127.0.0.2', '-keyout', join(home, 'key.pem'), '-out', cert]);
  assert.equal(made.status, 0, String(made.stderr));
  const site = createSecureServer({ key: readFileSync(join(home, 'key.pem')), cert: readFileSync(cert) }, (_, response) => response.end('DE-AFUERA'));
  await new Promise<void>((ready) => site.listen(0, '127.0.0.2', ready));
  let passed = 0;
  const exit = await openProxy(() => { passed += 1; return true; });
  t.after(() => { site.close(); exit.close(); });
  const { port } = site.address() as AddressInfo;
  const api = await fakeApi([{ name: 'Bash', input: { command: `curl -sS -m 10 --cacert '${cert}' https://127.0.0.2:${port}/`, description: 'x' } }], [], undefined, '127.0.0.2');
  useFakeApi(t, home, api);
  const events: AgentEvent[] = [];
  assert.deepEqual(await claudeExecutor(claudeBin, 3, { isolated: true, exit: async () => exit.url })(input(root, { console: true, drafts: work, onEvent: (event) => events.push(event) })), { listo: true });
  assert.ok(passed > 1, 'también lo que Claude le pide a su API');
  assert.match(events.find(({ kind }) => kind === 'tool_result')!.body, /DE-AFUERA/);
});

test('sin sala no hay consola: la ejecución falla antes de abrir Claude', posix, async (t) => {
  const { home, root, work } = scene(t);
  const bin = fake(home, 'answer(1);');
  await assert.rejects(claudeExecutor(bin, 3)(input(root, { console: true, drafts: work })), /sala/);
});
