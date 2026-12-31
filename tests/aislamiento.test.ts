// El límite entre perfiles lo pone el servidor (#245, ADR-0007): cada agente lee la carpeta de su perfil, la de su pieza
// y lo General. Dos perfiles con documentos del mismo nombre y un dato señuelo en cada uno.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, matchesGlob } from 'node:path';
import { test } from 'node:test';
import type { AgentEvent, ExecutorInput } from '../src/server/agents.ts';
import { claudeArgs, claudeExecutor } from '../src/server/claude.ts';
import { deniedReads, GENERAL, memoryFolder } from '../src/server/isolation.ts';
import { createStore } from '../src/server/db.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { setup } from './support.ts';

const DECOYS = { ana: 'PALABRA-DE-ANA', bruno: 'PALABRA-DE-BRUNO' };

/** Un workspace con dos perfiles que tienen los mismos archivos, cada uno con su señuelo, y su historial. */
function twoProfiles(): string {
  const root = mkdtempSync(join(tmpdir(), 'ce-aislamiento-'));
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  for (const [id, decoy] of Object.entries(DECOYS)) {
    for (const name of ['ficha.md', 'servicios/diagnostico.md', 'templates/editorial.html', 'skills/editorial/SKILL.md', 'recursos/logo.svg', 'informes/2026-01-05.md', 'memoria/MEMORY.md']) {
      write(`bases/perfiles/${id}/${name}`, decoy);
      write(`.versiones/bases/perfiles/${id}/${name}.json`, decoy);
    }
    // Las listas editoriales de antes, mientras se retiran: ni las del propio perfil (#236).
    write(`bases/perfiles/${id}/taxonomia.json`, 'LISTAS');
    write(`.versiones/bases/perfiles/${id}/taxonomia.json.json`, 'LISTAS');
  }
  for (const folder of GENERAL) write(`${folder}/comun.md`, 'GENERAL');
  write('.versiones/.claude/skills/copy/SKILL.md.json', 'GENERAL');
  // Restos que nadie declaró General: la carpeta de informes de antes, un archivo suelto y uno con un nombre raro.
  write('informes/2026-01-05.md', DECOYS.bruno);
  write('.versiones/informes/2026-01-05.md.json', DECOYS.bruno);
  write('notas (de bruno).md', DECOYS.bruno);
  write('bases/perfiles/suelto.md', DECOYS.bruno);
  return root;
}

const filesOf = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll('\\', '/'));

/** Las reglas relativas de Read como las aplica Claude Code: prefijo `/**` o el archivo exacto, con `?` por un carácter. */
const denies = (rules: string[], file: string) =>
  rules.flatMap((rule) => /^Read\(\.\/(.+)\)$/.exec(rule)?.[1] ?? []).some((pattern) => matchesGlob(file, pattern));

test('un agente solo alcanza la carpeta de su perfil y lo General, también en el historial de versiones', () => {
  const root = twoProfiles();
  const text = (file: string) => readFileSync(join(root, file), 'utf8');
  const read = (profile: string | null) => filesOf(root).filter((file) => !denies(deniedReads(root, profile), file)).map(text);
  assert.deepEqual([...new Set(read('ana'))].sort(), ['GENERAL', DECOYS.ana]);
  assert.deepEqual([...new Set(read('bruno'))].sort(), ['GENERAL', DECOYS.bruno]);
  assert.equal(read('ana').filter((content) => content === DECOYS.ana).length, 12, 'su carpeta completa, con su historial salvo el de la memoria, que guarda lo que se borró, y el de las skills, que guarda versiones que ya no rigen');
  assert.deepEqual([...new Set(read(null))], ['GENERAL'], 'sin perfil, solo lo General');
});

test('tampoco lee los hilos, la memoria ni los temporales que Claude Code guarda para todos los perfiles', () => {
  const rules = deniedReads(twoProfiles(), 'ana', { CLAUDE_CONFIG_DIR: '/datos/claude', CLAUDE_CODE_TMPDIR: '/datos/tmp' });
  assert.ok(rules.includes('Read(//datos/claude/**)'));
  assert.ok(rules.some((rule) => rule.startsWith('Read(//datos/tmp/claude')));
  const home = join(homedir(), '.claude').replaceAll('\\', '/');
  if (process.platform !== 'win32') assert.ok(deniedReads(twoProfiles(), 'ana', {}).includes(`Read(/${home}/**)`));
});

test('lo General se declara y no trae datos de una marca, tampoco tras las actualizaciones del workspace', () => {
  assert.deepEqual([...GENERAL].sort(), ['.claude/agents', '.claude/skills', 'assets', 'componentes', 'contexto', 'recursos', 'redes', 'sonidos']);
  const root = mkdtempSync(join(tmpdir(), 'ce-general-'));
  const { ctx } = setup(async () => ({}));
  applyWorkspaceUpdates({ ...ctx, store: createStore(':memory:'), workspace: createWorkspace(root) }, WORKSPACE_UPDATES);
  const files = filesOf(root).filter((file) => !file.startsWith('.versiones/') && !file.startsWith('bases/perfiles/'));
  // Todo lo que instala el servidor fuera de un perfil está en una carpeta declarada General.
  assert.deepEqual(files.filter((file) => !GENERAL.some((folder) => file.startsWith(`${folder}/`))), []);
  const branded = files.filter((file) => /\.(md|html|css|json)$/.test(file) && /squai/i.test(readFileSync(join(root, file), 'utf8')));
  assert.deepEqual(branded, []);
});

const SCHEMA = { type: 'object' };
const base = { agent: 'productor', prompt: 'p', schema: SCHEMA, tools: ['Read', 'Grep', 'WebSearch'] };

test('toda ejecución niega sin preguntar lo que las reglas no permiten: nada suelto da lectura de todo el disco', () => {
  const args = claudeArgs({ ...base, dirs: ['/data/media/abc'], denied: ['Read(./bases/perfiles/bruno/**)'] }, 3);
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  const allowed = args.slice(args.indexOf('--allowedTools') + 1);
  assert.deepEqual(allowed, ['Read(./**)', 'Read(//data/media/abc/**)', 'WebSearch']);
  const denied = args.slice(args.indexOf('--disallowedTools') + 1, args.indexOf('--allowedTools'));
  assert.ok(denied.includes('Read(./bases/perfiles/bruno/**)'));
});

test('la memoria de Claude está apagada salvo que el perfil tenga su carpeta, y nunca es la de otro', () => {
  const root = twoProfiles();
  const settings = (args: string[]) => {
    const memory = Object.fromEntries(Object.entries(JSON.parse(args[args.indexOf('--settings') + 1])).filter(([key]) => key.startsWith('autoMemory')));
    return memory;
  };
  assert.deepEqual(settings(claudeArgs(base, 3)), { autoMemoryEnabled: false });
  const own = memoryFolder(root, 'ana');
  assert.equal(own, join(root, 'bases', 'perfiles', 'ana', 'memoria'));
  assert.deepEqual(settings(claudeArgs({ ...base, memory: own }, 3)), { autoMemoryEnabled: true, autoMemoryDirectory: own });
  assert.equal(memoryFolder(root, 'carla'), null, 'sin carpeta propia queda apagada');
  assert.equal(memoryFolder(root, null), null, 'sin perfil queda apagada');
});

/** Un Claude falso que informa la memoria con que arrancó, como la línea `init` del CLI, y su entorno. */
function startedWith(memory: string | null) {
  const bin = join(mkdtempSync(join(tmpdir(), 'ce-claude-')), 'claude');
  writeFileSync(bin, `#!/usr/bin/env node
const line = (value) => console.log(JSON.stringify(value));
line({ type: 'system', subtype: 'init'${memory ? `, memory_paths: { auto: ${JSON.stringify(memory)} }` : ''} });
line({ type: 'assistant', message: { content: [{ type: 'text', text: String(process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY) }] } });
setTimeout(() => line({ type: 'result', structured_output: { args: process.argv.slice(2) } }), 200);
`);
  chmodSync(bin, 0o755);
  return bin;
}

test('al arrancar se comprueba la memoria: con otra carpeta, la ejecución se corta', { skip: process.platform === 'win32' }, async () => {
  const cwd = twoProfiles();
  const run = async (profile: string | null, memory: string | null) => {
    const events: AgentEvent[] = [];
    const input: ExecutorInput = { ...base, profile, cwd, onEvent: (event) => events.push(event) };
    const { args } = (await claudeExecutor(startedWith(memory), 3)(input)) as { args: string[] };
    return { args, disabled: events[0].body };
  };
  const own = memoryFolder(cwd, 'ana') as string;
  const { args, disabled } = await run('ana', own);
  assert.equal(disabled, 'undefined');
  assert.ok(args.includes('Read(./bases/perfiles/bruno/**)'), 'el executor calcula lo que se niega');
  assert.equal((await run(null, null)).disabled, '1');
  await assert.rejects(run(null, '/root/.claude/projects/x/memory'), /memoria/);
  await assert.rejects(run('ana', memoryFolder(cwd, 'bruno')), /memoria/);
  await assert.rejects(run('ana', null), /memoria/);
});
