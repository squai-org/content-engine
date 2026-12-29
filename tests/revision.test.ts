import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FolderReviewer } from '../src/server/composicion.ts';
import { answerMcp, REVIEW_SERVER, reviewServer } from '../src/server/revision.ts';

/** Un revisor falso que anota cada operación, su carpeta y sus opciones. */
function fakeReviewer() {
  const calls: { op: string; dir: string; options?: unknown }[] = [];
  const reviewer: FolderReviewer = {
    lint: async (dir) => (calls.push({ op: 'lint', dir }), { ok: true, report: { ok: true, findings: [] } }),
    check: async (dir, options) => (calls.push({ op: 'check', dir, options }), { ok: false, report: { ok: false, layout: { findings: [{ code: 'text_box_overflow' }] } } }),
    snapshot: async (dir, options) => (calls.push({ op: 'snapshot', dir, options }), { ok: true, report: { ok: true, contactSheets: ['review-phone.jpg'] } }),
    audio: async (dir) => (calls.push({ op: 'audio', dir }), { ok: false, report: { error: 'HyperFrames no pudo renderizar' } }),
  };
  return { reviewer, calls };
}

const call = (name: string, args: Record<string, unknown> = {}) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

test('la revisión visual de YouTube no permite lanzar un segundo render para medir el audio', async () => {
  const { reviewer, calls } = fakeReviewer();
  const list = await answerMcp(reviewer, 'dir', { id: 1, method: 'tools/list' }, true);
  assert.doesNotMatch(JSON.stringify(list), /"name":"audio"/);
  const reply = await answerMcp(reviewer, 'dir', call('audio'), true);
  assert.match(JSON.stringify(reply), /"isError":true/);
  assert.deepEqual(calls, []);
});

test('revisión MCP: expone solo lint, check, snapshot y audio, y siempre sobre la carpeta fija de la pieza', async () => {
  const { reviewer, calls } = fakeReviewer();
  const dir = '/data/composiciones/abc/trabajo';
  const init = (await answerMcp(reviewer, dir, { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } })) as { result: { serverInfo: { name: string } } };
  assert.equal(init.result.serverInfo.name, REVIEW_SERVER);
  assert.equal(await answerMcp(reviewer, dir, { jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const list = (await answerMcp(reviewer, dir, { jsonrpc: '2.0', id: 2, method: 'tools/list' })) as { result: { tools: { name: string; inputSchema: { properties: object } }[] } };
  assert.deepEqual(list.result.tools.map((tool) => tool.name), ['lint', 'check', 'snapshot', 'audio']);
  // Ninguna operación acepta rutas ni opciones de la consola.
  for (const tool of list.result.tools) for (const key of Object.keys(tool.inputSchema.properties)) assert.ok(['at', 'transiciones'].includes(key), key);

  // Los argumentos que no son instantes se descartan; una ruta pedida no cambia la carpeta.
  await answerMcp(reviewer, dir, call('check', { at: [1.5, -2, 'x', 3], transiciones: true, dir: '/etc', args: ['--output', '/'] }));
  await answerMcp(reviewer, dir, call('snapshot', { at: [] }));
  const result = (await answerMcp(reviewer, dir, call('lint'))) as { result: { content: { text: string }[]; isError: boolean } };
  assert.equal(result.result.isError, false);
  assert.deepEqual(JSON.parse(result.result.content[0].text), { ok: true, findings: [] });
  assert.deepEqual(calls, [
    { op: 'check', dir, options: { at: [1.5, 3], transitions: true } },
    { op: 'snapshot', dir, options: { at: [] } },
    { op: 'lint', dir },
  ]);

  // Un check con hallazgos no es un error de la herramienta: es el resultado que el productor corrige.
  const check = (await answerMcp(reviewer, dir, call('check'))) as { result: { content: { text: string }[]; isError: boolean } };
  assert.equal(check.result.isError, false);
  assert.match(check.result.content[0].text, /text_box_overflow/);
  // Un render de borrador que falla sí lo es, con el diagnóstico.
  const audio = (await answerMcp(reviewer, dir, call('audio'))) as { result: { content: { text: string }[]; isError: boolean } };
  assert.equal(audio.result.isError, true);
  assert.match(audio.result.content[0].text, /no pudo renderizar/);

  const unknown = (await answerMcp(reviewer, dir, call('render'))) as { result: { isError: boolean } };
  assert.equal(unknown.result.isError, true);
  assert.equal(calls.length, 5);
});

test('revisión MCP: el servidor se lanza con node y la carpeta de la pieza fija en sus argumentos', () => {
  const server = reviewServer({ dataDir: '/data', ffmpegPath: 'ffmpeg', headlessShellPath: undefined }, '/data/composiciones/abc/trabajo');
  assert.equal(server.name, REVIEW_SERVER);
  assert.equal(server.command, process.execPath);
  assert.match(server.args[0], /revision\.ts$/);
  assert.equal(JSON.parse(server.args[1]).dir, '/data/composiciones/abc/trabajo');
});
