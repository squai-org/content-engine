#!/usr/bin/env node
// `claude` falso del arnés de verificación: responde con la respuesta guardada del agente
// (respuestas/<agente>.json) en el mismo stream-json que el CLI real. Sin respuesta guardada, el
// resultado es un error que nombra al agente. Solo se usa con `launch --agentes-falsos`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
// Las herramientas del servidor, por el mismo transporte que usa el CLI.
const tools = args.includes('--mcp-config') ? JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers.contenido : undefined;
async function tool(name, input) {
  const response = await fetch(tools.url, {
    method: 'POST',
    headers: { ...tools.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }),
  });
  const { result } = await response.json();
  return result.isError ? null : JSON.parse(result.content[0].text);
}
const line = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
// Lo que va escribiendo, como lo cuenta el CLI cuando se le pide el texto parcial.
const partial = args.includes('--include-partial-messages');
const stream = (event) => partial && line({ type: 'stream_event', event, session_id: 'verify', parent_tool_use_id: null });
async function write(index, block, deltas, pause) {
  stream({ type: 'content_block_start', index, content_block: block });
  for (const delta of deltas) {
    stream({ type: 'content_block_delta', index, delta });
    if (partial && pause) await new Promise((done) => setTimeout(done, pause));
  }
  stream({ type: 'content_block_stop', index });
}
const agent = args[args.indexOf('--agent') + 1] ?? '';
const schema = JSON.parse(args[args.indexOf('--json-schema') + 1] ?? '{}');
const asked = schema.properties ?? {};
// Un encargo largo llega por stdin en vez de ir tras -p, como lo manda el servidor en Windows.
const after = args[args.indexOf('-p') + 1] ?? '';
const prompt = after && !after.startsWith('--') ? after : readFileSync(0, 'utf8');
// La preproducción de un video, su composición y la marca del perfil tienen su propia respuesta guardada.
const file = new URL(`./respuestas/${agent}${asked.propuesta ? '-propuesta' : asked.revision && !asked.aprobado ? '-composicion' : asked.brand ? '-marca' : ''}.json`, import.meta.url);
/** El audio de un video: la primera música de Sonidos que lista el encargo, y el MP4 que se escucha, aprobado. */
const audio = asked.imports
  ? { local: [/^- (\S+) · música · /m.exec(prompt)?.[1]].filter(Boolean), imports: [], notas: 'claude falso: la primera de Sonidos.' }
  : asked.aprobado ? { aprobado: true, revision: 'claude falso: audio aprobado.' } : null;
// Un pedido al diseñador que dice «(lento)» tarda unos segundos: da tiempo a editar mientras responde.
if (agent === 'disenador' && /\nPedido: [^\n]*\(lento\)/.test(prompt)) await new Promise((done) => setTimeout(done, 6000));
// En el chat, «(lento)» tarda unos segundos, «(falla)» falla solo la primera vez y «(largo)» responde un texto largo.
const asking = agent === 'coordinador' ? (/## Mensaje de la persona\n\n([\s\S]*?)\n\nResponde únicamente/.exec(prompt)?.[1] ?? '') : '';
if (asking.includes('(lento)')) {
  await write(0, { type: 'thinking', thinking: '' }, [{ type: 'thinking_delta', thinking: 'Comparo lo pendiente con lo que preguntas.' }]);
  await new Promise((done) => setTimeout(done, 4000));
}
const failed = join(process.cwd(), '..', 'claude-falso-fallo');
const failing = asking.includes('(falla)') && !existsSync(failed);
// Retomar la sesión y reconstruir el hilo son el mismo turno: fallan los dos.
if (failing && !args.includes('--resume')) writeFileSync(failed, '');
const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

line({ type: 'system', subtype: 'init', session_id: 'verify', tools: [], model: 'claude-falso' });
if (audio) {
  line({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, session_id: 'verify', total_cost_usd: 0, usage,
    result: 'Audio.', structured_output: audio });
} else if (failing || !(existsSync(file) || (agent === 'planner' && tools))) {
  line({ type: 'result', subtype: 'success', is_error: true, num_turns: 1, session_id: 'verify', total_cost_usd: 0, usage,
    result: `claude falso: no hay respuesta guardada para el agente ${agent}` });
} else {
  const answer = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  // Componer escribe la carpeta de la pieza, la que nombra el encargo: una escena mínima que el render real acepta.
  const folder = asked.revision && /HyperFrames en la carpeta `([^`]+)`/.exec(prompt)?.[1];
  if (folder) writeFileSync(join(folder, 'index.html'), readFileSync(new URL('./respuestas/composicion.html', import.meta.url), 'utf8'));
  // Una pieza que nace de su grabación va en el primer horario libre que lista el encargo.
  if (asked.scheduled_at) answer.scheduled_at = /: (\d{4}-\d\d-\d\dT[\d:.]+Z)/.exec(prompt)?.[1] ?? '';
  // El coordinador habla de las piezas pendientes que recibió: así se ve qué perfil le llegó.
  if (agent === 'coordinador') {
    const pieces = [...prompt.matchAll(/^\{"id":"([^"]+)","titulo":"([^"]+)".*"espera_de_la_persona":"/gm)];
    answer.piezas = pieces.map(([, id]) => id);
    answer.respuesta = asking.includes('(largo)')
      ? Array.from({ length: 30 }, (_, index) => `Punto ${index + 1}. Una línea de la respuesta larga.`).join('\n\n')
      : `Pendientes: ${pieces.map(([, , title]) => `**${title}**`).join(', ') || 'ninguno'}.`;
  }
  if (agent === 'coordinador' && tools) {
    // `(idea)` encarga una idea, `(aclara)` retoma la que espera un dato y `(producir)` propone producir la primera pieza.
    // `(marca)` propone añadir una regla a la voz del perfil y `(ajuste)`, un cambio solo para la primera pieza.
    // `(aprende)` propone guardar un aprendizaje.
    const waiting = /^\{"encargo":"([^"]+)".*"estado":"aclaracion"/m.exec(prompt)?.[1];
    if (asking.includes('(idea)')) await tool('encargar_idea', { encargo: asking, referencias: [] });
    if (asking.includes('(aclara)') && waiting) await tool('retomar_encargo', { encargo: waiting, aclaracion: asking });
    if (asking.includes('(producir)') && answer.piezas[0]) await tool('proponer_produccion', { pieza: answer.piezas[0] });
    if (asking.includes('(ajuste)') && answer.piezas[0]) await tool('proponer_ajuste', { pieza: answer.piezas[0], indicacion: asking });
    if (asking.includes('(aprende)')) {
      await tool('proponer_aprendizaje', { propuesta: '', texto: 'Cerrar con una pregunta cercana.', alcance: 'global', valor: '', pieza: '', motivo: 'Lo pidió la persona.', destino: '' });
    }
    if (asking.includes('(marca)')) {
      const cambios = [{ fuente: 'voz-y-tono.md', seccion: '', anterior: '', instruccion: 'Habla con un tono directo.' }];
      await tool('proponer_marca', { campo: 'tono', alcance: 'todas las piezas', conflicto: '', cambios });
    }
  }
  if (agent === 'coordinador' && partial) {
    const deltas = JSON.stringify(answer).match(/[\s\S]{1,12}/g).map((partial_json) => ({ type: 'input_json_delta', partial_json }));
    await write(1, { type: 'tool_use', id: 'verify-answer', name: 'StructuredOutput', input: {} }, deltas, asking.includes('(lento)') ? 200 : 0);
  }
  if (agent === 'planner' && tools) {
    // Un encargo del chat: usa la estrategia del perfil si existe. `(vago)` pide un dato la primera vez.
    const vague = prompt.includes('(vago)') && !prompt.includes('Aclaración:');
    const found = (await tool('buscar', { texto: 'estrategia', seccion: 'recursos' }))?.resultados.find(({ titulo }) => titulo === 'Estrategia');
    const read = found && (await tool('abrir', { id: found.id }));
    if (prompt.includes('(lento)')) await new Promise((done) => setTimeout(done, 4000));
    for (const key of Object.keys(answer)) delete answer[key];
    Object.assign(answer, {
      aclaracion: vague ? '¿Para qué servicio es la idea?' : '',
      idea: vague ? null : {
        title: 'Idea pedida en el chat', message: 'Una idea con un solo mensaje.', pillar: '', format: 'post', service: '',
        funnel: '', cta: '', hook: '', situation: '', scheduled_at: '', channels: [],
      },
      motivo: vague ? '' : 'Responde a lo que pediste con un solo mensaje.',
      referencias: read && !vague ? [{ id: read.id, motivo: 'Marca de qué habla el perfil' }] : [],
    });
  }
  line({ type: 'assistant', message: { content: [{ type: 'text', text: `claude falso: respuesta guardada de ${agent}` }] }, session_id: 'verify' });
  line({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, session_id: 'verify', total_cost_usd: 0, usage,
    result: 'Respuesta guardada.', structured_output: answer });
}
