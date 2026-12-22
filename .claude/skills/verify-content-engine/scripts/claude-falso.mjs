#!/usr/bin/env node
// `claude` falso del arnés de verificación: responde con la respuesta guardada del agente
// (respuestas/<agente>.json) en el mismo stream-json que el CLI real. Sin respuesta guardada, el
// resultado es un error que nombra al agente. Solo se usa con `launch --agentes-falsos`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const agent = args[args.indexOf('--agent') + 1] ?? '';
const schema = JSON.parse(args[args.indexOf('--json-schema') + 1] ?? '{}');
const asked = schema.properties ?? {};
// Un encargo largo llega por stdin en vez de ir tras -p, como lo manda el servidor en Windows.
const after = args[args.indexOf('-p') + 1] ?? '';
const prompt = after && !after.startsWith('--') ? after : readFileSync(0, 'utf8');
// Un guion por beats, la preproducción de video con propuesta de composición, el plan sobre una grabación, la revisión de sus
// fotogramas y la marca del perfil tienen su propia respuesta guardada.
const file = new URL(`./respuestas/${agent}${asked.propuesta ? '-propuesta' : asked.guion ? '-guion' : asked.graphics ? '-edicion' : asked.boxes ? '-ubicacion' : asked.revision ? '-composicion' : asked.brand ? '-marca' : ''}.json`, import.meta.url);
/** La elección de skills de la preproducción: la primera opción de cada función, con un motivo. */
const skillsChoice = (properties) => ({
  skills: Object.fromEntries(Object.entries(properties).map(([category, field]) => [
    category,
    { option: field.properties.option.enum[0], reason: `claude falso: ${field.properties.option.enum[0]} sirve a la idea.` },
  ])),
});
const line = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
// Un pedido al diseñador que dice «(lento)» tarda unos segundos: da tiempo a editar mientras responde.
if (agent === 'disenador' && /\nPedido: [^\n]*\(lento\)/.test(prompt)) await new Promise((done) => setTimeout(done, 6000));
const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

line({ type: 'system', subtype: 'init', session_id: 'verify', tools: [], model: 'claude-falso' });
if (asked.skills) {
  line({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, session_id: 'verify', total_cost_usd: 0, usage,
    result: 'Skills elegidas.', structured_output: skillsChoice(asked.skills.properties ?? {}) });
} else if (!existsSync(file)) {
  line({ type: 'result', subtype: 'success', is_error: true, num_turns: 1, session_id: 'verify', total_cost_usd: 0, usage,
    result: `claude falso: no hay respuesta guardada para el agente ${agent}` });
} else {
  const answer = JSON.parse(readFileSync(file, 'utf8'));
  // Componer escribe la carpeta de la pieza, la que nombra el encargo: una escena mínima que el render real acepta.
  const folder = asked.revision && /HyperFrames en la carpeta `([^`]+)`/.exec(prompt)?.[1];
  if (folder) writeFileSync(join(folder, 'index.html'), readFileSync(new URL('./respuestas/composicion.html', import.meta.url), 'utf8'));
  // Una pieza que nace de su grabación va en el primer horario libre que lista el encargo.
  if (asked.scheduled_at) answer.scheduled_at = /: (\d{4}-\d\d-\d\dT[\d:.]+Z)/.exec(prompt)?.[1] ?? '';
  // La regla de CTA no admite repetir la palabra entre piezas: cada respuesta trae una distinta.
  if (typeof answer.cta_word === 'string' && answer.cta_word) {
    answer.cta_word += Array.from({ length: 4 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  }
  line({ type: 'assistant', message: { content: [{ type: 'text', text: `claude falso: respuesta guardada de ${agent}` }] }, session_id: 'verify' });
  line({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, session_id: 'verify', total_cost_usd: 0, usage,
    result: 'Respuesta guardada.', structured_output: answer });
}
