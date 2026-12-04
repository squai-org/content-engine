#!/usr/bin/env node
// `claude` falso para tests/claude.test.ts. Primero escribe sus argumentos como un texto del
// asistente. Con `-p hang` se queda esperando hasta que lo maten; con `-p <nombre>` reproduce
// tests/fixtures/claude/<nombre>.jsonl en trozos pequeños, partiendo líneas entre trozos.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const prompt = args[args.indexOf('-p') + 1];
const echo = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: JSON.stringify(args) }] } })}\n`;

if (prompt === 'hang') {
  process.stdout.write(echo);
  setInterval(() => {}, 1000);
} else {
  const chunks = (echo + readFileSync(new URL(`${prompt}.jsonl`, import.meta.url), 'utf8')).match(/[\s\S]{1,97}/g);
  const next = () => {
    const chunk = chunks.shift();
    if (chunk !== undefined) process.stdout.write(chunk, () => setTimeout(next, 2));
  };
  next();
}
