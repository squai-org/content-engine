import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { type ItemView, ruleFile } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { login, proposal, setup } from './support.ts';

const voz = { base: 'bases/voz-y-tono.md', rule: 'Tuteo, sin jerga.' };
const ficha = { base: 'bases/servicios/one.md', rule: 'Precio vigente hasta 2027.' };

async function readItem(ctx: ReturnType<typeof setup>['ctx'], id: string) {
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  return (await (await app.request(`/api/items/${id}`, { headers })).json()) as ItemView;
}

test('el productor informa las reglas que aplicó, se guardan con la versión y la API las devuelve', async () => {
  const prompts: string[] = [];
  const { ctx } = setup(async ({ prompt }) => {
    prompts.push(prompt);
    return { ...proposal, rules: [voz, ficha] };
  });
  const item = lifecycle.create(ctx, { title: 'Mito del reemplazo', format: 'carrusel' });
  assert.equal((await readItem(ctx, item.id)).spec, null);

  await ctx.queue.work();
  assert.match(prompts[0], /rules/);
  assert.deepEqual((await readItem(ctx, item.id)).spec?.rules, [voz, ficha]);
});

test('el revisor reemplaza las reglas aplicadas al ajustar', async () => {
  const answers = [[voz], [ficha]];
  const { ctx } = setup(async () => ({ ...proposal, learning: '', rules: answers.shift() }));
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'general', text: 'Más corto.' }], status: 'ajustes' });
  await ctx.queue.work();
  assert.deepEqual((await readItem(ctx, item.id)).spec?.rules, [ficha]);
});

test('una respuesta sin reglas o con entradas mal formadas guarda solo las válidas', async () => {
  const answers: unknown[] = [undefined, [voz, { base: '', rule: 'x' }, 'texto', { base: 'bases/icp.md', rule: '  ICP: dirige un colegio. ' }]];
  const { ctx } = setup(async () => ({ ...proposal, learning: '', rules: answers.shift() }));
  const item = lifecycle.create(ctx, { title: 'x', format: 'carrusel' });
  await ctx.queue.work();
  assert.deepEqual((await readItem(ctx, item.id)).spec?.rules, []);
  lifecycle.edit(ctx, item.id, { annotations: [{ target: 'general', text: 'Más corto.' }], status: 'ajustes' });
  await ctx.queue.work();
  assert.deepEqual((await readItem(ctx, item.id)).spec?.rules, [voz, { base: 'bases/icp.md', rule: 'ICP: dirige un colegio.' }]);
});

test('la base de una regla aplicada se abre como archivo del perfil: bases, fichas y reglas de la red', () => {
  assert.deepEqual(ruleFile('bases/perfiles/jose-rico/voz-y-tono.md'), { kind: 'bases', name: 'voz-y-tono.md', profile: 'jose-rico' });
  assert.deepEqual(ruleFile('bases/perfiles/squai/servicios/one.md'), { kind: 'servicios', name: 'one.md', profile: 'squai' });
  assert.deepEqual(ruleFile('redes/linkedin.md'), { kind: 'redes', name: 'linkedin.md' });
  // Las reglas guardadas antes de los perfiles nombran las bases de la raíz: son de squai.
  assert.deepEqual(ruleFile('bases/icp.md'), { kind: 'bases', name: 'icp.md' });
  assert.deepEqual(ruleFile('bases/servicios/grow.md'), { kind: 'servicios', name: 'grow.md' });
  assert.equal(ruleFile('bases/perfiles/jose-rico/templates/a.html'), null);
  assert.equal(ruleFile('.claude/skills/x/SKILL.md'), null);
});
