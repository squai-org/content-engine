/**
 * El informe del copy de cada destino (#294), por la API que usan la web y la confirmación: qué midió el servidor, qué
 * declaró quien escribió y qué opinó otra mirada, sin dar por comprobado lo que nadie comprobó.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { CopyReport, CopyText, Figure, ItemView, Output, ReviewCheck } from '../src/server/domain.ts';
import { captureInsumos } from '../src/server/insumos.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as profiles from '../src/server/profiles.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { login, proposal, setup, seeing } from './support.ts';

const CRITIC = '.claude/agents/critico.md';
const SHEET = '# Ficha\n\n- El 40 % de los equipos espera.\n- Son 12 semanas (vigente hasta 2026-07-20).\n\n# Lo que nunca se afirma\n\n- Ahorra el 90 %.\n';
type Judged = { hallazgos: { regla: string; documento: string; cita: string; motivo: string }[] };
const calm: Judged = { hallazgos: [] };

type Options = { copy?: string; comment?: string; figures?: Figure[]; guest?: string; judge?: () => unknown };

/** Una pieza de Squai en su Instagram, y en el de Ana si `guest` trae su copy. El proveedor y las redes son simulados. */
async function scene({ copy = 'Esperar cuesta.', comment = '', figures, guest, judge = () => calm }: Options = {}) {
  const critics: ExecutorInput[] = [];
  const writers: ExecutorInput[] = [];
  const state = { copy, figures };
  const env = setup(async (input) => {
    if (input.agent === 'critico') {
      // La que mira la imagen terminada no es la que lee el texto.
      if (input.media) return { observaciones: [] };
      critics.push(input);
      return judge();
    }
    writers.push(input);
    const [channel, text] = input.profile === 'ana' ? ['ana/instagram', guest] : ['squai/instagram', state.copy];
    return {
      ...structuredClone(proposal),
      slides: proposal.slides.slice(0, 1),
      ...(state.figures && { figures: state.figures }),
      copies: [{ channel, copy: text, first_comment: comment }],
      learning: '',
      learning_scope: 'global',
    };
  });
  const { ctx } = env;
  env.clock.set('2026-07-10T15:00:00Z');
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === 294));
  /** La revisión viene apagada; aquí se enciende. */
  const turn = (on: boolean) => writeFileSync(join(ctx.workspace.root, CRITIC), INITIAL_FILES[CRITIC].replace('enabled: false', `enabled: ${on}`));
  turn(true);
  ctx.workspace.files('squai').write('bases', 'ficha.md', SHEET, 'archivos');
  ctx.workspace.files('ana').write('bases', 'ficha.md', '# Ficha\n\nAna acompaña a 7 equipos.\n', 'archivos');
  env.instagram.connected = true;
  ctx.store.saveChannel('ana', 'instagram', { accountId: 'ana', username: 'ana.funda', avatar: '', token: 'tok', expiresAt: null });
  const app = createApp(ctx);
  const cookie = await login(app);
  const api = async (method: string, path: string, body?: unknown, status = 200): Promise<any> => {
    const response = await app.request(`/api/${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  };
  const create = async (format: 'post' | 'story' = 'post') => {
    const channels = [{ profile_id: 'squai', network: 'instagram' as const }, ...(guest === undefined ? [] : [{ profile_id: 'ana', network: 'instagram' as const }])];
    const { id } = lifecycle.create(ctx, { title: 'Esperas', format }, channels);
    await ctx.queue.work();
    const item = ctx.store.getItem(id)!;
    assert.equal(item.status, 'revision', item.error ?? '');
    return id;
  };
  const output = (id: string): Promise<Output> => api('GET', `items/${id}/output`);
  const report = async (id: string, profile = 'squai') => (await output(id)).destinations.find((entry) => entry.profile_id === profile)!.review as CopyReport;
  const write = (id: string, text: Partial<CopyText>) => api('PATCH', `items/${id}/publications/squai/instagram`, seeing(ctx, id, 'squai/instagram', text));
  return { ...env, state, critics, writers, api, create, output, report, write, turn };
}

const of = ({ checks }: CopyReport, aspect: ReviewCheck['aspect']) => checks.filter((check) => check.aspect === aspect);
const statuses = (report: CopyReport, aspect: ReviewCheck['aspect']) => of(report, aspect).map(({ status }) => status);

test('el informe separa la cifra con respaldo de la que no lo tiene, y una coincidencia no se da por verdad', async () => {
  const { create, report } = await scene({
    copy: 'El 40 % de los equipos espera. Ahorra el 90 %.',
    figures: [{ text: '40 %', source: 'ficha.md' }, { text: '90 %', source: 'ficha.md' }],
  });
  const shown = await report(await create());
  assert.deepEqual(statuses(shown, 'limite'), ['superada']);
  const [backed, missing, ...rest] = of(shown, 'cifras');
  assert.equal(rest.length, 0);
  assert.deepEqual([backed.status, backed.origin], ['superada', 'servidor']);
  assert.match(backed.evidence, /40 %.*ficha\.md/);
  assert.match(backed.rule, /no prueba/i);
  assert.deepEqual([missing.status, missing.origin], ['aviso', 'servidor']);
  assert.match(missing.evidence, /90 %/);
  assert.ok(missing.action);
});

test('una lista vacía de cifras no se lee como cifras verificadas, y una escrita a mano queda sin comprobar', async () => {
  const { create, report, write } = await scene({ figures: [] });
  const id = await create();
  const [empty] = of(await report(id), 'cifras');
  assert.deepEqual([empty.status, empty.origin], ['sin-comprobar', 'productor']);
  assert.match(empty.evidence, /con palabras no se detecta/);
  await write(id, { copy: 'Esperar cuesta 35 horas.' });
  const [loose] = of(await report(id), 'cifras');
  assert.deepEqual([loose.status, loose.origin], ['sin-comprobar', 'servidor']);
  assert.match(loose.evidence, /35/);
  assert.match(loose.rule, /Nadie declaró/);
});

test('una cifra que el productor omitió declarar queda sin comprobar aunque otra tenga respaldo', async () => {
  const { create, report, write } = await scene({ copy: 'El 40 % espera. Cuesta 300 dólares.', figures: [{ text: '40 %', source: 'ficha.md' }] });
  const id = await create();
  assert.deepEqual(statuses(await report(id), 'cifras'), ['superada', 'sin-comprobar']);
  // La declaración sigue valiendo para la cifra que un cambio a mano deja igual.
  await write(id, { copy: 'El 40 % espera mucho.' });
  assert.deepEqual(statuses(await report(id), 'cifras'), ['superada']);
});

test('una fuente vencida deja de respaldar la cifra, y la confirmación que se miraba ya no vale', async () => {
  const { create, report, output, api, clock } = await scene({ copy: 'Son 12 semanas.', figures: [{ text: '12 semanas', source: 'ficha.md' }] });
  const id = await create();
  assert.deepEqual(statuses(await report(id), 'cifras'), ['superada']);
  const { seen } = await output(id);
  clock.advance(60 * 86400000);
  const [expired] = of(await report(id), 'cifras');
  assert.equal(expired.status, 'aviso');
  assert.match(expired.evidence, /vigente/);
  await api('POST', `items/${id}/schedule`, { at: 'ahora', seen }, 409);
  // El aviso no impide confirmar a quien lo ve.
  const now = await output(id);
  assert.equal(now.blocked, null);
  await api('POST', `items/${id}/schedule`, { at: 'ahora', seen: now.seen });
});

test('un copy que no cabe se conserva para corregirlo y no se confirma por ninguna entrada', async () => {
  const { create, report, output, api, write, ctx, instagram, clock } = await scene({ guest: 'Texto de Ana.' });
  const id = await create();
  const long = 'a'.repeat(2201);
  await write(id, { copy: long });
  const [limit] = of(await report(id), 'limite');
  assert.deepEqual([limit.status, limit.origin], ['bloqueo', 'servidor']);
  assert.match(limit.evidence, /2201/);
  assert.equal(ctx.store.listPublications(id)[0].copy, long);
  const blocked = await output(id);
  assert.match(blocked.blocked ?? '', /Squai en Instagram.*supera/);
  assert.deepEqual(statuses(await report(id, 'ana'), 'limite'), ['superada'], 'el otro destino sigue visible');
  const at = new Date(ctx.now().getTime() + 3600_000).toISOString();
  await api('POST', `items/${id}/schedule`, { at, seen: blocked.seen }, 409);
  await api('PATCH', `items/${id}`, { status: 'aprobada', scheduled_at: at }, 409);

  // Con la pieza ya aprobada, corregir un destino hasta que no quepa tampoco se cuela.
  await write(id, { copy: 'Cabe.' });
  await api('POST', `items/${id}/schedule`, { at, seen: (await output(id)).seen });
  await write(id, { copy: long });
  await api('POST', `items/${id}/schedule`, { at, seen: (await output(id)).seen }, 409);
  assert.throws(() => lifecycle.approveOutput(ctx, id, at), /supera/);

  // Ni al reintentar una publicación que falló.
  await write(id, { copy: 'Cabe otra vez.' });
  await api('POST', `items/${id}/schedule`, { at, seen: (await output(id)).seen });
  instagram.failures.squai = 'caída';
  clock.advance(2 * 3600_000);
  await lifecycle.publishDue(ctx);
  await write(id, { copy: long });
  await api('POST', `items/${id}/publications/squai/instagram/retry`, undefined, 409);
});

test('el tono dudoso se muestra con su regla y no bloquea, no reescribe ni pide otro turno al volver a mirar', async () => {
  const { create, report, output, api, write, critics, writers, ctx } = await scene({
    judge: () => ({ hallazgos: [{ regla: 'No promete', documento: 'ficha.md', cita: 'Esperar cuesta.', motivo: 'Suena a venta' }] }),
  });
  const id = await create();
  const turns = writers.length;
  const [tone] = of(await report(id), 'tono');
  assert.deepEqual([tone.status, tone.origin], ['aviso', 'juicio']);
  assert.match(tone.rule, /No promete.*ficha\.md/);
  assert.match(tone.evidence, /«Esperar cuesta\.».*Suena a venta/);
  assert.equal(ctx.store.listPublications(id)[0].copy, 'Esperar cuesta.');
  const { documents } = await report(id);
  assert.deepEqual(documents.map(({ name }) => name).filter((name) => ['ficha.md', 'redes/instagram.md', 'skills/revision-de-copy'].includes(name)).length, 3);
  assert.ok(documents.every(({ version }) => /^[0-9a-f]{12}$/.test(version)));
  const shown = await output(id);
  assert.equal(shown.blocked, null);
  await api('POST', `items/${id}/schedule`, { at: new Date(ctx.now().getTime() + 3600_000).toISOString(), seen: shown.seen });
  assert.deepEqual([critics.length, writers.length], [1, turns], 'mirar y confirmar no abren otro ciclo');
  // Al cambiar el texto el juicio se retira; al volver al mismo, vale otra vez.
  await write(id, { copy: 'Otro texto.' });
  assert.deepEqual(statuses(await report(id), 'tono'), ['sin-comprobar']);
  await write(id, { copy: 'Esperar cuesta.' });
  assert.deepEqual(statuses(await report(id), 'tono'), ['aviso']);
  assert.equal(critics.length, 1);
});

test('un cambio dentro de la misma versión retira el informe', async () => {
  const { create, report, write, ctx } = await scene();
  const id = await create();
  await write(id, { copy: 'Lo escribe la persona.' });
  const number = ctx.store.listPublications(id)[0].copy_version;
  const before = await report(id);
  await write(id, { copy: 'Lo escribe la persona 9 veces.' });
  assert.equal(ctx.store.listPublications(id)[0].copy_version, number);
  const after = await report(id);
  assert.notEqual(after.fingerprint, before.fingerprint);
  assert.match(of(after, 'cifras')[0].evidence, /9/);
});

test('si el evaluador no responde, el tono queda sin comprobar y la pieza sigue', async () => {
  for (const judge of [() => { throw new Error('sin respuesta'); }, () => ({})]) {
    const broken = await scene({ judge });
    const [failed] = of(await broken.report(await broken.create()), 'tono');
    assert.equal(failed.status, 'sin-comprobar');
    assert.match(failed.evidence, /no respondió/);
  }
  const fine = await scene();
  assert.deepEqual(statuses(await fine.report(await fine.create()), 'tono'), ['superada']);
});

test('apagada no entrega nada de la revisión ni llama a nadie, el límite sigue impidiendo confirmar y lo guardado vuelve al encenderla', async () => {
  const { create, report, output, api, write, turn, critics, ctx } = await scene({ copy: 'Ahorra 35 horas y el 90 %.', figures: [{ text: '90 %', source: 'ficha.md' }] });
  const id = await create();
  const before = await report(id);
  assert.deepEqual([statuses(before, 'cifras'), statuses(before, 'tono')], [['aviso', 'sin-comprobar'], ['superada']]);
  const detail = (): Promise<ItemView> => api('GET', `items/${id}`);
  const noted = async () => (await detail()).events!.some(({ kind }) => kind === 'cifras');
  assert.equal(await noted(), true);

  turn(false);
  assert.equal((await detail()).copy_reports, undefined);
  assert.equal(await noted(), false);
  const plain = await output(id);
  assert.equal(plain.destinations[0].review, undefined);
  // Lo que no se ve tampoco cambia lo que se confirma.
  ctx.workspace.files('squai').write('bases', 'ficha.md', `${SHEET}\n- El 90 % vuelve.\n`, 'archivos');
  assert.equal((await output(id)).seen, plain.seen);
  ctx.workspace.files('squai').write('bases', 'ficha.md', SHEET, 'archivos');
  await write(id, { copy: 'a'.repeat(2201) });
  assert.match((await output(id)).blocked ?? '', /supera el límite/);
  await write(id, { copy: 'Ahorra 35 horas y el 90 %.' });
  const now = await output(id);
  assert.equal(now.blocked, null);
  await api('POST', `items/${id}/schedule`, { at: new Date(ctx.now().getTime() + 3600_000).toISOString(), seen: now.seen });

  turn(true);
  assert.deepEqual((await report(id)).checks, before.checks);
  assert.equal(await noted(), true);
  assert.equal(critics.length, 1);
});

test('cada cuenta se revisa con los documentos de su perfil, y su informe no depende del otro texto', async () => {
  const { create, report, write, critics, ctx } = await scene({ guest: 'Ana acompaña a 7 equipos. El 40 % espera.', figures: [{ text: '7 equipos', source: 'ficha.md' }, { text: '40 %', source: 'servicios/otra.md' }] });
  const id = await create();
  assert.equal(critics.length, 2);
  const guest = critics.find(({ prompt }) => prompt.includes('Ana acompaña a 7 equipos'))!;
  assert.match(guest.prompt, /<documento nombre="ficha\.md">\n# Ficha\n\nAna acompaña/);
  assert.doesNotMatch(guest.prompt, /equipos espera/);
  assert.deepEqual(statuses(await report(id, 'ana'), 'cifras'), ['superada', 'aviso'], 'la ficha de Squai no respalda a Ana');
  await write(id, { copy: 'La marca cambió su texto.' });
  assert.deepEqual(statuses(await report(id, 'ana'), 'tono'), ['superada']);
  assert.equal(ctx.store.listPublications(id).find(({ profile_id }) => profile_id === 'ana')?.copy, 'Ana acompaña a 7 equipos. El 40 % espera.');
});

test('el informe se compara con los documentos de ahora, aunque la pieza conserve los insumos con que se aprobó', async () => {
  const { create, report, critics, ctx } = await scene({
    copy: 'El 40 % espera. Son 300 equipos.',
    figures: [{ text: '40 %', source: 'ficha.md' }, { text: '300 equipos', source: 'ficha.md' }],
  });
  const id = await create();
  ctx.store.updateItem(id, { insumos: captureInsumos(ctx, ctx.store.getItem(id)!).hash });
  const before = await report(id);
  assert.deepEqual([statuses(before, 'cifras'), statuses(before, 'tono')], [['superada', 'aviso'], ['superada']]);
  ctx.workspace.files('squai').write('bases', 'ficha.md', '# Ficha\n\nSon 300 equipos.\n', 'archivos');
  const after = await report(id);
  assert.notEqual(after.fingerprint, before.fingerprint);
  assert.deepEqual([statuses(after, 'cifras'), statuses(after, 'tono')], [['aviso', 'superada'], ['sin-comprobar']]);
  assert.equal(critics.length, 1, 'cambiar un documento no llama a nadie');
});

test('una pieza aprobada sin criterios de tono usa los que el perfil recibe después', async () => {
  const { create, report, ctx } = await scene();
  const manifest = join(ctx.workspace.root, 'contexto/manifiesto.md');
  const complete = readFileSync(manifest, 'utf8');
  writeFileSync(manifest, complete.replace('- copy: revision-de-copy', ''));
  const id = await create();
  ctx.store.updateItem(id, { insumos: captureInsumos(ctx, ctx.store.getItem(id)!).hash });
  assert.match(of(await report(id), 'tono')[0].evidence, /no tiene criterios/);
  writeFileSync(manifest, complete);
  const [tone] = of(await report(id), 'tono');
  assert.equal(tone.status, 'sin-comprobar');
  assert.match(tone.evidence, /Nadie ha revisado/);
});

test('un hallazgo que no se puede leer deja el tono sin comprobar, y los que sí se leen se muestran', async () => {
  const good = { regla: 'No promete', documento: 'ficha.md', cita: 'Esperar cuesta.', motivo: 'Suena a venta' };
  for (const [hallazgos, expected] of [[['Suena a venta'], ['sin-comprobar']], [[null, []], ['sin-comprobar']], [[good, 'otro'], ['aviso', 'sin-comprobar']]] as const) {
    const { create, report } = await scene({ judge: () => ({ hallazgos }) });
    const shown = await report(await create());
    assert.deepEqual(statuses(shown, 'tono'), expected);
    assert.match(of(shown, 'tono').at(-1)!.evidence, /no se pud/);
  }
});

test('un juicio que llega tarde no se aplica a otro texto ni a otra cuenta', async () => {
  const env = await scene({
    judge: () => {
      env.ctx.store.saveChannel('squai', 'instagram', { accountId: 'otra', username: 'otra', avatar: '', token: 'tok', expiresAt: null });
      return calm;
    },
  });
  const [tone] = of(await env.report(await env.create()), 'tono');
  assert.deepEqual([tone.status, env.critics.length], ['sin-comprobar', 1]);
});

test('una story sale sin copy: su informe dice que no aplica y no llama a nadie', async () => {
  const { report, critics, ctx } = await scene();
  const { id } = lifecycle.create(ctx, { title: 'Story', format: 'story' });
  assert.deepEqual([...new Set((await report(id)).checks.map(({ status }) => status))], ['no-aplica']);
  assert.equal(critics.length, 0);
});

test('un perfil creado después de la actualización trae sus criterios, y cambiarlos no toca los de otro', async () => {
  const { ctx } = await scene();
  profiles.create(ctx, { name: 'Bea', type: 'persona' });
  const criteria = (id: string) => ctx.workspace.profile(id).agentContext('critico', 'copy').skills.map(({ name, markdown }) => [name, markdown]);
  const before = criteria('ana');
  assert.deepEqual(criteria('bea').map(([name]) => name), ['revision-de-copy']);
  ctx.workspace.files('bea').write('skills', 'revision-de-copy', '# Los de Bea', 'archivos');
  assert.deepEqual(criteria('bea'), [['revision-de-copy', '# Los de Bea']]);
  assert.deepEqual(criteria('ana'), before);
});

test('la actualización 294 da a cada perfil sus criterios una vez y respeta lo que ya eligió la persona', async () => {
  const { ctx } = await scene();
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 294);
  const files = ctx.workspace.profile('ana');
  assert.deepEqual(files.agentContext('critico', 'copy').skills.map(({ name }) => name), ['revision-de-copy']);
  files.write('skills', 'revision-de-copy', '# Mis criterios', 'archivos');
  const manifest = readFileSync(join(ctx.workspace.root, 'contexto/manifiesto.md'), 'utf8');
  applyWorkspaceUpdates(ctx, update);
  assert.equal(files.read('skills', 'revision-de-copy'), '# Mis criterios');
  assert.equal(readFileSync(join(ctx.workspace.root, 'contexto/manifiesto.md'), 'utf8'), manifest);
  assert.equal(manifest.match(/revision-de-copy/g)?.length, 1);
});
