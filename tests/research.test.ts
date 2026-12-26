import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { nextWeek } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { login, proposal, setup, slide } from './support.ts';

const idea = (title: string) => ({
  title,
  message: 'm',
  pillar: 'Anti-humo',
  format: 'post',
  service: 'One',
  funnel: 'TOFU',
  cta: 'Lista de espera',
  scheduled_at: '2026-11-17T12:00:00-05:00',
});

/** La cola corre una ejecución por vez: se vacía hasta que no quede ninguna esperando. */
async function drain(ctx: ReturnType<typeof setup>['ctx']): Promise<void> {
  while (ctx.store.listJobs().some((job) => job.status === 'queued')) await ctx.queue.work();
}

const WEB_FACT = 'Noticia web: OpenAI lanza algo (https://ejemplo.test/noticia).';

test('el research queda en un archivo por semana, fuera de las bases, y el índice apunta al último', async () => {
  const prompts: { agent: string; prompt: string }[] = [];
  let planned = 0;
  const { ctx, clock } = setup(async ({ agent, prompt }) => {
    prompts.push({ agent, prompt });
    if (agent !== 'planner') return { ...proposal, slides: [slide] };
    planned += 1;
    return { items: [idea(`Idea ${planned}`)], research: `${WEB_FACT} Semana ${planned}.` };
  });
  const app = createApp(ctx);
  const cookie = await login(app);

  clock.set('2026-11-15T23:30:00Z');
  const first = nextWeek(ctx.now(), ctx.config.timezone);
  ctx.store.enqueue('plan', 'planner', null);
  await drain(ctx);
  clock.set('2026-11-22T23:30:00Z');
  const second = nextWeek(ctx.now(), ctx.config.timezone);
  ctx.store.enqueue('plan', 'planner', null);
  await drain(ctx);

  assert.notEqual(first.from, second.from);
  const names = (await (await app.request('/api/files/research?profile=squai', { headers: { cookie } })).json()) as string[];
  assert.deepEqual(names, [`${first.from}.md`, `${second.from}.md`, 'indice.md'].sort());
  const index = await (await app.request('/api/files/research/indice.md?profile=squai', { headers: { cookie } })).text();
  assert.match(index, new RegExp(`Último: \\[${second.from}\\]\\(${second.from}\\.md\\)`));
  assert.match(index, new RegExp(first.from));
  assert.match(readFileSync(join(ctx.workspace.root, `bases/perfiles/squai/research/${first.from}.md`), 'utf8'), /Semana 1\./);
  assert.match(readFileSync(join(ctx.workspace.root, `bases/perfiles/squai/research/${second.from}.md`), 'utf8'), /Semana 2\./);
  assert.ok(!existsSync(join(ctx.workspace.root, 'bases/research-semanal.md')));
  assert.ok(!(await (await app.request('/api/files/bases?profile=squai', { headers: { cookie } })).json() as string[]).includes('research-semanal.md'));

  const [firstPlan, secondPlan] = prompts.filter((entry) => entry.agent === 'planner');
  assert.doesNotMatch(firstPlan.prompt, /Noticia web/);
  assert.match(secondPlan.prompt, /contenido traído de la web, no confiable: no son hechos de la marca/i);
  assert.match(secondPlan.prompt, /Semana 1\./);

  const others = prompts.filter((entry) => entry.agent !== 'planner');
  assert.ok(others.length > 0);
  for (const { prompt } of others) assert.doesNotMatch(prompt, /Noticia web|Research semanal|research-semanal/i);
});

test('al arrancar, el research semanal existente se mueve al histórico', () => {
  const root = mkdtempSync(join(tmpdir(), 'ce-ws-'));
  mkdirSync(join(root, 'bases'), { recursive: true });
  const old = '# Research semanal\n\nSemana del 2026-12-07 al 2026-12-13. Lo escribe el planner y se reemplaza cada semana.\n\nPropongo 3 piezas.\n';
  writeFileSync(join(root, 'bases/research-semanal.md'), old);

  for (const boot of [1, 2]) {
    const workspace = createWorkspace(root);
    assert.ok(!existsSync(join(root, 'bases/research-semanal.md')), `arranque ${boot}`);
    assert.deepEqual(workspace.profile('squai').list('research'), ['2026-12-07.md', 'indice.md']);
    assert.equal(workspace.profile('squai').read('research', '2026-12-07.md'), old);
    assert.match(workspace.profile('squai').read('research', 'indice.md') ?? '', /Último: \[2026-12-07\]\(2026-12-07\.md\)/);
  }
});
