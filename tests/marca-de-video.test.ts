import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { Item } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { applyWorkspaceUpdates, revertWorkspaceUpdate } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { copies, login, reelProposal, setup } from './support.ts';

const OFFICIAL = ['hyperframes', 'hyperframes-cli', 'hyperframes-registry'];
const HTML = '<!doctype html><html><body><div data-composition-id="pieza" data-width="1080" data-height="1920"></div></body></html>';
const updates = (...numbers: number[]) => WORKSPACE_UPDATES.filter((update) => numbers.includes(update.number));

/** La app con un productor falso que compone en su carpeta, y un cliente de la API. */
async function brandSetup() {
  const productor: ExecutorInput[] = [];
  // Un copy por la cuenta de Instagram de cada perfil: cada pieza toma el de su canal.
  const everyChannel = (copy: string) => env.ctx.store.listProfiles().flatMap(({ id }) => copies(copy, `${id}/instagram`));
  const env = setup(async (input) => {
    if (!input.writable) return { ...reelProposal, copies: everyChannel('Copy de la propuesta') };
    productor.push(input);
    writeFileSync(join(input.writable, 'index.html'), HTML);
    return { copies: everyChannel('Copy'), revision: 'Revisé.' };
  });
  const app = createApp(env.ctx);
  const cookie = await login(app);
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const response = await app.request(path, { method, headers: { cookie }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: response.status, data: (await response.json()) as Record<string, unknown> };
  };
  const createProfile = async (name: string) => {
    const { status, data } = await call('/api/profiles', 'POST', { name, type: 'empresa' });
    assert.equal(status, 201, JSON.stringify(data));
    return data.id as string;
  };
  const design = async (profile: string) => (await call(`/api/files/bases/DESIGN.md?profile=${profile}`)).data.content as string;
  return { ...env, productor, call, createProfile, design };
}

test('la actualización instala las skills oficiales de HyperFrames con procedencia y licencia, en solo lectura, y se revierte', async () => {
  const { ctx, call } = await brandSetup();
  applyWorkspaceUpdates(ctx, updates(144, 147));
  const skills = join(ctx.workspace.root, '.claude', 'skills');

  for (const name of OFFICIAL) {
    assert.ok(existsSync(join(skills, name, 'SKILL.md')), name);
    assert.match(readFileSync(join(skills, name, 'LICENSE'), 'utf8'), /Apache License/);
    const { status, data } = await call(`/api/files/skills/${name}`);
    assert.equal(status, 200);
    assert.deepEqual(data.official, {
      origin: 'https://github.com/heygen-com/hyperframes',
      version: '0.9.38',
      revision: '1ec03c4e190fb7262c8ad65884dfd576a81f1ebd',
      license: 'Apache-2.0',
    });
    // Biblioteca las muestra pero no las cambia ni las borra.
    const before = data.content;
    assert.equal((await call(`/api/files/skills/${name}?profile=general`, 'PUT', { content: 'otra cosa' })).status, 403);
    assert.equal((await call(`/api/files/skills/${name}?profile=general`, 'DELETE')).status, 403);
    assert.equal((await call(`/api/files/skills/${name}`)).data.content, before);
  }
  // La referencia de subtítulos viene dentro de la skill oficial; la antigua skill de subtítulos no se instala.
  assert.ok(existsSync(join(skills, 'hyperframes', 'references', 'captions.md')));
  assert.deepEqual(readdirSync(skills).filter((name) => /caption|subtitul/i.test(name)), []);
  // Las propias siguen editables.
  assert.equal((await call('/api/files/skills/marca-video')).data.official, undefined);
  assert.equal((await call('/api/files/skills/marca-video?profile=general', 'PUT', { content: '# Marca\n\nPropia.\n' })).status, 200);

  revertWorkspaceUpdate(ctx, 147);
  for (const name of OFFICIAL) assert.ok(!existsSync(join(skills, name, 'SKILL.md')), name);
  assert.ok(!existsSync(join(skills, 'marca-video', 'SKILL.md')));
});

test('la migración lleva el sistema de video de cada perfil a su DESIGN.md, conserva lo personalizado y se revierte', async () => {
  const { ctx, call, createProfile, design } = await brandSetup();
  const ana = await createProfile('Ana');
  const video = `/api/files/bases/sistema-de-video.md?profile=${ana}`;
  const custom = `${(await call(video)).data.content as string}\n## Nota de Ana\n\nEl logo de Ana siempre abajo a la izquierda.\n`;
  assert.equal((await call(video, 'PUT', { content: custom })).status, 200);
  const staticDesign = (await call('/api/files/bases/sistema-de-diseno.md?profile=squai')).data.content;
  const manifest = () => readFileSync(join(ctx.workspace.root, 'contexto', 'manifiesto.md'), 'utf8');
  applyWorkspaceUpdates(ctx, updates(144, 145, 146));
  const manifestBefore = manifest();

  applyWorkspaceUpdates(ctx, updates(147));

  // Ana conserva su personalización y no recibe reglas de Squai.
  const anaDesign = await design(ana);
  assert.match(anaDesign, /El logo de Ana siempre abajo a la izquierda/);
  assert.doesNotMatch(anaDesign, /#8A8EF9|Familjen Grotesk|Open Peeps/i);
  // Squai conserva color por servicio, geometría, tipografías, curvas, zonas seguras y Open Peeps; sin la manuscrita.
  const squai = await design('squai');
  for (const rule of ['#8A8EF9', '#44D4C8', '#F9C24D', 'Familjen Grotesk', 'Atkinson Hyperlegible Next', 'power3.out', '999px', 'Open Peeps']) {
    assert.ok(squai.includes(rule), rule);
  }
  const frontmatter = /^---\n([\s\S]*?)\n---/.exec(squai.replace(/\r\n/g, '\n'))?.[1] ?? '';
  assert.match(frontmatter, /typography:/);
  assert.doesNotMatch(frontmatter, /Gloria Hallelujah/);
  // El sistema de diseño de las piezas estáticas sigue aparte e igual.
  assert.equal((await call('/api/files/bases/sistema-de-diseno.md?profile=squai')).data.content, staticDesign);
  // El productor del motion y del reel grabado recibe DESIGN.md y marca-video antes de las oficiales.
  const productorSection = manifest().split(/^## /m).find((section) => section.startsWith('productor')) ?? '';
  for (const key of ['motion', 'reel-grabado']) {
    const lines = productorSection.split(/\r?\n/).filter((line) => line.startsWith(`- ${key}:`)).join('\n');
    assert.ok(lines.includes('DESIGN.md') && !lines.includes('sistema-de-video.md'), lines);
    const names = lines.split(new RegExp(`\\n|- ${key}:|,`)).map((name) => name.trim()).filter(Boolean);
    const order = ['marca-video', ...OFFICIAL].map((name) => names.indexOf(name));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.ok(order[0] >= 0, key);
  }

  revertWorkspaceUpdate(ctx, 147);
  assert.equal(manifest(), manifestBefore);
  assert.doesNotMatch(await design(ana), /El logo de Ana/);
  assert.equal((await call(video)).data.content, custom);
});

test('un perfil nuevo nace con un DESIGN.md genérico, sin reglas de Squai', async () => {
  const { ctx, createProfile, design } = await brandSetup();
  applyWorkspaceUpdates(ctx, updates(144, 147));
  const nuevo = await createProfile('Nueva Marca');
  const text = await design(nuevo);
  assert.match(text, /^---/);
  assert.doesNotMatch(text, /#8A8EF9|#44D4C8|Familjen|Open Peeps|Squai/i);
});

test('editar DESIGN.md desde Biblioteca cambia el contexto de la pieza nueva, no el de la ya aprobada ni el de otro perfil', async () => {
  const { ctx, call, productor } = await brandSetup();
  applyWorkspaceUpdates(ctx, updates(144, 147));
  const create = async (profile = 'squai') => {
    const item = lifecycle.create(ctx, { title: 'Una idea', format: 'motion', service: 'One', cta: 'Diagnóstico', profile_id: profile });
    await ctx.queue.work();
    const ready = ctx.store.getItem(item.id) as Item;
    assert.equal(ready.status, 'preproduccion', ready.error ?? '');
    assert.ok(ready.spec);
    return item;
  };
  const designOf = (input: ExecutorInput) => /<base nombre="DESIGN.md">\n([\s\S]*?)\n<\/base>/.exec(input.prompt)?.[1] ?? '';

  const approved = await create();
  lifecycle.approve(ctx, approved.id);
  // La persona edita la marca después de aprobar y antes de que se produzca.
  const path = '/api/files/bases/DESIGN.md?profile=squai';
  const before = (await call(path)).data.content as string;
  assert.equal((await call(path, 'PUT', { content: `${before}\n## Ajuste nuevo\n\nTítulos siempre en mayúsculas.\n` })).status, 200);
  await ctx.queue.work();
  assert.equal((ctx.store.getItem(approved.id) as Item).status, 'revision');
  assert.equal(productor.length, 1);
  assert.doesNotMatch(designOf(productor[0]), /Títulos siempre en mayúsculas/);
  assert.match(designOf(productor[0]), /#8A8EF9/);
  // marca-video llega antes que las skills oficiales.
  const skillAt = (name: string) => productor[0].prompt.indexOf(`<skill nombre="${name}">`);
  assert.ok(skillAt('marca-video') >= 0 && skillAt('marca-video') < skillAt('hyperframes'));
  assert.ok(skillAt('hyperframes') < skillAt('hyperframes-cli') && skillAt('hyperframes-cli') < skillAt('hyperframes-registry'));

  const fresh = await create();
  lifecycle.approve(ctx, fresh.id);
  await ctx.queue.work();
  assert.equal(productor.length, 2);
  assert.match(designOf(productor[1]), /Títulos siempre en mayúsculas/);

  const { data } = await call('/api/profiles', 'POST', { name: 'Ana', type: 'empresa' });
  const other = await create(data.id as string);
  lifecycle.approve(ctx, other.id);
  await ctx.queue.work();
  const anaInput = productor.at(-1) as ExecutorInput;
  assert.ok(designOf(anaInput).length > 0);
  assert.doesNotMatch(designOf(anaInput), /Títulos siempre en mayúsculas|#8A8EF9/);
});
