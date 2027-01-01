// `ver_agenda` bajo demanda (#301): qué le llega al modelo con el Claude Code fijado y una API falsa. El descubrimiento de
// MCP necesita `ToolSearch` en `--tools`, y la app no la ofrece: el esquema de la agenda va directo aunque el entorno pida
// diferirlo. Si una versión nueva lo difiere, esta prueba falla y la decisión se vuelve a tomar.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { agendaTool } from '../src/server/agenda.ts';
import { claudeExecutor } from '../src/server/claude.ts';
import { serveTools } from '../src/server/mcp.ts';
import { claudeBin, emptyHome, fakeApi, realClaude, useFakeApi } from './claude-instalado.ts';
import { setup } from './support.ts';

const AGENDA = 'mcp__contenido__ver_agenda';
const schema = { type: 'object', properties: { listo: { type: 'boolean' } }, required: ['listo'] };
type Sent = { tools: { name: string }[]; messages: unknown[] };

/** Tres encargos de una misma sesión, el último ya compactado, con el descubrimiento de MCP forzado o apagado. */
async function ask(t: Parameters<typeof useFakeApi>[0], search: 'true' | 'false', noTools: boolean) {
  const { home, root, write } = emptyHome();
  write(join(root, '.claude/agents/coordinador.md'), '---\nname: coordinador\ndescription: d\n---\np\n');
  const done = { name: 'StructuredOutput', input: { listo: true } };
  let full = false;
  const api = await fakeApi(
    [
      { name: AGENDA, input: { desde: '2027-03-29', hasta: '2027-04-04' } },
      { name: 'ToolSearch', input: { query: 'select:Bash' } },
      { name: 'Bash', input: { command: 'echo no' } },
      done, done,
      // El resumen que Claude Code pide al compactar.
      null,
    ],
    [],
    // Con la ventana casi llena, Claude Code resume la conversación antes del encargo siguiente.
    () => (full ? 990_000 : 1),
  );
  useFakeApi(t, home, api);
  process.env.ENABLE_TOOL_SEARCH = search;
  const world = setup(async () => ({}));
  const { server, close } = await serveTools('contenido', [agendaTool(world.ctx, 'squai')], String);
  t.after(close);
  let resume: string | null = null;
  for (const prompt of ['UNO', 'DOS', 'TRES']) {
    full = prompt === 'DOS';
    await claudeExecutor(claudeBin, 100, { isolated: true })({ agent: 'coordinador', prompt, tools: ['Read', 'Glob', 'Skill'], noTools, servers: [server], schema, profile: 'squai', cwd: root, session: { resume }, onSession: (id) => (resume = id) });
  }
  return api.requests.map((raw) => ({ raw, ...(JSON.parse(raw) as Sent) }));
}

for (const [who, noTools] of [['el chat', true], ['un encargo que lee', false]] as const) {
  test(`Claude Code real: ${who} recibe el esquema de la agenda desde el primer paso, también al compactar`, { ...realClaude, timeout: 180_000 }, async (t) => {
    const before = process.env.ENABLE_TOOL_SEARCH;
    t.after(() => (before === undefined ? delete process.env.ENABLE_TOOL_SEARCH : (process.env.ENABLE_TOOL_SEARCH = before)));

    const direct = await ask(t, 'false', noTools);
    const searched = await ask(t, 'true', noTools);
    const agenda = (request: Sent) => request.tools.find(({ name }) => name === AGENDA);
    const offered = agenda(direct[0]);
    assert.ok(offered);
    for (const request of searched) {
      assert.deepEqual(agenda(request), offered, 'el mismo esquema, entero, que con la carga directa');
      assert.equal(request.tools.some(({ name }) => name === 'ToolSearch'), false);
    }
    const last = searched.at(-1)!;
    assert.match(last.raw, /continued from a previous conversation/);
    // La agenda responde a la primera; lo que no se ofreció no existe, se nombre como se nombre.
    assert.match(searched[1].raw, /horarios_preferidos_libres/);
    assert.match(searched[3].raw, /No such tool available: ToolSearch/);
    assert.match(searched[3].raw, /No such tool available: Bash/);
  });
}
