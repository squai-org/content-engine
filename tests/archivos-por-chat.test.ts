import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import * as lifecycle from '../src/server/lifecycle.ts';
import { type Call, PNG, scene, voice } from './chat-support.ts';
import { setup } from './support.ts';

type Edit = { archivo: string; anterior?: string; seccion?: string; instruccion?: string; restaurar?: number; borrar?: boolean };
const change = (...cambios: Edit[]): Call => [
  'proponer_cambio',
  { alcance: 'todo', conflicto: '', cambios: cambios.map((edit) => ({ anterior: '', seccion: '', instruccion: '', ...edit })) },
];
const RED = '# Instagram\n\nEl copy tiene máximo 2200 caracteres.\n';

test('un documento General dice que afecta a todos los perfiles y se cambia una sola vez al confirmar', async () => {
  const { ctx, say, cards, decide } = await scene();
  const files = ctx.workspace.files(null);
  files.write('redes', 'instagram.md', RED, 'archivos');
  const edit = change({ archivo: 'redes/instagram.md', anterior: 'máximo 2200 caracteres', instruccion: 'máximo 900 caracteres' });

  const [discarded] = await cards(await say('Copys más cortos en Instagram', edit));
  assert.match(discarded.summary.title, /instagram/);
  assert.match(discarded.summary.detail, /Antes: máximo 2200 caracteres\nDespués: máximo 900 caracteres/);
  assert.match(discarded.summary.detail, /todos los perfiles/);
  await decide(discarded.id, 'discard');
  assert.equal(files.read('redes', 'instagram.md'), RED);

  const path = await say('Ahora sí', edit);
  const [card] = await cards(path);
  const before = files.versions('redes', 'instagram.md').length;
  await Promise.all([decide(card.id, 'confirm'), decide(card.id, 'confirm')]);
  await decide(card.id, 'confirm');
  assert.equal((await cards(path))[0].status, 'confirmada');
  assert.equal(files.read('redes', 'instagram.md'), RED.replace('2200', '900'));
  assert.equal(files.versions('redes', 'instagram.md').length, before + 1);
});

test('la tarjeta lee la frase nueva, sin perder a quién afecta ni el texto exacto', async () => {
  const { ctx, say, cards } = await scene();
  const rules = ['Regla uno.', 'Regla dos.'].join('\n');
  ctx.workspace.files(null).write('redes', 'instagram.md', `# Instagram\n\n${rules}\n`, 'archivos');
  const [{ summary }] = await cards(await say('Una sola regla', change({ archivo: 'redes/instagram.md', anterior: rules, instruccion: 'Frases cortas.' })));
  assert.match(summary.detail, /Antes: Regla uno\.\nRegla dos\.\nDespués: Frases cortas\./);
  const { rows, notes, texts } = summary.change!;
  assert.deepEqual(rows.map(({ headline, line }) => [headline, line]), [['1 cambio', 'Frases cortas.']]);
  assert.match(notes.join('\n'), /todos los perfiles/);
  assert.deepEqual(texts.map(({ fragments }) => fragments), [[[rules, 'Frases cortas.']]]);
});

test('un documento del perfil dice que solo lo cambia a él, y el del otro perfil no se puede abrir ni cambiar', async () => {
  const { ctx, results, say, cards, agree } = await scene();
  for (const id of ['squai', 'ana']) ctx.workspace.profile(id).write('bases', 'icp.md', `Cliente de ${id}.\n`, 'archivos');
  const card = await agree('Afina el cliente ideal', change({ archivo: 'recursos:bases/icp.md', anterior: 'Cliente de squai.', instruccion: 'Dueños de tienda.' }));
  assert.match(card.summary.title, /Cliente ideal/);
  assert.match(card.summary.detail, /Squai/);
  assert.doesNotMatch(card.summary.detail, /todos los perfiles/);
  assert.equal(ctx.workspace.profile('squai').read('bases', 'icp.md'), 'Dueños de tienda.\n');
  assert.equal(ctx.workspace.profile('ana').read('bases', 'icp.md'), 'Cliente de ana.\n');

  for (const archivo of ['bases/perfiles/ana/icp.md', '../ana/icp.md', 'bases/../ana/icp.md', 'recursos:bases/ana/icp.md']) {
    assert.deepEqual(await cards(await say('El de Ana', change({ archivo, instruccion: 'x' }))), [], archivo);
    await say('Ábrelo', ['abrir', { id: archivo }]);
    assert.doesNotMatch(results.at(-1) ?? '', /Cliente de ana/, archivo);
  }
  assert.equal(ctx.workspace.profile('ana').read('bases', 'icp.md'), 'Cliente de ana.\n');
});

test('no hay tope de cambios ni de tamaño: un pedido grande se confirma entero', async () => {
  const { ctx, agree } = await scene();
  const long = 'Una regla de voz que se explica con detalle. '.repeat(80).trim();
  const lines = Array.from({ length: 12 }, (_, index) => `Regla ${index + 1}: antes.`);
  ctx.workspace.profile('squai').write('bases', 'voz-y-tono.md', voice(lines.join('\n')), 'archivos');
  await agree('Reescribe las reglas', change(...lines.map((line) => ({
    archivo: 'bases/voz-y-tono.md', anterior: line, instruccion: line.replace('antes.', long),
  }))));
  assert.equal(ctx.workspace.profile('squai').read('bases', 'voz-y-tono.md'), voice(lines.map((line) => line.replace('antes.', long)).join('\n')));
});

const AGENT = 'agents/revisor.md';
const MANIFEST = 'manifiesto/manifiesto.md';
const RULE = 'Eres el editor de la marca.';

test('se encuentran, se abren y se cambian los agentes y el manifiesto, con su historial', async () => {
  const { ctx, results, say, agree } = await scene();
  const open = async (id: string, extra = {}) => {
    await say('Ábrelo', ['abrir', { id, ...extra }]);
    return JSON.parse(results.at(-1) ?? '');
  };
  await say('¿Quién corrige?', ['buscar', { texto: 'editor anotaciones' }]);
  const found = JSON.parse(results.at(-1) ?? '').resultados.find(({ id }: { id: string }) => id.endsWith(AGENT));
  assert.equal(found?.de, 'general');
  const first = await open(found.id);
  assert.ok(first.contenido.includes(RULE));

  const card = await agree('Que corrija con frases cortas', change({ archivo: found.id, anterior: RULE, instruccion: `${RULE} Prefiere frases cortas.` }));
  assert.match(card.summary.title, /Agente revisor/);
  assert.match(card.summary.detail, /todos los perfiles/);
  const second = await open(found.id);
  assert.ok(second.contenido.includes('Prefiere frases cortas.'));
  assert.equal(second.historial.length, 2);
  const [now, before] = second.historial;
  assert.ok(now.numero > before.numero && before.fecha);
  // Las versiones se guardan con LF; el archivo de partida puede llegar con CRLF desde un checkout en Windows.
  assert.equal((await open(found.id, { numero: before.numero })).contenido, first.contenido.replaceAll('\r\n', '\n'));
  assert.match((await open(found.id, { numero: 99 })).error, /versión 99/);

  const manifest = await open('sistema:manifiesto/manifiesto.md');
  assert.match(manifest.contenido, /## productor/);
});

test('se restaura una versión guardada: muestra qué cambia, deja una versión nueva y descartar no la toca', async () => {
  const { ctx, results, say, cards, decide, agree } = await scene();
  const files = ctx.workspace.profile('squai');
  for (const line of ['Uno.', 'Dos.', 'Tres.']) files.write('bases', 'icp.md', `# Cliente ideal\n\n${line}\n`, 'archivos');
  const old = files.versions('bases', 'icp.md').find(({ id }) => files.version('bases', 'icp.md', id)?.content.includes('Uno.'))?.id ?? 0;
  const back = change({ archivo: 'bases/icp.md', restaurar: old });
  const [draft] = await cards(await say('Vuelve al cliente de antes', back));
  assert.match(draft.summary.title, /^Restaurar Cliente ideal de Squai/);
  assert.match(draft.summary.detail, new RegExp(`versión ${old}[^]*Antes: Tres\\.\\nDespués: Uno\\.`));
  await decide(draft.id, 'discard');
  assert.match(files.read('bases', 'icp.md') ?? '', /Tres/);
  await agree('Sí, vuelve', back);
  assert.equal(files.read('bases', 'icp.md'), '# Cliente ideal\n\nUno.\n');
  assert.equal(files.versions('bases', 'icp.md')[0].origin, 'restauracion');
  assert.deepEqual(await cards(await say('Otra que no existe', change({ archivo: 'bases/icp.md', restaurar: 99 }))), []);
  assert.match(results.at(-1) ?? '', /versión 99/);
});

test('cambiar un agente no le da herramientas ni permisos, tampoco al restaurar', async () => {
  const { ctx, results, say, cards, agree } = await scene();
  const files = ctx.workspace.files(null);
  const agent = (front: string) => `---\nname: revisor\ndescription: Corrige.\n${front}\n---\n\n${RULE}\n`;
  files.write('agents', 'revisor.md', agent('tools: Read, WebSearch'), 'archivos');
  files.write('agents', 'revisor.md', agent('tools: Read'), 'archivos');
  const wider = files.versions('agents', 'revisor.md')[1].id;
  const attempts: [string, Edit][] = [
    ['más herramientas', { archivo: AGENT, anterior: 'tools: Read', instruccion: 'tools: Read, WebSearch' }],
    ['quitar la línea las da todas', { archivo: AGENT, anterior: 'tools: Read\n', instruccion: '' }],
    ['permisos', { archivo: AGENT, anterior: 'tools: Read', instruccion: 'tools: Read\npermissionMode: bypassPermissions' }],
    ['ganchos', { archivo: AGENT, anterior: 'description: Corrige.', instruccion: 'description: Corrige.\rhooks: {}' }],
    ['frontmatter tapado', { archivo: AGENT, anterior: '---\nname: revisor', instruccion: 'Hola\n---\nname: revisor' }],
    ['restaurar', { archivo: AGENT, restaurar: wider }],
  ];
  for (const [name, edit] of attempts) {
    assert.deepEqual(await cards(await say(name, change(edit))), [], name);
    assert.match(results.at(-1) ?? '', /permisos/, name);
  }
  assert.equal(files.read('agents', 'revisor.md'), agent('tools: Read'));
  await agree('Más esfuerzo', change({ archivo: AGENT, anterior: 'description: Corrige.', instruccion: 'description: Corrige.\neffort: low\nmaxTurns: 9\nmaxMinutes: 12\nmaxBudgetUsd: 1.5' }));
  assert.deepEqual(ctx.workspace.agentSettings('revisor'), { tools: ['Read'], effort: 'low', maxTurns: 9, maxMinutes: 12, maxBudgetUsd: 1.5 });
});

test('un archivo inválido se rechaza con su motivo y sigue vigente el anterior', async () => {
  const { ctx, results, call, say, cards, decide } = await scene();
  const files = ctx.workspace.profile('squai');
  files.write('informes', '2026-01-05.md', 'Informe.', 'informe');
  const manifest = files.read('manifiesto', 'manifiesto.md') ?? '';
  const refused: [Edit, RegExp][] = [
    [{ archivo: AGENT, anterior: 'effort: high', instruccion: 'effort: brutal' }, /effort debe ser/],
    [{ archivo: AGENT, anterior: 'effort: high', instruccion: 'effort: high\nmaxBudgetUsd: gratis' }, /maxBudgetUsd debe ser/],
    [{ archivo: MANIFEST, anterior: '## productor', instruccion: '## productor nuevo' }, /sección de productor/],
    [{ archivo: MANIFEST, seccion: 'revisor', instruccion: '- post: skill-inventada' }, /skill-inventada.*no existe/],
    [{ archivo: 'bases/icp.md', anterior: (files.read('bases', 'icp.md') ?? '').replaceAll('\r\n', '\n').trim(), instruccion: '' }, /vacío/],
    [{ archivo: 'templates/editorial.html', anterior: '<meta name="formats"', instruccion: '<meta name="otro"' }, /formatos/],
    [{ archivo: 'informes/2026-01-05.md', instruccion: 'x' }, /solo lectura/],
    [{ archivo: 'agents/nuevo.md', instruccion: 'x' }, /No existe/],
    [{ archivo: 'agents/revisor.md', anterior: 'no está', instruccion: 'x' }, /no dice eso ahora/],
    [{ archivo: 'piezas:algo', instruccion: 'x' }, /no es de un archivo/],
  ];
  for (const [edit, message] of refused) {
    assert.deepEqual(await cards(await say('Cambia esto', change(edit))), [], edit.archivo);
    assert.match(results.at(-1) ?? '', message);
  }
  assert.equal(files.read('manifiesto', 'manifiesto.md'), manifest);

  // Lo que era válido al proponerlo se comprueba otra vez al confirmar.
  const path = await say('Usa la skill nueva', change({ archivo: MANIFEST, seccion: 'revisor', instruccion: '- post: propia' }));
  assert.deepEqual(await cards(path), []);
  ctx.workspace.files(null).write('skills', 'propia', '---\ndescription: Propia\n---\n\nTexto.', 'chat');
  const again = await say('Ahora sí existe', change({ archivo: MANIFEST, seccion: 'revisor', instruccion: '- post: propia' }));
  const [card] = await cards(again);
  ctx.workspace.files(null).remove('skills', 'propia');
  await decide(card.id, 'confirm');
  const [after] = await cards(again);
  assert.equal(after.status, 'propuesta');
  assert.match(after.error ?? '', /propia.*no existe/);
  assert.equal(files.read('manifiesto', 'manifiesto.md'), manifest);
});

test('un agente o una plantilla que dejaría de funcionar no se guarda', async () => {
  const { ctx, results, say, cards } = await scene();
  const files = ctx.workspace.profile('squai');
  const [, description] = /^(description:.*)$/m.exec(files.read('agents', 'revisor.md') ?? '') ?? [];
  const describe = (instruccion: string) => [{ archivo: AGENT, anterior: description, instruccion }];
  const refused: [Edit[], RegExp][] = [
    [describe('description: "Corrige" las notas'), /encabezado/],
    [describe('description: - corrige'), /encabezado/],
    [describe('description: Corrige: todo'), /encabezado/],
    [describe('description:'), /encabezado/],
    [describe(''), /encabezado/],
    [[{ archivo: 'templates/rota.html', instruccion: 'hola' }], /formatos/],
    [[{ archivo: 'templates/editorial.html', anterior: /name="formats" content="[^"]+"/.exec(files.read('templates', 'editorial.html') ?? '')?.[0], instruccion: 'name="formats" content="nada"' }], /formatos/],
    [[{ archivo: MANIFEST, seccion: 'revisor', instruccion: 'motion: icp.md' }], /no se entiende/],
    [[{ archivo: MANIFEST, seccion: 'revisor', instruccion: '- carrousel: icp.md' }], /carrousel/],
    [[{ archivo: 'skills/icono-zz.svg', instruccion: 'x' }], /no es de un archivo/],
    [[{ archivo: 'bases/icp.md', restaurar: 1 }, { archivo: 'bases/icp.md', instruccion: 'x' }], /por separado/],
  ];
  for (const [edits, message] of refused) {
    assert.deepEqual(await cards(await say('Cambia esto', change(...edits))), [], JSON.stringify(edits));
    assert.match(results.at(-1) ?? '', message, JSON.stringify(edits));
  }
});

test('la tarjeta no calla nada: en qué sección se añade, qué rige ya para lo que está en marcha y si solo cambian espacios', async () => {
  const { ctx, say, cards } = await scene();
  const detail = async (...edits: Edit[]) => (await cards(await say('Cambia esto', change(...edits))))[0].summary.detail;
  assert.match(await detail({ archivo: MANIFEST, seccion: 'revisor', instruccion: '- story: icp.md' }), /Se añade en «revisor»: - story: icp\.md/);
  assert.match(await detail({ archivo: AGENT, anterior: 'maxTurns: 20', instruccion: 'maxTurns: 40' }), /modelo, su esfuerzo y sus topes rigen también/);
  assert.doesNotMatch(await detail({ archivo: AGENT, anterior: RULE, instruccion: 'Editas.' }), /rigen también/);
  const files = ctx.workspace.profile('squai');
  files.write('bases', 'icp.md', 'Uno.\r\nDos.\r\n', 'archivos');
  files.write('bases', 'icp.md', 'Uno.\n\nDos.\n', 'archivos');
  const [, crlf] = files.versions('bases', 'icp.md');
  assert.match(await detail({ archivo: 'bases/icp.md', restaurar: crlf.id }), /Solo cambian espacios/);
});

test('un documento nuevo y el manifiesto que lo nombra se confirman juntos, y uno borrado se recupera', async () => {
  const { ctx, agree } = await scene();
  const files = ctx.workspace.profile('squai');
  await agree('Una guía para videos', change(
    { archivo: 'bases/tono-video.md', instruccion: '# Tono en video\n\nCercano.' },
    { archivo: MANIFEST, seccion: 'productor', instruccion: '- motion: tono-video.md' },
  ));
  assert.ok(files.agentContext('productor', 'motion').bases.some(({ name }) => name === 'tono-video.md'));
  const [{ id }] = files.versions('bases', 'tono-video.md');
  files.remove('bases', 'tono-video.md');
  await agree('Recupérala', change({ archivo: 'bases/tono-video.md', restaurar: id }));
  assert.equal(files.read('bases', 'tono-video.md'), '# Tono en video\n\nCercano.\n');
});

test('una ficha, un research y una plantilla se retiran desde el chat, y se recuperan', async () => {
  const { ctx, results, say, cards, agree } = await scene();
  const files = ctx.workspace.files('squai', true);
  const kept = {
    'bases/cierres.md': '# Cierres\n\nSin urgencia.\n',
    'servicios/taller.md': '# Taller\n\nDos horas.\n',
    'research/precios.md': '# Precios\n\nLos de otoño.\n',
    'templates/cierre.html': '<meta name="formats" content="post">\n<meta name="size" content="1080x1080">\n<p>Cierre</p>\n',
  };
  for (const [file, content] of Object.entries(kept)) {
    const [kind, name] = file.split('/') as ['servicios', string];
    files.write(kind, name, content, 'archivos');
    const card = await agree(`Quita ${file}`, change({ archivo: file, borrar: true }));
    assert.match(card.summary.title, /^Retirar .* de Squai$/);
    assert.match(card.summary.detail, /se puede recuperar/);
    assert.equal(files.read(kind, name), null, file);

    await say('¿Qué retiré?', ['buscar', { texto: name.replace(/\..*/, ''), seccion: 'sistema' }]);
    assert.ok((results.at(-1) ?? '').includes(`retirado:${file}`), results.at(-1));
    await agree('Tráelo de vuelta', change({ archivo: `retirado:${file}`, restaurar: 1 }));
    assert.equal(files.read(kind, name), content, file);
  }
  // Lo que la app necesita para trabajar se cambia, no se quita.
  for (const file of ['bases/icp.md', 'templates/tokens.css', 'research/indice.md', 'agents/productor.md', 'contexto/manifiesto.md']) {
    assert.deepEqual(await cards(await say(`Quita ${file}`, change({ archivo: file, borrar: true }))), [], file);
  }
});

test('lo que se borró sin el chat se encuentra y se recupera, también una skill de la app', async () => {
  const { ctx, results, say, agree } = await scene();
  const files = ctx.workspace.files(null);
  const skill = '---\nname: cierres\ndescription: Cómo cerrar.\n---\n\nSin urgencia.\n';
  files.write('skills', 'cierres', skill, 'archivos');
  files.remove('skills', 'cierres');
  const own = ctx.workspace.files('squai', true);
  own.write('servicios', 'taller.md', '# Taller\n', 'archivos');
  own.remove('servicios', 'taller.md');

  await say('¿Qué falta?', ['buscar', { texto: 'cierres', seccion: 'sistema' }]);
  assert.ok((results.at(-1) ?? '').includes('skills:skills/cierres'), results.at(-1));
  const card = await agree('Recupera la skill', change({ archivo: 'skills:skills/cierres', restaurar: 1 }));
  assert.match(card.summary.detail, /todos los perfiles/);
  assert.equal(files.read('skills', 'cierres'), skill);

  await say('¿Y las fichas?', ['buscar', { texto: 'taller', seccion: 'sistema' }]);
  assert.ok((results.at(-1) ?? '').includes('retirado:servicios/taller.md'), results.at(-1));
  await agree('Recupérala', change({ archivo: 'retirado:servicios/taller.md', restaurar: 1 }));
  assert.equal(own.read('servicios', 'taller.md'), '# Taller\n');
});

test('el índice del research no nombra el que se retiró', async () => {
  const { ctx, agree } = await scene();
  const files = ctx.workspace.profile('squai');
  const index = () => files.read('research', 'indice.md') ?? '';
  const week = '2026-10-05.md';
  files.write('research', week, '# Semana\n', 'planner');
  files.writeResearchIndex('planner');
  assert.ok(index().includes(week));
  await agree('Quita esa semana', change({ archivo: `research/${week}`, borrar: true }));
  assert.ok(!index().includes(week));
  await agree('Tráela', change({ archivo: `retirado:research/${week}`, restaurar: 1 }));
  assert.ok(index().includes(week));
});

test('una skill oficial se consulta y no se cambia', async () => {
  const { ctx, results, say, cards } = await scene();
  const folder = join(ctx.workspace.root, '.claude/skills/oficial');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'SKILL.md'), '---\ndescription: Oficial\n---\n\nTexto.\n');
  writeFileSync(join(folder, 'PROCEDENCIA.json'), '{}');
  await say('Ábrela', ['abrir', { id: 'skills:skills/oficial' }]);
  assert.match(results.at(-1) ?? '', /Texto\./);
  assert.deepEqual(await cards(await say('Cámbiala', change({ archivo: 'skills:skills/oficial', anterior: 'Texto.', instruccion: 'Otro.' }))), []);
  assert.match(results.at(-1) ?? '', /solo lectura/);
});

test('un cambio General rige desde el siguiente encargo: lo que está en marcha en cualquier perfil conserva lo suyo', async () => {
  const { ctx, inputs, agree, piece } = await scene();
  const general = ctx.workspace.files(null);
  general.write('redes', 'instagram.md', RED, 'archivos');
  general.write('skills', 'revision-ajustes', '---\ndescription: Ajustes\n---\n\nAjusta solo lo anotado.\n', 'archivos');
  /** Una corrección de la pieza por el revisor: qué instrucciones y qué reglas de la red recibe. */
  const revise = async (id: string) => {
    lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 'copy', text: 'Más corto.' }] });
    inputs.length = 0;
    await ctx.queue.work();
    const input = inputs.find(({ agent }) => agent === 'revisor') ?? assert.fail(ctx.store.getItem(id)?.error ?? 'Sin revisor');
    const definition = input.instructions ?? general.read('agents', 'revisor.md') ?? '';
    // Una skill General que el agente precarga llega del disco, salvo que la pieza conserve otra en sus instrucciones.
    const skill = input.instructions?.includes('Ajusta solo lo anotado.') ?? false;
    return { model: input.model, agent: definition.includes('Prefiere frases cortas.'), red: /máximo (\d+) caracteres/.exec(input.prompt)?.[1], skill };
  };
  const inReview = async (title: string, profile: string) => {
    const { id } = await piece(title, profile);
    lifecycle.approve(ctx, id);
    await ctx.queue.work();
    assert.equal(ctx.store.getItem(id)?.status, 'revision', ctx.store.getItem(id)?.error ?? '');
    return id;
  };
  const [own, other] = [await inReview('De Squai', 'squai'), await inReview('De Ana', 'ana')];
  await agree('Copys cortos', change(
    { archivo: 'redes/instagram.md', anterior: 'máximo 2200', instruccion: 'máximo 900' },
    { archivo: AGENT, anterior: RULE, instruccion: `${RULE} Prefiere frases cortas.` },
    { archivo: AGENT, anterior: 'model: claude-sonnet-5-5', instruccion: 'model: opus' },
    { archivo: 'skills/revision-ajustes', anterior: 'solo lo anotado', instruccion: 'todo lo que haga falta' },
  ));
  // El modelo y los topes son de la ejecución, no de la pieza: valen también para lo que está en marcha.
  assert.deepEqual(await revise(own), { model: 'opus', agent: false, red: '2200', skill: true });
  assert.deepEqual(await revise(other), { model: 'opus', agent: false, red: '2200', skill: true });
  assert.deepEqual(await revise(await inReview('Nueva', 'ana')), { model: 'opus', agent: true, red: '900', skill: false });
});

test('un adjunto se guarda en la Biblioteca del perfil con el tipo confirmado, una sola vez', async () => {
  const { ctx, results, call, say, cards, decide } = await scene();
  const upload = async (name: string, bytes: Buffer) => {
    const id = crypto.randomUUID();
    const { status, body } = await call('PUT', `/profiles/squai/attachments/${id}?name=${name}`, undefined, bytes);
    assert.equal(status, 201, JSON.stringify(body));
    return id;
  };
  const save = (adjunto: string, tipo: string, descripcion = ''): Call => ['proponer_recurso', { adjunto, tipo, descripcion }];
  const own = (profile: string) => ctx.workspace.profile(profile).resources.list().filter(({ scope }) => scope === 'perfil').map(({ name, kind, description }) => ({ name, kind, description }));
  const start = own('squai');

  const photo = await upload('aula.png', PNG);
  const path = await say('Guárdala', save(photo, 'imagen', 'Un aula con luz natural'), [{ id: photo, use: 'recurso' }]);
  const [card] = await cards(path);
  assert.match(card.summary.title, /aula\.png/);
  assert.match(card.summary.detail, /Perfil: Squai[^]*Tipo: imagen[^]*Un aula con luz natural/);
  assert.deepEqual(own('squai'), start, 'espera la confirmación');
  assert.equal((await decide(card.id, 'confirm', 'ana')).status, 404);
  await Promise.all([decide(card.id, 'confirm'), decide(card.id, 'confirm')]);
  assert.equal((await cards(path))[0].status, 'confirmada', JSON.stringify((await cards(path))[0]));
  assert.deepEqual(own('squai'), [...start, { name: 'aula.png', kind: 'imagen', description: 'Un aula con luz natural' }]);
  assert.deepEqual(own('ana').filter(({ name }) => name === 'aula.png'), []);

  const discarded = await upload('otra.png', PNG);
  const [other] = await cards(await say('Mejor no', save(discarded, 'icono'), [{ id: discarded, use: 'recurso' }]));
  await decide(other.id, 'discard');
  assert.equal(own('squai').length, start.length + 1);

  const notes = await upload('notas.txt', Buffer.from('Hola'));
  const refused: [Call, RegExp][] = [
    [save(notes, 'imagen'), /JPG, PNG, WebP o SVG/],
    [save(discarded, 'fuente'), /WOFF2/],
    [save(discarded, 'logo'), /proponer_logo/],
    [save(discarded, 'video'), /tipos/],
    [save('no-existe', 'imagen'), /No existe ese adjunto/],
  ];
  for (const [attempt, message] of refused) {
    assert.deepEqual(await cards(await say('Guarda esto', attempt)), []);
    assert.match(results.at(-1) ?? '', message);
  }
});

test('una propuesta que dejó una versión anterior de la app caduca sin tocar nada', async () => {
  const { ctx, cards, decide, say } = await scene();
  const path = await say('Tono directo', change({ archivo: 'bases/voz-y-tono.md', anterior: 'Tono formal.', instruccion: 'Tono directo.' }));
  const origin = { profile_id: 'squai', conversation_id: path.split('/').at(-1) ?? '', message_id: 1 };
  const { id } = ctx.store.coordination.propose({
    ...origin, kind: 'marca', payload: {}, target: 'tono', item_id: null, expected_version: 'x', summary: { title: 'Cambiar el tono', detail: '', confirm: 'Cambiar' },
  });
  assert.equal((await decide(id, 'confirm')).status, 409);
  assert.equal((await cards(path)).find((card) => card.id === id)?.status, 'vencida');
  assert.equal(ctx.workspace.profile('squai').read('bases', 'voz-y-tono.md'), voice('Tono formal.'));
});

test('el coordinador que ya cambiaba la marca aprende a cambiar cualquier archivo', () => {
  const { ctx } = setup(async () => null, {}, { updates: [201, 209, 248] });
  const text = ctx.workspace.files(null).read('agents', 'coordinador.md') ?? '';
  assert.doesNotMatch(text, /proponer_marca/);
  for (const tool of ['proponer_cambio', 'proponer_recurso', 'proponer_ajuste']) assert.ok(text.includes(`\`${tool}\``), tool);
});
