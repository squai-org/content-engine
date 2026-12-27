// Qué cuenta como la misma idea y qué cuenta como un resultado: de eso depende que lo quitado no vuelva (#250).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ideas, loses, noteProblem, returning, without } from '../src/server/memory-notes.ts';

const note = (text: string, { name = 'Tema', description = 'De qué trata', tipo = 'nota' } = {}) => `---\nname: ${name}\ndescription: ${description}\ntipo: ${tipo}\norigen: a\n---\n\n${text}\n`;
const back = (text: string, forgotten: string[], kept: string[] = []) => returning('tema.md', text, kept, forgotten) !== null;

test('quitar una frase de un párrafo no quita las otras, y esa frase no vuelve sola ni dentro de otra', () => {
  const before = note('Los cierres llevan pregunta. Nunca terminan con un emoji de cohete.');
  assert.deepEqual(ideas(before), ['De qué trata', 'Los cierres llevan pregunta.', 'Nunca terminan con un emoji de cohete.']);
  const forgotten = ['Nunca terminan con un emoji de cohete.'];
  assert.ok(back(note('Nunca terminan con un emoji de cohete'), forgotten));
  assert.ok(back(note('Las piezas de marca nunca terminan con un emoji de cohete, tampoco en LinkedIn ni en historias cortas'), forgotten));
  assert.ok(back(note('Otra cosa', { name: 'Nunca terminan con un emoji de cohete' }), forgotten));
  assert.ok(!back(note('Los cierres llevan pregunta.'), forgotten));
});

test('lo contrario de lo quitado no es lo quitado', () => {
  assert.ok(!back(note('No usar emojis en los títulos'), ['Usar emojis en los títulos']));
  // Corregida a «no lleva», lo que decía antes sigue sin poder volver.
  assert.ok(back(note('El cierre siempre lleva una pregunta'), ['El cierre lleva una pregunta'], ['El cierre no lleva una pregunta']));
  assert.ok(back(note('Prefiere 5 láminas por pieza'), ['Prefiere 5 láminas'], ['Prefiere 7 láminas']));
  assert.ok(!back(note('Prefiere 7 láminas por pieza'), ['Prefiere 5 láminas'], ['Prefiere 7 láminas']));
});

test('un resultado va como hipótesis aunque no traiga cifras; una preferencia con números no es un resultado', () => {
  const problem = (text: string, extra = {}) => noteProblem('tema.md', note(text, extra), () => true);
  for (const text of ['Los carruseles con dato triplican el alcance', 'Los reels rinden mejor que los carruseles', 'Tuvo el doble de guardados', 'Llegó a 900 de alcance', 'Sube 40%']) assert.match(problem(text) ?? '', /hipotesis/, text);
  assert.match(problem('Nada', { name: '40% más guardados' }) ?? '', /hipotesis/);
  for (const text of ['Nombra la marca 2 veces como máximo', 'Pide comentarios en la lámina 5', 'Prefiere 7 láminas']) assert.equal(problem(text), null, text);
});

test('una idea retirada sale de la nota que la dice, y la nota se va si solo decía eso', () => {
  const text = note('Los cierres llevan pregunta.\n\n- Termina con una frase corta\n- Usa refranes populares');
  assert.equal(without(text, 'Usa refranes populares'), note('Los cierres llevan pregunta.\n\n- Termina con una frase corta'));
  assert.equal(without(text, 'De qué trata'), null);
  assert.equal(without(text, 'No usa refranes populares'), text);
  assert.equal(without(note('Usa refranes populares'), 'Usa refranes populares'), null);
});

test('cambiar el encabezado también deja atrás la versión anterior; sumar una pieza de origen, no', () => {
  const before = note('Los cierres llevan pregunta.');
  assert.ok(loses(before, note('Los cierres llevan pregunta.', { tipo: 'hipotesis' })));
  assert.ok(!loses(before, before.replace('origen: a', 'origen: a, b')));
  assert.ok(!loses(before, `${before}\nY son breves.\n`));
});
