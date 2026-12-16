import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { SISTEMA_DE_VIDEO, videoZone } from '../src/server/domain.ts';
import { componentLibrary, graphicsRules, graphicsViolations, stickerSvg } from '../src/server/graficos.ts';
import { readValues } from '../src/server/valores.ts';

const TEMPLATE = readFileSync(resolve('tests/fixtures/workspace/templates/componentes.html'), 'utf8');
const SYSTEM_PATH = 'tests/fixtures/workspace/bases/sistema-de-video.md';
const SYSTEM = readFileSync(resolve(SYSTEM_PATH), 'utf8');
const library = componentLibrary(TEMPLATE);
const rules = (text = SYSTEM, service = 'One') => {
  const values = readValues(SISTEMA_DE_VIDEO, SYSTEM_PATH, text);
  return graphicsRules(values, service, videoZone(values, { subtitulos: true, graficos: true }));
};
const catalog = { icons: ['bulb', 'question', 'star', 'tap', 'tick', 'rocket'], characters: ['peep-bust-1', 'peep-bust-2'] };
const context = (said = 'hoy les cuento qué es un agente') => ({ catalog, words: 12, said });

/** Un plan con los 12 tipos que declara la biblioteca de prueba, dentro de la zona segura. */
export const ALL_KINDS = [
  { kind: 'lockup', x: 220, y: 330, from: 0, to: 2 },
  { kind: 'tag', text: 'Laura', x: 300, y: 900, from: 0, to: 2 },
  { kind: 'sticker', icon: 'bulb', x: 540, y: 500, size: 160, from: 1, to: 3, anim: 'glow', accent: 'secundario' },
  { kind: 'chip', text: '¿Qué es?', x: 540, y: 400, from: 2, to: 4, variant: 'soft' },
  { kind: 'note', text: 'ojo aquí', x: 500, y: 700, from: 3, to: 5 },
  { kind: 'peep', src: 'peep-bust-2', x: 800, y: 1100, from: 3, to: 6, accent: 'secundario' },
  { kind: 'jargon', items: [{ text: 'LLM', x: 200, y: 400 }, { text: 'RAG', x: 500, y: 400 }], strike: 5, fall: 6, from: 4, to: 7 },
  { kind: 'steps', times: [5, 6, 7], x: 540, y: 900, from: 5, to: 8 },
  { kind: 'flow', items: [{ text: 'Pides', t: 6 }, { text: 'Decide', t: 7 }], y: 600, from: 6, to: 9 },
  { kind: 'card', icon: 'rocket', text: 'Proyecto', x: 300, y: 700, from: 7, to: 9 },
  { kind: 'badge', icon: 'tick', text: 'En vivo', x: 540, y: 500, live: true, from: 8, to: 10 },
  { kind: 'cta', text: 'Escribe AGENTE', x: 540, y: 1290, from: 9, to: 11 },
];

test('la biblioteca de componentes declara los 12 tipos del plan y un plan con todos ellos es válido', () => {
  assert.deepEqual(Object.keys(library.kinds).sort(), ['badge', 'card', 'chip', 'cta', 'flow', 'jargon', 'lockup', 'note', 'peep', 'steps', 'sticker', 'tag']);
  assert.deepEqual(graphicsViolations(ALL_KINDS, library, rules(), context()), []);
});

test('el plan rechaza con motivo los tipos y campos que la biblioteca no declara y los campos que faltan', () => {
  const problems = graphicsViolations(
    [
      { kind: 'confeti', x: 1, y: 1, from: 0, to: 1 },
      { kind: 'tag', text: 'Hola', x: 300, y: 900, from: 0, to: 1, color: 'rojo' },
      { kind: 'chip', x: 300, y: 900, from: 0, to: 1 },
      { kind: 'sticker', icon: 'bulb', x: 540, y: 500, from: 0, to: 99, anim: 'baile' },
    ],
    library,
    rules(),
    context(),
  );
  assert.match(problems.join('\n'), /gráfico 1 es de tipo «confeti», que la biblioteca de componentes no declara/);
  assert.match(problems.join('\n'), /gráfico 2 \(tag\) lleva el campo «color», que su tipo no declara/);
  assert.match(problems.join('\n'), /gráfico 3 \(chip\) no trae el campo «text»/);
  assert.match(problems.join('\n'), /gráfico 4 \(sticker\): «to» es el índice de una palabra de la transcripción, de 0 a 11/);
  assert.match(problems.join('\n'), /gráfico 4 \(sticker\): «anim» es uno de ninguna, shake/);
});

test('un tipo nuevo en la plantilla se valida sin desplegar: basta declararlo', () => {
  const extended = componentLibrary(
    TEMPLATE.replace('"lockup": {', '"sello": { "campos": { "text": "texto", "x": "numero", "y": "numero" } },\n    "lockup": {'),
  );
  assert.deepEqual(graphicsViolations([{ kind: 'sello', text: 'Nuevo', x: 500, y: 500, from: 0, to: 1 }], extended, rules(), context()), []);
});

test('íconos y personajes salen del catálogo del workspace; los bustos excluidos y las criaturas no mencionadas se rechazan', () => {
  const plan = [
    { kind: 'sticker', icon: 'unicornio', x: 540, y: 500, from: 0, to: 1 },
    { kind: 'peep', src: 'peep-bust-60', x: 540, y: 1100, from: 0, to: 1 },
    { kind: 'peep', src: 'peep-bust-1', x: 540, y: 1100, from: 1, to: 2 },
    { kind: 'peep', src: 'peep-bust-404', x: 540, y: 1100, from: 1, to: 2 },
  ];
  const problems = graphicsViolations(plan, library, rules(), context()).join('\n');
  assert.match(problems, /gráfico 1 \(sticker\): el ícono «unicornio» no está en el catálogo/);
  assert.match(problems, /gráfico 2 \(peep\): el personaje «peep-bust-60» está excluido/);
  assert.match(problems, /gráfico 3 \(peep\): «peep-bust-1» es una criatura \(monstruo\): úsala solo si el guion la menciona/);
  assert.match(problems, /gráfico 4 \(peep\): el personaje «peep-bust-404» no está en el catálogo/);
  // Si el guion menciona la criatura, el personaje sirve; el busto excluido nunca.
  const mentioned = graphicsViolations(plan.slice(1, 3), library, rules(), context('el Monstruo de las tareas')).join('\n');
  assert.doesNotMatch(mentioned, /peep-bust-1/);
  assert.match(mentioned, /peep-bust-60/);
});

test('cada gráfico admite acento principal o secundario y el CTA solo el principal', () => {
  const problems = graphicsViolations(
    [
      { kind: 'chip', text: 'Hola', x: 540, y: 500, from: 0, to: 1, accent: 'secundario' },
      { kind: 'chip', text: 'Hola', x: 540, y: 500, from: 0, to: 1, accent: 'dorado' },
      { kind: 'cta', text: 'Escribe', x: 540, y: 1290, from: 1, to: 2, accent: 'secundario' },
    ],
    library,
    rules(),
    context(),
  ).join('\n');
  assert.doesNotMatch(problems, /gráfico 1/);
  assert.match(problems, /gráfico 2 \(chip\): «accent» es uno de principal, secundario/);
  assert.match(problems, /gráfico 3 \(cta\) va siempre con el acento principal/);
});

test('el sticker mide el factor del sistema de video por su size y con ese ancho queda dentro de la zona segura', () => {
  // 160 × 1,5 = 240 de ancho: centrado en x 180 llega hasta 60, fuera de la zona segura (x ≥ 65).
  const near = [{ kind: 'sticker', icon: 'bulb', x: 180, y: 600, size: 160, from: 0, to: 1 }];
  assert.match(graphicsViolations(near, library, rules(), context()).join('\n'), /gráfico 1 \(sticker\) mide 240 px de ancho como sticker y sale de la zona segura/);
  // Con un factor de 1,2 del documento (192 px) cabe: el valor manda sin desplegar.
  const smaller = SYSTEM.replace('graficos.sticker.factor: 1,5', 'graficos.sticker.factor: 1,2');
  assert.deepEqual(graphicsViolations(near, library, rules(smaller), context()), []);
});

test('los colores de acento son los del sistema de video según el servicio de la pieza', () => {
  assert.deepEqual(rules(SYSTEM, 'Grow').accents, { principal: '#44D4C8', secundario: '#F9C24D' });
  assert.deepEqual(rules(SYSTEM, 'Otro servicio').accents, { principal: '#8A8EF9', secundario: '#F9C24D' });
  assert.deepEqual(rules(SYSTEM.replace('graficos.personajes.excluidos: peep-bust-60, ', 'graficos.personajes.excluidos: '), 'One').excluded.includes('peep-bust-60'), false);
});

test('el sticker de un ícono de línea: silueta de papel con margen, sombra desplazada del acento y el dibujo en tinta, sin borde', () => {
  const line = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg"><g clip-path="url(#c)"><path d="M1 1H9V9H1Z M3 3H7V7H3Z" fill="black"/></g><defs><clipPath id="c"><rect width="10" height="10" fill="white"/></clipPath></defs></svg>';
  const sticker = stickerSvg(line, '#F9C24D', { paper: '#F4F6FF', ink: '#0A0C1A', margin: 0.075, offset: 0.05 });
  // Cada subtrazado se rellena por separado: el hueco del cuadrado también queda cubierto.
  assert.equal((sticker.match(/fill="#F9C24D" stroke="#F9C24D"/g) ?? []).length, 2);
  assert.equal((sticker.match(/fill="#F4F6FF" stroke="#F4F6FF"/g) ?? []).length, 2);
  assert.match(sticker, /<g transform="translate\(0\.50 0\.50\)">/);
  assert.match(sticker, /fill="#0A0C1A"/);
  assert.doesNotMatch(sticker, /fill="black"|clipPath/);
  assert.match(sticker, /viewBox="-3\.25 -3\.25 16\.50 16\.50"/);
});

test('respeta el mínimo del paquete y rechaza nombres heredados y stickers sin ancho', () => {
  assert.deepEqual(graphicsViolations([], library, rules(), context()), []);
  const required = rules(SYSTEM.replace('---', '---\ngraficos.minimos: 1'));
  assert.match(graphicsViolations([], library, required, context()).join(' '), /al menos un gráfico/);
  const invalid = [
    { kind: 'constructor', from: 1, to: 2 },
    { kind: 'sticker', icon: 'bulb', size: -1, x: 540, y: 500, from: 1, to: 2 },
  ];
  const problems = graphicsViolations(invalid, library, rules(), context()).join(' ');
  assert.match(problems, /«constructor»/);
  assert.match(problems, /ancho positivo/);
});
