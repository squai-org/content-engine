/** El chat y sus encargos con consola: dónde trabajan, qué se ve de lo que hacen y qué pasa donde no hay sala (ADR 0368). */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import * as chat from '../src/server/chat.ts';
import type { ConversationView } from '../src/server/domain.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { agentSettings } from '../src/server/workspace.ts';
import { coordinadorConTodo } from '../src/server/workspace-updates/368-coordinador-con-todo.ts';
import { purgeWorkFolders } from '../src/server/work-folders.ts';
import { setup, useTool } from './support.ts';

/** Un hilo de Squai donde el coordinador y quien recibe un encargo hacen lo que diga cada prueba. */
async function scene(turn: (input: ExecutorInput) => Promise<unknown>, works = true) {
  const inputs: ExecutorInput[] = [];
  const { ctx } = setup(async (input) => { inputs.push(input); return turn(input); }, {}, { adapter: async () => ({ name: 'claude-code', version: 'prueba', models: [], console: works }) });
  const adapter = await ctx.adapter();
  const say = async (text: string, thread?: string): Promise<ConversationView> => {
    const body = { text, key: crypto.randomUUID(), refs: [] };
    const { id } = thread ? chat.send(ctx, 'squai', thread, body, undefined, adapter) : chat.start(ctx, 'squai', body, adapter);
    await ctx.queue.work('chat');
    return chat.view(ctx, 'squai', id);
  };
  return { ctx, inputs, say };
}

const answer = { respuesta: 'Listo.', piezas: [] };

test('el coordinador trabaja con consola en la carpeta de su hilo, que sigue ahí en el mensaje siguiente', async () => {
  const { say, inputs } = await scene(async ({ drafts }) => {
    writeFileSync(join(drafts!, `${readdirSync(drafts!).length}.txt`), 'x');
    return answer;
  });
  const { id } = await say('Arma el reporte');
  await say('Ahora en Excel', id);
  await say('Otro tema');
  const [first, second, other] = inputs;
  assert.deepEqual([first.console, second.drafts, readdirSync(first.drafts!)], [true, first.drafts, ['0.txt', '1.txt']]);
  assert.ok(first.prompt.includes(first.drafts!), 'sabe cuál es su carpeta');
  assert.notEqual(other.drafts, first.drafts);
});

test('donde no hay consola, el coordinador trabaja como antes y no se le nombra ninguna carpeta', async () => {
  const { say, inputs } = await scene(async () => answer, false);
  await say('Arma el reporte');
  assert.deepEqual([inputs[0].console, inputs[0].drafts, inputs[0].noTools], [undefined, undefined, true]);
});

test('lo que hace en la consola, en la web y con sus archivos se ve en el hilo', async () => {
  const { say } = await scene(async ({ onEvent }) => {
    const use = (call: string, name: string, input: object, failed = false) => {
      onEvent?.({ kind: 'tool', name, body: JSON.stringify(input), call });
      onEvent?.({ kind: 'tool_result', name: failed ? 'error' : '', body: 'x', call });
    };
    use('a', 'Bash', { command: 'unzip a.zip', description: 'Descomprimir el paquete' });
    use('b', 'WebSearch', { query: 'tendencias de video' });
    use('c', 'Write', { file_path: '/x/y/reporte.md' });
    use('d', 'Bash', { command: 'falla', description: 'Medir el audio' }, true);
    use('e', 'mcp__contenido__buscar', { texto: 'x' });
    use('f', 'StructuredOutput', {});
    return answer;
  });
  const { messages } = await say('Revisa esto');
  assert.deepEqual(messages[0].activity?.steps.map(({ text, status }) => [text, status]), [
    ['Usó la consola: Descomprimir el paquete', 'hecho'],
    ['Buscó «tendencias de video» en la web', 'hecho'],
    ['Escribió reporte.md', 'hecho'],
    ['Usando la consola: Medir el audio: no se pudo', 'fallido'],
  ]);
});

test('un encargo trabaja con consola y puede llevar un enlace que encontró el coordinador', async () => {
  const { ctx, say, inputs } = await scene(async (input) => {
    if (input.agent !== 'coordinador') return { hallazgos: [], resumen: 'x', fuentes: [], informe: 'x', aclaracion: '' };
    const sent = await useTool(input, 'encargar_investigacion', { encargo: 'Lee https://informe.test/2027 y resume', referencias: [], fuentes: [] });
    assert.ok(sent.encargo, JSON.stringify(sent));
    return answer;
  });
  await say('Investiga el mercado');
  await ctx.queue.work();
  await ctx.queue.work('encargo');
  const researcher = inputs.find(({ agent }) => agent !== 'coordinador')!;
  assert.equal(researcher.console, true);
  assert.ok(!existsSync(researcher.drafts!), 'su carpeta se borra al terminar');
});

test('la carpeta de un hilo sin uso se borra al mes', () => {
  const { ctx } = setup(async () => answer);
  const root = join(ctx.config.dataDir, 'trabajo');
  for (const name of ['viejo', 'nuevo']) mkdirSync(join(root, name), { recursive: true });
  const old = new Date(Date.now() - 31 * 86_400_000);
  utimesSync(join(root, 'viejo'), old, old);
  purgeWorkFolders(ctx);
  assert.deepEqual(readdirSync(root), ['nuevo']);
});

test('el coordinador de fábrica gana la web y el tiempo, y lo que cambió la persona se respeta', () => {
  const path = '.claude/agents/coordinador.md';
  const updated = (before: string) => {
    let after = before;
    coordinadorConTodo.apply({ read: () => after, write: (_: string, content: string) => { after = content; } } as unknown as Parameters<typeof coordinadorConTodo.apply>[0]);
    return after;
  };
  const factory = agentSettings(updated(INITIAL_FILES[path] as string)).settings;
  assert.deepEqual([factory.tools, factory.maxMinutes], [['Read', 'Glob', 'Grep', 'Skill', 'WebSearch', 'WebFetch'], 20]);
  const own = '---\nname: coordinador\ndescription: d\ntools: Read, WebSearch\nmaxMinutes: 8\n---\n\ntools: Read\nmaxMinutes: 5\n';
  assert.equal(updated(own), own);
});
