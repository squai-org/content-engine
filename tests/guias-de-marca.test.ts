/** La guía de marca que la persona entrega en el chat: se conserva el original, rige al confirmarla y solo para lo nuevo. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readTools } from '../src/server/catalog.ts';
import { GUIDE, type Item, profileDir } from '../src/server/domain.ts';
import { perfilDePieza } from '../src/server/insumos.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import type { McpResult } from '../src/server/mcp.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { guiasDeMarca } from '../src/server/workspace-updates/210-guias-de-marca.ts';
import { PNG, scene, voice } from './chat-support.ts';
import { pdf } from './support.ts';

const COMPLETE = '# Marca Lago\n\nColor #0055ff. Tipografía Inter. Tono sereno y directo.\n';

async function stage() {
  const base = await scene();
  // El workspace de prueba trae el manifiesto de antes: recibe la guía como cualquier instalación, al actualizarse.
  applyWorkspaceUpdates(base.ctx, [guiasDeMarca]);
  const attach = async (name: string, bytes: Uint8Array | string) => {
    const id = crypto.randomUUID();
    const { status, body } = await base.call('PUT', `/profiles/squai/attachments/${id}?name=${encodeURIComponent(name)}`, undefined, Buffer.from(bytes));
    assert.equal(status, 201, JSON.stringify(body));
    return { id, use: 'referencia' };
  };
  const propose = (files: { id: string; use: string }[], contenido: string): [string, Record<string, unknown>] =>
    ['proponer_guia', { adjuntos: files.map(({ id }) => id), contenido }];
  const guide = async (profile = 'squai') => (await base.call('GET', `/profiles/${profile}/brand`)).body.guide;
  const prompt = async (title: string) => {
    await base.piece(title);
    return base.inputs.filter(({ agent }) => agent === 'productor').at(-1)?.prompt ?? '';
  };
  return { ...base, attach, propose, guide, prompt };
}

test('una guía completa rige al confirmarla, conserva su original y llega al siguiente encargo de ese perfil', async () => {
  const { ctx, call, say, cards, decide, attach, propose, guide, prompt, read } = await stage();
  const file = await attach('Marca Lago.md', COMPLETE);
  const thread = await say('Usa mi guía de marca', propose([file], 'Color #0055ff. Tono sereno y directo.'), [file]);
  const [card] = await cards(thread);
  assert.match(card.summary.title, /Marca Lago\.md.*Squai/);
  assert.match(card.summary.detail, /nuevas piezas/i);
  assert.deepEqual(await guide(), [], 'espera la confirmación');
  assert.doesNotMatch(await prompt('Antes'), /sereno/);

  await decide(card.id, 'confirm');
  assert.equal((await cards(thread))[0].status, 'confirmada');
  const [saved] = await guide();
  assert.equal(saved.name, 'Marca Lago.md');
  assert.equal(readFileSync(join(ctx.workspace.root, profileDir('squai'), 'guia', `${file.id}.md`), 'utf8'), COMPLETE, 'los agentes leen el original sin cambios');
  assert.equal(saved.url, `/profiles/squai/attachments/${file.id}`);

  const next = await prompt('Después');
  assert.match(next, /Tono sereno y directo/);
  assert.ok(next.includes(`${profileDir('squai')}/guia/${file.id}.md`), 'dice dónde abrir el original');
  assert.deepEqual(await guide('ana'), []);
  assert.equal(await read(), voice('Tono formal.'), 'no reescribe los documentos del perfil');
  assert.equal((await call('PUT', `/files/bases/${GUIDE}?profile=squai`, { content: 'x' })).status, 403);
});

test('cancelar una guía nueva deja la anterior, y lo que está en marcha conserva la suya', async () => {
  const { ctx, agree, say, cards, decide, attach, propose, guide, prompt, piece } = await stage();
  const first = await attach('Primera.md', COMPLETE);
  await agree('Mi guía', propose([first], 'Tono sereno.'), [first]);
  const waiting = await piece('En marcha');

  const second = await attach('Segunda.pdf', pdf());
  const [card] = await cards(await say('Mejor esta', propose([second], 'Tono eufórico.'), [second]));
  assert.match(card.summary.detail, /Primera\.md/);
  await decide(card.id, 'discard');
  assert.deepEqual((await guide()).map(({ name }: { name: string }) => name), ['Primera.md']);
  assert.match(await prompt('Tras descartar'), /Tono sereno\./);

  const again = await attach('Tercera.pdf', pdf());
  await agree('Ahora sí', propose([again], 'Tono eufórico.'), [again]);
  assert.deepEqual((await guide()).map(({ name }: { name: string }) => name), ['Tercera.pdf']);
  lifecycle.approve(ctx, waiting.id);
  await ctx.queue.work();
  const kept = ctx.workspace.profile('squai').versions('bases', GUIDE);
  assert.equal(kept.length, 2, 'la anterior queda en el historial');
  const rules = perfilDePieza(ctx, ctx.store.getItem(waiting.id) as Item).read('bases', GUIDE);
  assert.match(rules ?? '', /Tono sereno\./, 'la pieza en marcha queda con la guía anterior');
});

test('una propuesta de guía caduca si otra se confirmó antes', async () => {
  const { agree, say, cards, decide, attach, propose, guide } = await stage();
  const [first, second] = [await attach('Una.md', COMPLETE), await attach('Otra.md', COMPLETE)];
  const late = await say('Mi guía', propose([first], 'Tono sereno.'), [first]);
  await agree('Mejor esta', propose([second], 'Tono directo.'), [second]);
  await decide((await cards(late))[0].id, 'confirm');
  assert.equal((await cards(late))[0].status, 'vencida');
  assert.deepEqual((await guide()).map(({ name }: { name: string }) => name), ['Otra.md']);
});

test('si a la guía le falta el tono, la respuesta queda en su documento y la guía sigue igual', async () => {
  const { ctx, agree, attach, propose, guide, prompt, read } = await stage();
  const image = await attach('Marca.png', PNG);
  await agree('Mi guía', propose([image], 'Color #0055ff.'), [image]);
  const opened = await readTools({ ctx, profile: 'squai', opened: new Map() }).find(({ name }) => name === 'abrir')?.run({ id: 'marca:bases/guia-de-marca.md' });
  assert.ok((opened as McpResult).content.some((part) => part.type === 'image' && part.data === PNG.toString('base64')), 'quien no lee archivos ve el original');
  const before = await guide();
  await agree('Cercano', ['proponer_cambio', {
    alcance: 'todas las piezas', conflicto: '',
    cambios: [{ archivo: 'bases/voz-y-tono.md', seccion: '', anterior: 'Tono formal.', instruccion: 'Tono cercano.', restaurar: 0 }],
  }]);
  assert.equal(await read(), voice('Tono cercano.'));
  assert.deepEqual(await guide(), before);
  const next = await prompt('Después');
  assert.match(next, /Color #0055ff/);
  assert.match(next, /Tono cercano/);
});

test('un archivo que no se puede leer se dice y no llega a ser la guía', async () => {
  const { say, cards, results, inputs, attach, propose, guide } = await stage();
  const cases: [string, Uint8Array | string, RegExp][] = [
    ['Protegida.pdf', pdf('/Encrypt 5 0 R'), /contraseña/],
    ['Cortada.pdf', pdf().subarray(0, 60), /dañado o incompleto/],
    ['Cortada.png', PNG.subarray(0, 40), /dañado o incompleto/],
    ['Manual.docx', 'PK\x03\x04resto', /PDF/],
  ];
  for (const [name, bytes, reason] of cases) {
    const file = await attach(name, bytes);
    assert.deepEqual(await cards(await say(`Mi guía ${name}`, propose([file], 'Algo.'), [file])), [], name);
    assert.match(results.at(-1) ?? '', reason, name);
    const turn = inputs.at(-1);
    assert.deepEqual(turn?.media ?? [], [], `${name} no se envía a Claude`);
    if (!name.endsWith('.docx')) assert.match(turn?.prompt ?? '', reason, `${name}: el coordinador sabe por qué`);
  }
  assert.deepEqual(await guide(), []);
});

test('solo sirve de guía lo que la persona envió en ese hilo', async () => {
  const { say, cards, results, attach, propose } = await stage();
  const sent = await attach('Una.md', COMPLETE);
  await say('Mira esto', propose([sent], 'Tono.'), [sent]);
  for (const [files, reason] of [[[sent], /hilo/], [[], /adjunto/]] as const) {
    assert.deepEqual(await cards(await say('Usa la guía', propose([...files], 'Tono.'))), []);
    assert.match(results.at(-1) ?? '', reason);
  }
});

test('la actualización da la guía a los agentes una sola vez y conserva lo que escribió la persona', () => {
  const files: Record<string, string> = {
    '.claude/agents/coordinador.md': '---\nname: coordinador\n---\n\nRegla propia.\n',
    'contexto/manifiesto.md': '# Manifiesto\n\n## planner\n\n- todos: mia.md\n\n## productor\n\n- todos: voz-y-tono.md\n- post: diseno\n',
  };
  const apply = () => guiasDeMarca.apply({
    profiles: [], read: (path: string) => files[path] ?? null, write: (path: string, content: string) => { files[path] = content; },
  } as never);
  apply();
  const once = { ...files };
  assert.match(once['.claude/agents/coordinador.md'], /Regla propia\.[\s\S]*proponer_guia/);
  assert.equal(once['contexto/manifiesto.md'].match(/guia-de-marca\.md/g)?.length, 2);
  assert.match(once['contexto/manifiesto.md'], /- todos: mia\.md/);
  apply();
  assert.deepEqual(files, once);
});
