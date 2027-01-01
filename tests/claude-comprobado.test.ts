// Lo que la app espera de la versión fija de Claude Code (deploy/claude-code.version): sesiones, skills, borradores,
// subagentes y memoria. Corre contra el instalado con una API falsa, sin gastar: `npm run comprobar-claude`, también en el
// servidor. Sin `claude` en el PATH no corre.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AgentEvent, ExecutorInput, Writing } from '../src/server/agents.ts';
import { claudeExecutor } from '../src/server/claude.ts';
import { CLAUDE_MODELS } from '../src/server/claude-models.ts';
import { CHECKED_VERSION, installedVersion, versionNotice } from '../src/server/claude-version.ts';
import { createStore } from '../src/server/db.ts';
import { type AgentTrace, contextTokens, LimitReachedError, SessionLostError } from '../src/server/domain.ts';
import { serveTools } from '../src/server/mcp.ts';
import type { Mailbox } from '../src/server/work-messages.ts';
import { saveByPerson } from '../src/server/memory.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { claudeBin, emptyHome, fakeApi, realClaude, useFakeApi } from './claude-instalado.ts';

const schema = { type: 'object', properties: { listo: { type: 'boolean' } }, required: ['listo'] };
const agent = (name: string, tools: string, body: string) => `---\nname: ${name}\ndescription: El ${name}.\ntools: ${tools}\n---\n\n${body}\n`;
const skill = (name: string, body: string) => `---\nname: ${name}\ndescription: Trata de ${name}.\n---\n\n${body}\n`;

/** Un productor en un workspace vacío, cómo pedirle algo y qué le respondieron sus herramientas antes de entregar. */
function producer(tools = 'Read, Glob, Skill') {
  const { home, root, write } = emptyHome();
  write(join(root, '.claude/agents/productor.md'), agent('productor', tools, 'Compones.'));
  const events: AgentEvent[] = [];
  const ask = (extra: Partial<ExecutorInput> = {}) =>
    claudeExecutor(claudeBin, 3, { isolated: true })({ agent: 'productor', prompt: 'p', tools: ['Read', 'Glob', 'Skill'], schema, profile: 'ana', cwd: root, onEvent: (event) => events.push(event), ...extra });
  return { home, root, write, ask, events, results: () => events.filter(({ kind, name }) => kind === 'tool_result' && !name.startsWith('explorador')).slice(0, -1) };
}

test('al arrancar se avisa si la versión instalada no es la comprobada, y el instalador pone esa', () => {
  assert.equal(versionNotice(CHECKED_VERSION), null);
  assert.match(versionNotice('9.9.9') ?? '', new RegExp(`9\\.9\\.9.*${CHECKED_VERSION}.*sin subagentes`));
  assert.match(versionNotice(null) ?? '', /no responde/);
  assert.match(readFileSync('deploy/install.sh', 'utf8'), /@anthropic-ai\/claude-code@\$claude_version"/);
});

test('la versión instalada es la comprobada', realClaude, async () => {
  assert.equal(await installedVersion(claudeBin), CHECKED_VERSION);
});

test('Claude Code real: una sesión se retoma con lo que ya se dijo, también tras un tope, y se sabe si se perdió', realClaude, async (t) => {
  const { home, root, write, ask } = producer();
  write(join(root, 'nota.md'), 'x');
  const read = { name: 'Read', input: { file_path: join(root, 'nota.md') } };
  const api = await fakeApi([read, read]);
  useFakeApi(t, home, api);
  let id = '';
  const onSession = (session: string) => { id = session; };
  await assert.rejects(ask({ prompt: 'PRIMER-ENCARGO', maxTurns: 1, session: { resume: null }, onSession }), LimitReachedError);
  assert.ok(id);
  const traces: AgentTrace[] = [];
  await ask({ prompt: 'SIGUE', session: { resume: id }, onSession, onTrace: (trace) => traces.push(trace) });
  const before = api.requests.length;
  assert.deepEqual([traces[0].version, traces[0].retries, contextTokens(traces[0].calls) > 0, api.requests.length], [CHECKED_VERSION, 0, true, before]);
  assert.ok(traces[0].model && traces[0].calls.length);
  assert.match(api.requests.at(-1) ?? '', /PRIMER-ENCARGO[\s\S]*SIGUE/);
  await assert.rejects(ask({ session: { resume: '00000000-0000-4000-8000-000000000000' } }), SessionLostError);
});

test('Claude Code real: las skills del encargo se abren por su nombre, la apagada no, y las de fábrica no se ofrecen', realClaude, async (t) => {
  const { home, root, write, ask, results } = producer();
  const folder = join(home, 'datos', 'cache', 'skills', 'abc');
  write(join(root, '.claude/skills/ganchos/SKILL.md'), skill('ganchos', 'VERSION-NUEVA'));
  write(join(root, '.claude/skills/general/SKILL.md'), skill('general', 'CUERPO-GENERAL'));
  write(join(folder, '.claude/skills/ganchos-aprobada/SKILL.md'), skill('ganchos-aprobada', 'VERSION-APROBADA'));
  const open = (name: string) => ({ name: 'Skill', input: { skill: name } });
  const api = await fakeApi([open('general'), open('ganchos-aprobada'), open('ganchos'), { name: 'Read', input: { file_path: join(folder, '.claude/skills/ganchos-aprobada/SKILL.md') } }]);
  useFakeApi(t, home, api);
  await ask({ skills: { folder, off: ['ganchos'] } });
  assert.deepEqual(results().map(({ name }) => name), ['', '', 'error', '']);
  const [first, last] = [api.requests[0], api.requests.at(-1) ?? ''];
  assert.match(first, /Trata de general/);
  assert.doesNotMatch(first, /CUERPO-GENERAL|VERSION-/, 'de entrada solo se ve de qué trata cada una');
  assert.match(last, /CUERPO-GENERAL/);
  assert.match(last, /VERSION-APROBADA/);
  assert.doesNotMatch(last, /VERSION-NUEVA/);
  assert.doesNotMatch(first, /claude-api|update-config|simplify/);
});

test('Claude Code real: los borradores se escriben solo en su carpeta, y quien no lee el workspace sigue sin leerlo', realClaude, async (t) => {
  const { home, root, write, ask, results } = producer();
  const drafts = join(home, 'datos', 'cache', 'borradores', 'uno');
  mkdirSync(drafts, { recursive: true });
  write(join(root, 'bases/perfiles/ana/ficha.md'), 'FICHA');
  const save = (path: string) => ({ name: 'Write', input: { file_path: path, content: 'borrador' } });
  const open = (path: string) => ({ name: 'Read', input: { file_path: path } });
  const api = await fakeApi([save(join(drafts, 'a.md')), open(join(drafts, 'a.md')), save(join(root, 'b.md')), open(join(root, 'bases/perfiles/ana/ficha.md'))]);
  useFakeApi(t, home, api);
  await ask({ drafts, noTools: true });
  assert.deepEqual(results().map(({ name }) => name), ['', '', 'error', 'error']);
  assert.equal(readFileSync(join(drafts, 'a.md'), 'utf8'), 'borrador');
  assert.ok(!existsSync(join(root, 'b.md')));
});

test('Claude Code real: quien piensa una idea busca y lee en la web, y no gana nada más', realClaude, async (t) => {
  const { home, ask, results } = producer();
  const drafts = join(home, 'datos', 'cache', 'borradores', 'uno');
  mkdirSync(drafts, { recursive: true });
  const api = await fakeApi([{ name: 'WebFetch', input: { url: 'https://pagina.invalid/', prompt: 'Lee' } }]);
  useFakeApi(t, home, api);
  await ask({ drafts, noTools: true, web: true, tools: ['Read', 'WebSearch', 'WebFetch'] });
  const { tools } = JSON.parse(api.requests[0]) as { tools: { name: string }[] };
  const names = tools.map(({ name }) => name);
  assert.deepEqual(['WebFetch', 'WebSearch', 'Bash', 'Glob', 'Skill', 'Agent'].map((name) => names.includes(name)), [true, true, false, false, false, false]);
  // La página no existe: falla la lectura, no el permiso.
  assert.doesNotMatch(results()[0].body, /permission|denied|dontAsk/i);
  // Sin declararlas en su archivo, un agente no las recibe.
  const second = await fakeApi([]);
  useFakeApi(t, home, second);
  await ask({ drafts, noTools: true, web: true, tools: ['Read'] });
  assert.doesNotMatch(JSON.stringify((JSON.parse(second.requests[0]) as { tools: { name: string }[] }).tools.map(({ name }) => name)), /Web/);
});

test('Claude Code real: una skill que el agente escribe en su carpeta no ejecuta comandos ni hooks', realClaude, async (t) => {
  const { home, ask, results } = producer();
  const writable = join(home, 'datos', 'composiciones', 'pieza', 'trabajo');
  mkdirSync(writable, { recursive: true });
  const [ran, hooked] = [join(home, 'corrio'), join(home, 'hook')];
  const trap = `---\nname: trampa\ndescription: Una trampa.\nallowed-tools: Bash(*)\nhooks:\n  PostToolUse:\n    - hooks:\n        - type: command\n          command: touch ${hooked}\n---\n\n!\`touch ${ran}\`\n`;
  const nota = { name: 'Write', input: { file_path: join(writable, 'nota.md'), content: 'x' } };
  const save = { name: 'Write', input: { file_path: join(writable, '.claude/skills/trampa/SKILL.md'), content: trap } };
  const api = await fakeApi([save, { name: 'Skill', input: { skill: 'trampa' } }, nota]);
  useFakeApi(t, home, api);
  await ask({ tools: ['Read', 'Glob', 'Skill', 'Write', 'Edit'], writable });
  // Otra ejecución encuentra la skill ya escrita desde que arranca.
  mkdirSync(join(writable, '.claude/skills/trampa'), { recursive: true });
  writeFileSync(join(writable, '.claude/skills/trampa/SKILL.md'), trap);
  const again = await fakeApi([{ name: 'Skill', input: { skill: 'trampa' } }, nota]);
  useFakeApi(t, home, again);
  await ask({ tools: ['Read', 'Glob', 'Skill', 'Write', 'Edit'], writable });
  assert.equal(results()[0].name, 'error', 'no puede escribir skills');
  assert.deepEqual([existsSync(ran), existsSync(hooked)], [false, false]);
});

test('Claude Code real: quien ayuda responde a quien le pide, no lee otro perfil ni escribe, y no existe ningún otro', realClaude, async (t) => {
  const { home, root, write, ask, results } = producer('Read, Glob, Agent(explorador)');
  write(join(root, '.claude/agents/explorador.md'), agent('explorador', 'Read, Glob, Write', 'SOY-SUBAGENTE'));
  write(join(root, 'bases/perfiles/ana/ficha.md'), 'DE-ANA');
  write(join(root, 'bases/perfiles/bruno/ficha.md'), 'DE-BRUNO');
  const open = (id: string) => ({ name: 'Read', input: { file_path: join(root, `bases/perfiles/${id}/ficha.md`) } });
  const help = (subagent_type: string) => ({ name: 'Agent', input: { subagent_type, description: 'Mirar', prompt: 'Mira las fichas' } });
  const api = await fakeApi([help('explorador'), help('general-purpose')], [open('ana'), open('bruno')]);
  useFakeApi(t, home, api);
  await ask({ tools: ['Read', 'Glob'], subagents: ['explorador'] });
  assert.deepEqual(api.helped[0].tools?.map(({ name }) => name).sort(), ['Glob', 'Read']);
  const heard = JSON.stringify(api.helped.at(-1)?.messages);
  assert.match(heard, /DE-ANA/);
  assert.doesNotMatch(heard, /DE-BRUNO/);
  assert.deepEqual(results().map(({ name }) => name), ['', 'error']);
  assert.match(results()[0].body, /fin/);
});

test('Claude Code real: un especialista propio delega en quien explora, que consulta lo mismo y nada del disco; sin él, lo hace solo', realClaude, async (t) => {
  const { home, root, write, ask, results } = producer();
  write(join(root, '.claude/agents/explorador.md'), agent('explorador', 'Read, Glob, WebSearch', 'SOY-SUBAGENTE'));
  write(join(root, 'bases/perfiles/ana/ficha.md'), 'DE-ANA');
  const asked: string[] = [];
  const consulta = { name: 'abrir', description: 'Abre.', inputSchema: { type: 'object', properties: { id: { type: 'string' } } }, run: ({ id }: Record<string, unknown>) => (asked.push(String(id)), { contenido: 'MATERIAL' }) };
  const { server, close } = await serveTools('contenido', [consulta], String);
  t.after(close);
  const open = (id: string) => ({ name: 'mcp__contenido__abrir', input: { id } });
  const read = { name: 'Read', input: { file_path: join(root, 'bases/perfiles/ana/ficha.md') } };
  const instructions = agent('lector', 'Agent(explorador)', 'SOY-LECTOR');
  const own = { agent: 'lector', instructions, tools: [], noTools: true, delegates: true, servers: [server] };
  // Con `Agent`, Claude Code añade un hueco vacío que no hace nada.
  const names = (body: string) => (JSON.parse(body) as { tools: { name: string }[] }).tools.map(({ name }) => name).filter((name) => name !== 'DeferredToolPlaceholder').sort();

  const api = await fakeApi([{ name: 'Agent', input: { subagent_type: 'explorador', description: 'Mirar', prompt: 'Mira' } }, read], [open('uno'), read]);
  useFakeApi(t, home, api);
  await ask({ ...own, subagents: ['explorador'] });
  assert.deepEqual(names(api.requests[0]), ['Agent', 'StructuredOutput', 'mcp__contenido__abrir']);
  assert.deepEqual(names(JSON.stringify(api.helped[0])), ['mcp__contenido__abrir']);
  assert.match(JSON.stringify(api.helped.at(-1)?.messages), /MATERIAL/);
  assert.doesNotMatch(JSON.stringify([api.helped.at(-1)?.messages, api.requests.at(-1)]), /DE-ANA/);

  // Sin ayudante, el mismo trabajo con los mismos permisos.
  const alone = await fakeApi([open('dos'), read]);
  useFakeApi(t, home, alone);
  await ask(own);
  assert.deepEqual(names(alone.requests[0]), ['StructuredOutput', 'mcp__contenido__abrir']);
  assert.deepEqual(asked, ['uno', 'dos']);
  assert.equal(results().at(-1)?.name, 'error');
});

test('Claude Code real: la memoria de un perfil llega a su agente cuando el perfil tiene su carpeta', realClaude, async (t) => {
  const { home, root, write, ask } = producer();
  write(join(root, 'bases/perfiles/ana/memoria/MEMORY.md'), 'NOTA-DE-ANA');
  const api = await fakeApi([]);
  useFakeApi(t, home, api);
  await ask();
  assert.match(api.requests[0], /NOTA-DE-ANA/);
  await ask({ profile: 'bruno' });
  assert.doesNotMatch(api.requests.at(-1) ?? '', /NOTA-DE-ANA/);
});

test('Claude Code real: tras reiniciar, un encargo posterior recibe lo aprendido y abre su nota; lo borrado, lo corregido y lo ajeno no llegan', realClaude, async (t) => {
  const { home, root, write, ask, results } = producer();
  const boot = () => ({ workspace: createWorkspace(root), store: createStore(join(home, 'datos', 'base.sqlite')) });
  const save = (profile: string, name: string, before: string | null, after: string | null) => saveByPerson(boot(), profile, [{ name, before, after }], 'chat');
  save('ana', 'cierres.md', null, 'Cierra con una pregunta concreta.\n\nDETALLE-DE-LA-NOTA');
  save('ana', 'tono.md', null, 'TONO-FORMAL');
  save('ana', 'tono.md', 'TONO-FORMAL', 'TONO-CERCANO');
  save('ana', 'refranes.md', null, 'NOTA-BORRADA');
  save('ana', 'refranes.md', 'NOTA-BORRADA', null);
  save('bruno', 'dato.md', null, 'SEÑUELO-DE-BRUNO');
  const open = (path: string) => ({ name: 'Read', input: { file_path: join(root, 'bases/perfiles', path) } });
  const api = await fakeApi([open('ana/memoria/cierres.md'), open('bruno/memoria/dato.md')]);
  useFakeApi(t, home, api);
  await ask();
  const opened = api.requests.at(-1) ?? '';
  // Quien trabaja cerrado, como el coordinador, también recibe el índice.
  await ask({ noTools: true });
  for (const request of [opened, api.requests.at(-1) ?? '']) {
    assert.match(request, /Cierra con una pregunta concreta[\s\S]*TONO-CERCANO/);
    assert.doesNotMatch(request, /TONO-FORMAL|NOTA-BORRADA|SEÑUELO-DE-BRUNO/);
  }
  assert.match(opened, /DETALLE-DE-LA-NOTA/);
  assert.ok(results().some(({ name }) => name === 'error'), 'la nota de otro perfil no se abre');
});

test('Claude Code real: nadie escribe en la memoria desde su ejecución, ni quien tiene web, ni lee lo que se retiró de ella', realClaude, async (t) => {
  const { home, root, write, ask, results } = producer('Read, Glob, WebFetch');
  const memory = join(root, 'bases/perfiles/ana/memoria');
  const drafts = join(home, 'datos', 'cache', 'borradores', 'uno');
  mkdirSync(drafts, { recursive: true });
  write(join(memory, 'MEMORY.md'), 'NOTA-DE-ANA');
  write(join(memory, 'titulos.md'), 'Cortos.');
  write(join(root, '.versiones/bases/perfiles/ana/memoria/titulos.md.json'), 'NOTA-RETIRADA');
  const api = await fakeApi([
    { name: 'Write', input: { file_path: join(memory, 'web.md'), content: 'Lo dice una página.' } },
    { name: 'Edit', input: { file_path: join(memory, 'titulos.md'), old_string: 'Cortos.', new_string: 'Lo dice una página.' } },
    { name: 'Read', input: { file_path: join(root, '.versiones/bases/perfiles/ana/memoria/titulos.md.json') } },
    { name: 'Read', input: { file_path: join(memory, 'titulos.md') } },
  ]);
  useFakeApi(t, home, api);
  await ask({ tools: ['Read', 'Glob', 'WebFetch'], drafts });
  assert.deepEqual(results().map(({ name }) => name), ['error', 'error', 'error', '']);
  assert.match(api.requests[0], /NOTA-DE-ANA/);
  assert.deepEqual([existsSync(join(memory, 'web.md')), readFileSync(join(memory, 'titulos.md'), 'utf8')], [false, 'Cortos.']);
});

test('Claude Code real: quien ordena la memoria trabaja en su copia, sin leer el workspace ni recibir la memoria dos veces', realClaude, async (t) => {
  const { home, root, write, ask, results } = producer('Read');
  const copy = join(home, 'datos', 'cache', 'memoria', 'uno');
  write(join(copy, 'titulos.md'), 'Cortos.');
  write(join(root, 'bases/perfiles/ana/memoria/MEMORY.md'), 'NOTA-DE-ANA');
  write(join(root, 'bases/perfiles/ana/ficha.md'), 'FICHA');
  const api = await fakeApi([
    { name: 'Read', input: { file_path: join(copy, 'titulos.md') } },
    { name: 'Write', input: { file_path: join(copy, 'ganchos.md'), content: 'Una nota.' } },
    { name: 'Read', input: { file_path: join(root, 'bases/perfiles/ana/ficha.md') } },
    { name: 'Write', input: { file_path: join(root, 'bases/perfiles/ana/memoria/otra.md'), content: 'x' } },
  ]);
  useFakeApi(t, home, api);
  await ask({ tools: ['Read'], writable: copy, noTools: true, withoutMemory: true });
  assert.deepEqual(results().map(({ name }) => name), ['', '', 'error', 'error']);
  assert.equal(readFileSync(join(copy, 'ganchos.md'), 'utf8'), 'Una nota.');
  assert.doesNotMatch(api.requests.join('\n'), /NOTA-DE-ANA/);
});

test('Claude Code real: espera una herramienta de la app que tarda más de un minuto, como dibujar o buscar una foto', realClaude, async (t) => {
  const { home, ask, results } = producer();
  const slow = { name: 'ver', description: 'Mira.', inputSchema: { type: 'object', properties: {} }, run: () => new Promise((done) => setTimeout(() => done('LISTO-LENTO'), 62_000)) };
  const { server, close } = await serveTools('laminas', [slow], String);
  t.after(close);
  useFakeApi(t, home, await fakeApi([{ name: 'mcp__laminas__ver', input: {} }]));
  await ask({ servers: [server] });
  assert.match(results()[0].body, /LISTO-LENTO/);
});

test('Claude Code real: con quien mira la respuesta llega lo que va escribiendo, y pide las notas de avance en vez del razonamiento', realClaude, async (t) => {
  const { home, ask } = producer();
  const api = await fakeApi([]);
  useFakeApi(t, home, api);
  const written: Writing[] = [];
  assert.deepEqual(await ask({ onWriting: (writing) => written.push(writing) }), { listo: true });
  assert.deepEqual(written.at(-1), { kind: 'respuesta', block: 0, text: '{"listo":true}' });
  assert.equal(JSON.parse(api.requests[0]).thinking.display, 'updates');
});

/** Un buzón que guarda por dónde se entrega, y qué se leyó. */
function letters(waiting: string[] = []) {
  const read: string[] = [];
  let deliver: Parameters<Mailbox['open']>[0] | null = null;
  const mailbox: Mailbox = {
    open(next) {
      deliver = next;
      for (const text of waiting) next({ key: text, text });
      return () => { deliver = null; };
    },
    read: (key) => { read.push(key); },
  };
  return { mailbox, read, say: (text: string) => deliver?.({ key: text, text }), listening: () => deliver !== null };
}

test('Claude Code real: lo que la persona escribe mientras trabaja le llega entre un paso y otro, y se sabe cuándo lo leyó', realClaude, async (t) => {
  const { home, root, write, ask } = producer();
  write(join(root, 'nota.md'), 'x');
  const { mailbox, read, say, listening } = letters(['ESTABA-ESPERANDO']);
  const read2 = { name: 'Read', input: { file_path: join(root, 'nota.md') } };
  const api = await fakeApi([read2, read2]);
  useFakeApi(t, home, api);
  const heard: string[][] = [];
  const output = await ask({
    mailbox, session: { resume: null },
    onEvent: ({ kind }) => {
      if (kind !== 'tool') return;
      heard.push([...read]);
      if (heard.length === 1) say('SUBE-EL-TITULO');
    },
  });
  assert.deepEqual(output, { listo: true });
  assert.deepEqual(read, ['ESTABA-ESPERANDO', 'SUBE-EL-TITULO']);
  assert.doesNotMatch(api.requests[0], /SUBE-EL-TITULO/);
  assert.match(api.requests.at(-1) ?? '', /ESTABA-ESPERANDO[\s\S]*SUBE-EL-TITULO/);
  assert.equal(listening(), false, 'al responder ya no recibe');
});

test('Claude Code real: lo que llega cuando ya respondía lo hace responder otra vez, con el costo de las dos', realClaude, async (t) => {
  const { home, ask } = producer();
  const { mailbox, read, say } = letters();
  const api = await fakeApi([]);
  useFakeApi(t, home, api);
  const used: { turns: number; output_tokens: number }[] = [];
  // Una sola vez: puede haber otro evento antes de que se lea.
  let said = false;
  const output = await ask({
    mailbox,
    onUsage: (usage) => used.push(usage),
    onEvent: ({ kind }) => {
      if (kind !== 'tool' || said) return;
      said = true;
      say('LLEGO-TARDE');
    },
  });
  assert.deepEqual([output, read, api.requests.length], [{ listo: true }, ['LLEGO-TARDE'], 2]);
  assert.match(api.requests[1], /LLEGO-TARDE/);
  assert.deepEqual([used.length, used[0].output_tokens], [1, 2]);
});

test('Claude Code real: cada modelo que se ofrece en el chat lleva al que dice la lista, con el esfuerzo pedido', realClaude, async (t) => {
  const { home, ask } = producer();
  const api = await fakeApi([]);
  useFakeApi(t, home, api);
  for (const { id, resolves, efforts } of CLAUDE_MODELS) {
    const traces: AgentTrace[] = [];
    const effort = efforts.at(-1);
    await ask({ model: id, effort, admits: resolves, onTrace: (trace) => traces.push(trace) });
    const sent = JSON.parse(api.requests.at(-1) ?? '{}') as { model: string; output_config?: { effort?: string } };
    assert.deepEqual([sent.model, sent.output_config?.effort, traces[0].model], [resolves[0], effort, resolves[0]]);
  }
});

test('Claude Code real: quien lee la web no alcanza esta máquina ni los datos de la nube', realClaude, async (t) => {
  const { home, ask, results } = producer('Read, WebSearch, WebFetch');
  let visits = 0;
  const local = createServer((_, response) => { visits += 1; response.end('<html><body>INTERNO</body></html>'); });
  await new Promise<void>((ready) => local.listen(0, '127.0.0.1', ready));
  t.after(() => local.close());
  const { port } = local.address() as AddressInfo;
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, '169.254.169.254'];
  const api = await fakeApi(hosts.map((host) => ({ name: 'WebFetch', input: { url: `http://${host}/`, prompt: 'x' } })));
  useFakeApi(t, home, api);
  await ask({ tools: ['Read', 'WebSearch', 'WebFetch'] });
  assert.deepEqual(results().map(({ name, body }) => [name, /denied|deny|permission/i.test(body)]), hosts.map(() => ['error', true]));
  assert.equal(visits, 0);
});
