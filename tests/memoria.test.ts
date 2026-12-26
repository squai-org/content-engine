// La memoria de cada perfil (#250, ADR-0010): lo que pasó con sus piezas entra como hechos, el agente `memoria` lo ordena
// en notas sobre una copia, y el servidor decide qué se guarda.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Item } from '../src/server/domain.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import * as learnings from '../src/server/learnings.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as memory from '../src/server/memory.ts';
import { activate, copies, proposal, setup } from './support.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Una nota como la escribe el agente. */
export const note = (description: string, { origen, text = description, tipo = 'nota', extra = '' }: { origen: string; text?: string; tipo?: string; extra?: string }) =>
  `---\nname: ${description.split(' ').slice(0, 3).join(' ')}\ndescription: ${description}\ntipo: ${tipo}\norigen: ${origen}\n${extra}---\n\n${text}\n`;

type Answer = { files?: Record<string, string>; retiradas?: string[]; resumen?: string; error?: string };

/** Un servidor con dos perfiles iguales. `tidy` corre el orden de la memoria con lo que dejaría escrito el agente. */
function scene() {
  /** Lo que recibió quien ordena la memoria. */
  const asked: ExecutorInput[] = [];
  /** Lo que recibió cualquier otro agente. */
  const others: ExecutorInput[] = [];
  const answers: Answer[] = [];
  const env = setup(async (input) => {
    if (input.agent !== 'memoria') {
      others.push(input);
      const channel = /Canales activos: ([\w-]+\/\w+)/.exec(input.prompt)?.[1];
      return { ...structuredClone(proposal), copies: copies(proposal.copies[0].copy, channel) };
    }
    asked.push(input);
    const { files = {}, retiradas = [], resumen = 'Notas al día.', error } = answers.shift() ?? assert.fail(`Vuelta de más: ${input.prompt.slice(-600)}`);
    if (error) throw new Error(error);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(input.writable as string, name), text);
    return { resumen, retiradas };
  });
  const { ctx, clock } = env;
  activate(ctx);
  ctx.store.updateHook('aprobar-preproduccion', { enabled: false });
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.workspace.createProfile('ana', 'squai');
  ctx.store.saveChannel('ana', 'instagram', { accountId: 'ana', username: 'ana', avatar: '', token: 'tok', expiresAt: null });
  clock.set('2026-12-01T15:00:00Z');

  /** Una pieza en revisión, con su primera versión. */
  const piece = async (title: string, profile_id = 'squai', guests: string[] = []): Promise<Item> => {
    const { id } = lifecycle.create(ctx, { title, format: 'carrusel', profile_id }, [profile_id, ...guests].map((id) => ({ profile_id: id, network: 'instagram' as const })));
    await ctx.queue.work();
    lifecycle.approve(ctx, id);
    await ctx.queue.work();
    const item = ctx.store.getItem(id) as Item;
    assert.equal(item.status, 'revision', item.error ?? '');
    return item;
  };
  const correct = async (id: string, text: string) => {
    lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 'general', text }] });
    await ctx.queue.work();
    assert.equal(ctx.store.getItem(id)?.status, 'revision', ctx.store.getItem(id)?.error ?? '');
  };
  /** Deja pasar el rato en que el perfil sigue en movimiento y corre el orden. */
  const tidy = async (...next: Answer[]) => {
    answers.push(...next);
    clock.advance(2 * HOUR);
    memory.tick(ctx);
    await ctx.queue.work('memoria');
    const job = ctx.store.listJobs(50).find(({ action }) => action === 'memoria');
    assert.equal(answers.length, 0, `El orden no corrió las veces esperadas: ${job?.error}`);
    return job;
  };
  const folder = (profile = 'squai') => join(ctx.workspace.root, 'bases/perfiles', profile, 'memoria');
  const index = (profile = 'squai') => (existsSync(join(folder(profile), 'MEMORY.md')) ? readFileSync(join(folder(profile), 'MEMORY.md'), 'utf8') : '');
  const notes = (profile = 'squai') => (existsSync(folder(profile)) ? readdirSync(folder(profile)).filter((name) => name !== 'MEMORY.md').sort() : []);
  return { ...env, asked, others, answers, piece, correct, tidy, folder, index, notes };
}

test('una corrección se anota con su pieza de origen y queda en el índice del perfil', async () => {
  const { piece, correct, tidy, asked, index, notes } = scene();
  const { id } = await piece('Cómo elegir un asistente');
  await correct(id, 'Cierra con una pregunta concreta');

  await tidy({ files: { 'cierres.md': note('Los cierres llevan una pregunta concreta', { origen: id }) } });

  const [{ prompt, noTools, withoutMemory, profile }] = asked;
  assert.match(prompt, new RegExp(id));
  assert.match(prompt, /Cierra con una pregunta concreta/);
  assert.match(prompt, /Cómo elegir un asistente/);
  assert.deepEqual({ noTools, withoutMemory, profile }, { noTools: true, withoutMemory: true, profile: 'squai' });
  assert.deepEqual(notes(), ['cierres.md']);
  assert.match(index(), /\[Los cierres llevan\]\(cierres\.md\): Los cierres llevan una pregunta concreta/);
});

test('se anota lo aprobado, lo que la persona reescribió y lo descartado', async () => {
  const { ctx, piece, correct, tidy, asked } = scene();
  const kept = await piece('Pieza que gusta');
  lifecycle.editPublication(ctx, kept.id, 'squai', 'instagram', { copy: 'El texto que dejó la persona' });
  lifecycle.edit(ctx, kept.id, { status: 'aprobada', scheduled_at: '2026-12-20T12:00:00Z' });
  const gone = await piece('Pieza que no gusta');
  await correct(gone.id, 'Sin tecnicismos');
  lifecycle.edit(ctx, gone.id, { annotations: [{ target: 1, text: 'Sigue sonando a manual' }] });
  await lifecycle.remove(ctx, gone.id);

  await tidy({ files: { 'tono.md': note('Sin tecnicismos ni tono de manual', { origen: `${gone.id}, ${kept.id}` }) } });

  const { prompt } = asked[0];
  assert.match(prompt, /"hecho":"aprobada".*Pieza que gusta.*El texto que dejó la persona/);
  assert.match(prompt, /"hecho":"descartada".*Sigue sonando a manual.*Pieza que no gusta/);
});

test('una idea o una pieza ya publicada que se borra no es un descarte', async () => {
  const { ctx, piece, tidy } = scene();
  const idea = lifecycle.create(ctx, { title: 'Solo una idea', format: 'carrusel' });
  await lifecycle.remove(ctx, idea.id);
  const old = await piece('Ya salió');
  ctx.store.setStatus(old.id, 'publicada', null);
  await lifecycle.remove(ctx, old.id);
  await tidy();
  assert.deepEqual(ctx.store.memory.waiting(), []);
});

test('lo que se pide para la cuenta de otro perfil se anota en la memoria de ese perfil', async () => {
  const { ctx, piece, tidy, asked, notes } = scene();
  const item = await piece('Una pieza en dos cuentas', 'squai', ['ana']);
  lifecycle.edit(ctx, item.id, { status: 'ajustes', annotations: [{ target: 'ana/instagram', text: 'Ana habla en primera persona' }, { target: 'general', text: 'Más aire arriba' }] });
  await ctx.queue.work();

  await tidy(
    { files: { 'voz.md': note('Ana habla en primera persona', { origen: item.id }) } },
    { files: { 'aire.md': note('Deja más aire arriba', { origen: item.id }) } },
  );
  const byProfile = Object.fromEntries(asked.map(({ profile, prompt }) => [profile, prompt]));
  assert.match(byProfile.ana, /Ana habla en primera persona/);
  assert.doesNotMatch(byProfile.ana, /Más aire arriba/);
  assert.match(byProfile.squai, /Más aire arriba/);
  assert.doesNotMatch(byProfile.squai, /Ana habla en primera persona/);
  assert.deepEqual([notes('ana'), notes()], [['voz.md'], ['aire.md']]);
});

test('espera a que el perfil se quede quieto, no se repite en la misma hora y descansa un día si falla', async () => {
  const { ctx, clock, answers, asked, piece, correct } = scene();
  const { id } = await piece('Una pieza');
  await correct(id, 'Más corto');
  const round = async () => {
    memory.tick(ctx);
    memory.tick(ctx);
    while (await ctx.queue.work('memoria'));
    return asked.length;
  };
  assert.equal(await round(), 0, 'La persona todavía está corrigiendo');
  clock.advance(11 * MINUTE);
  answers.push({ files: { 'largo.md': note('Prefiere textos cortos', { origen: id }) } });
  assert.equal(await round(), 1);
  await correct(id, 'Todavía más corto');
  clock.advance(11 * MINUTE);
  assert.equal(await round(), 1, 'Ya hubo un orden hace menos de una hora');
  clock.advance(HOUR);
  answers.push({ error: 'Se cortó' });
  assert.equal(await round(), 2);
  assert.equal(ctx.store.memory.waiting().length, 1);
  clock.advance(2 * HOUR);
  const before = asked.length;
  assert.equal(await round(), before);
  clock.advance(24 * HOUR);
  answers.push({});
  assert.equal(await round(), before + 1);
  assert.deepEqual(ctx.store.memory.waiting(), []);
});

test('sin el agente encendido no se ordena nada y los hechos esperan', async () => {
  const { ctx, piece, correct, tidy } = scene();
  const files = ctx.workspace.files(null);
  files.write('agents', 'memoria.md', INITIAL_FILES['.claude/agents/memoria.md'].replace('---\n\n', 'enabled: false\n---\n\n'), 'archivos');
  const { id } = await piece('Una pieza');
  await correct(id, 'Más corto');
  await tidy();
  assert.equal(ctx.store.memory.waiting().length, 1);
});

test('no se guarda una nota sin origen, con un enlace, con un resultado dado por hecho o de una pieza ajena', async () => {
  const { piece, correct, tidy, asked, notes } = scene();
  const ajena = await piece('De Ana', 'ana');
  const { id } = await piece('Una pieza');
  await correct(id, 'Más corto');
  const good = { 'corto.md': note('Prefiere textos cortos', { origen: id }) };
  const bad = {
    'sin-origen.md': note('Algo sin origen', { origen: '' }),
    'enlace.md': note('Sigue la guía', { origen: id, text: 'Sigue la guía de https://ejemplo.test/guia' }),
    'cifra.md': note('Los carruseles logran 40% más guardados', { origen: id }),
    'ajena.md': note('Lo que pasó con Ana', { origen: ajena.id }),
    'hipotesis.md': note('Los carruseles rinden más', { origen: id, tipo: 'hipotesis' }),
    'Con Espacios.md': note('Nombre que no sirve', { origen: id }),
  };
  await tidy({ files: { ...good, ...bad } }, {});
  assert.deepEqual(notes(), ['corto.md']);
  for (const name of Object.keys(bad)) assert.match(asked[1].prompt, new RegExp(name.replace('.', '\\.')));
  assert.doesNotMatch(asked[1].prompt, /«corto\.md»/);
});

test('lo que se retira de los aprendizajes no vuelve como nota', async () => {
  const { ctx, piece, correct, tidy, asked, notes } = scene();
  const { id } = await piece('Una pieza');
  await correct(id, 'Más corto');
  const rejected = ctx.store.addLearning({ profile_id: 'squai', text: 'Termina siempre con una pregunta abierta', item_id: id, scope: { kind: 'global', value: '' }, status: 'pendiente' });
  learnings.discard(ctx, rejected.id);

  await tidy({ files: { 'finales.md': note('Termina siempre con una pregunta abierta al lector', { origen: id }) } }, {});
  assert.match(asked[0].prompt, /Termina siempre con una pregunta abierta/);
  assert.match(asked[1].prompt, /finales\.md/);
  assert.deepEqual(notes(), []);
});
