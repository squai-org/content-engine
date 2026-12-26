import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INITIAL_FILES } from '../src/server/initial-files.ts';

/** Los campos del frontmatter de un agente inicial, como texto. */
function frontmatter(agent: string): Record<string, string> {
  const text = INITIAL_FILES[`.claude/agents/${agent}.md`];
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  return Object.fromEntries(
    block.split(/\r?\n/).map((line) => {
      const at = line.indexOf(':');
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }),
  );
}

for (const agent of ['planner', 'productor', 'revisor', 'explorador', 'critico', 'coordinador', 'bibliotecario', 'evaluador']) {
  test(`el ${agent} inicial declara tope de turnos, esfuerzo y modelo por ID`, () => {
    const fields = frontmatter(agent);
    assert.match(fields.maxTurns ?? '', /^[1-9]\d*$/);
    assert.ok(['low', 'medium', 'high', 'xhigh', 'max'].includes(fields.effort), `effort: ${fields.effort}`);
    // Un ID completo (claude-sonnet-5-5), no un alias (sonnet, opus, haiku) que cambia de modelo sin aviso.
    assert.match(fields.model ?? '', /^claude-[a-z]+-\d+(-\d+)*$/);
  });
}
