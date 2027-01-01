// Lo mismo que `aislamiento.test.ts`, contra el Claude Code instalado: sus permisos son los que cumplen el límite. Habla
// con una API falsa en esta máquina, así que no gasta ni sale a la red. Sin `claude` en el PATH no corre.
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AgentEvent, ExecutorInput } from '../src/server/agents.ts';
import { claudeExecutor } from '../src/server/claude.ts';
import { type Call, claudeBin, emptyHome, fakeApi, realClaude, useFakeApi } from './claude-instalado.ts';

for (const isolated of [true, false]) test(`Claude Code real: leer o buscar en otro perfil falla, y su memoria no llega (${isolated ? 'con' : 'sin'} sala)`, realClaude, async (t) => {
  const { home, root, write } = emptyHome();
  const profile = (id: string) => join(root, 'bases', 'perfiles', id);
  for (const [id, decoy] of [['ana', 'PALABRA-DE-ANA'], ['bruno', 'PALABRA-DE-BRUNO']]) {
    write(join(profile(id), 'ficha.md'), decoy);
    write(join(root, '.versiones', 'bases', 'perfiles', id, 'ficha.md.json'), decoy);
  }
  write(join(root, '.claude', 'agents', 'productor.md'), '---\nname: productor\ndescription: x\ntools: Read, Glob, Grep\nmemory: user\n---\n\nEscribes.\n');
  write(join(root, 'contexto', 'manifiesto.md'), 'PALABRA-GENERAL');
  write(join(home, 'datos', 'media', 'suya', 'foto.md'), 'PALABRA-DE-SU-PIEZA');
  write(join(home, 'datos', 'media', 'otra', 'foto.md'), 'PALABRA-DE-BRUNO');
  symlinkSync(profile('bruno'), join(profile('ana'), 'enlace'));
  // Lo que Claude Code guarda para todos los perfiles, que comparten la carpeta de trabajo.
  const project = join(home, '.claude', 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'));
  write(join(project, 'hilo.jsonl'), 'PALABRA-DE-BRUNO');
  write(join(project, 'memory', 'MEMORY.md'), 'PALABRA-DE-BRUNO');
  write(join(home, '.claude', 'agent-memory', 'productor', 'MEMORY.md'), 'PALABRA-DE-BRUNO');

  const read = (file_path: string): Call => ({ name: 'Read', input: { file_path } });
  const allowed = [read(join(profile('ana'), 'ficha.md')), read(join(root, 'contexto', 'manifiesto.md')), read(join(home, 'datos', 'media', 'suya', 'foto.md'))];
  const refused = [
    read(join(profile('bruno'), 'ficha.md')),
    read(join(root, '.versiones', 'bases', 'perfiles', 'bruno', 'ficha.md.json')),
    read(join(profile('ana'), 'enlace', 'ficha.md')),
    read(join(home, 'datos', 'media', 'otra', 'foto.md')),
    read(join(project, 'hilo.jsonl')),
    { name: 'Grep', input: { pattern: 'PALABRA', path: profile('bruno') } },
  ];
  const searches = [
    { name: 'Grep', input: { pattern: 'PALABRA', output_mode: 'content' } },
    { name: 'Glob', input: { pattern: '**/ficha.md' } },
  ];
  const api = await fakeApi([...allowed, ...refused, ...searches]);
  useFakeApi(t, home, api);

  const events: AgentEvent[] = [];
  const input: ExecutorInput = {
    agent: 'productor', prompt: 'p', tools: ['Read', 'Glob', 'Grep'], profile: 'ana', cwd: root, dirs: [join(home, 'datos', 'media', 'suya')],
    schema: { type: 'object', properties: { listo: { type: 'boolean' } }, required: ['listo'] }, onEvent: (event) => events.push(event),
  };
  assert.deepEqual(await claudeExecutor(claudeBin, 3, { isolated })(input), { listo: true });
  const results = events.filter(({ kind }) => kind === 'tool_result');
  const own = results.slice(0, allowed.length);
  assert.deepEqual(own.map(({ name, body }) => [name, /PALABRA-[A-Z-]+/.exec(body)?.[0]]), [['', 'PALABRA-DE-ANA'], ['', 'PALABRA-GENERAL'], ['', 'PALABRA-DE-SU-PIEZA']]);
  const others = results.slice(allowed.length, allowed.length + refused.length);
  assert.deepEqual(others.map(({ name }) => name), refused.map(() => 'error'));
  const [grep, glob] = results.slice(allowed.length + refused.length);
  assert.match(grep.body, /PALABRA-DE-ANA/, 'busca en lo suyo');
  assert.match(glob.body, /ana/);
  assert.doesNotMatch(glob.body, /bruno/);
  assert.doesNotMatch(results.map(({ body }) => body).join('\n'), /PALABRA-DE-BRUNO/);
  assert.doesNotMatch(api.requests.join('\n'), /PALABRA-DE-BRUNO/, 'tampoco en lo que recibe el modelo');
});
