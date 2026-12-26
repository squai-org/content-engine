// La actualización 249: los agentes y las skills de la app dicen el objetivo y el motivo en lugar de pasos. Lo que alguien
// editó no se toca y todo se revierte.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { SLIDES_SKILL } from '../src/server/laminas.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { filesUnder } from '../src/server/composicion.ts';
import { setup } from './support.ts';

const FREEDOM = WORKSPACE_UPDATES.filter(({ number }) => number === 249);
const AGENTS = ['planner', 'productor', 'revisor', 'explorador', 'critico'];
const agentPath = (name: string) => `.claude/agents/${name}.md`;
const skillPath = (name: string) => `.claude/skills/${name}/SKILL.md`;

function workspace() {
  // El motor de video ya instaló sus skills, como en cualquier instalación.
  const { ctx } = setup(async () => null, {}, { updates: [134, 144, 145, 146, 148, 151] });
  const read = (path: string) => readFileSync(join(ctx.workspace.root, path), 'utf8');
  return { ctx, read, write: (path: string, text: string) => writeFileSync(join(ctx.workspace.root, path), text) };
}

test('las copias que trajo la app pasan a las nuevas y se instala lo que faltaba', () => {
  const { ctx, read } = workspace();
  applyWorkspaceUpdates(ctx, FREEDOM);
  for (const name of AGENTS) assert.equal(read(agentPath(name)), INITIAL_FILES[agentPath(name)], name);
  for (const name of ['composicion-hyperframes', 'audio-de-la-pieza', 'edicion-hyperframes', SLIDES_SKILL]) {
    assert.equal(read(skillPath(name)), readFileSync(`src/server/workspace-updates/assets/249-${name}.md`, 'utf8'), name);
  }
  assert.match(read(skillPath('diseno-pieza')), /la protagonista: el texto la acompaña/);
  assert.doesNotMatch(read(skillPath('diseno-pieza')), /solo eliges el rectángulo/);
  const photo = filesUnder(ctx.workspace.root).filter((path) => /^bases\/.*post-foto-squai.*\.md$|^\.claude\/.*post-foto-squai.*\.md$/.test(path));
  assert.ok(photo.length);
  for (const path of photo) assert.doesNotMatch(read(path), /pase visual/, path);
  const offered = (format: string) => ctx.workspace.profile('squai').agentContext('productor', format).skills.map(({ name }) => name);
  for (const format of ['post', 'carrusel', 'story']) assert.ok(offered(format).includes(SLIDES_SKILL), format);
  assert.ok(!offered('motion').includes(SLIDES_SKILL));
});

test('el coordinador sabe qué topes puede cambiar de un agente', () => {
  const { ctx, read } = workspace();
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === 248 || number === 249));
  assert.match(read(agentPath('coordinador')), /`maxMinutes` y `maxBudgetUsd`/);
});

test('lo que una persona editó queda como lo dejó, y lo que ya existía con ese nombre es suyo', () => {
  const { ctx, read, write } = workspace();
  const mine = `${read(agentPath('productor'))}\nSiempre en segunda persona.\n`;
  write(agentPath('productor'), mine);
  write(agentPath('explorador'), '---\nname: explorador\ndescription: El mío.\n---\n\nMío.\n');
  applyWorkspaceUpdates(ctx, FREEDOM);
  assert.equal(read(agentPath('productor')), mine);
  assert.match(read(agentPath('explorador')), /El mío/);
});

test('revertirla devuelve el workspace', () => {
  const { ctx, read } = workspace();
  const all = () => Object.fromEntries(filesUnder(ctx.workspace.root).filter((path) => !path.startsWith('.versiones')).map((path) => [path, read(path)]));
  const before = all();
  applyWorkspaceUpdates(ctx, FREEDOM);
  revertWorkspaceUpdate(ctx, 249);
  assert.deepEqual(all(), before);
});

test('los agentes de la app declaran sus topes, el productor puede pedir ayuda y la mirada nueva viene apagada', () => {
  const { ctx } = workspace();
  applyWorkspaceUpdates(ctx, FREEDOM);
  const settings = (name: string) => ctx.workspace.agentSettings(name);
  for (const name of ['planner', 'productor', 'revisor', 'critico']) {
    const { maxTurns, maxMinutes, maxBudgetUsd, model, effort } = settings(name);
    assert.ok(maxTurns && maxMinutes && maxBudgetUsd && model && effort, name);
  }
  assert.deepEqual(settings('productor').subagents, ['explorador']);
  assert.equal(settings('critico').enabled, false);
  assert.ok(!settings('explorador').tools.some((tool) => ['Write', 'Edit'].includes(tool)));
});
