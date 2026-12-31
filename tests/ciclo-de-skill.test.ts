// El ciclo de una skill instalada desde el chat: actualizar, desactivar, activar y volver a una versión, sin desplegar (#213).
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { offerSkills } from '../src/server/skills-ofrecidas.ts';
import { createStore } from '../src/server/db.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { perfilDePieza } from '../src/server/insumos.ts';
import { createWorkspace } from '../src/server/workspace.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { instalarSkills } from '../src/server/workspace-updates/212-instalar-skills.ts';
import { cicloDeSkills } from '../src/server/workspace-updates/213-ciclo-de-skills.ts';
import { install, LINK, NAME, packed, skills, state } from './skill-support.ts';
import { skillFile, zip } from './skill-zip.ts';
import { offeredSkill } from './support.ts';

const SECOND = () => packed('SEGUNDA', { 'referencias/ejemplos.md': 'EJEMPLO-DOS', 'referencias/cierres.md': 'CIERRES' });

/** El hilo de siempre con la primera versión ya instalada: en Squai o, con `everyone`, para todos. */
async function withSkill(everyone = false) {
  const base = await skills();
  await base.agreeSkill(packed('PRIMERA'), everyone);
  /** Pide ese cambio y lo confirma. */
  const change = async (action: string, version = 0) => {
    const path = await base.say('Cambia esa skill', state(action, version));
    const [card] = await base.cards(path);
    assert.ok(card, base.results.at(-1));
    await base.decide(card.id, 'confirm');
    const [decided] = await base.cards(path);
    assert.equal(decided.status, 'confirmada', JSON.stringify(decided));
    return decided;
  };
  /** Lo que el coordinador lee al abrir la skill. */
  const opened = async (id = `skills:skills/${NAME}`, numero = 0) => {
    await base.say('¿Qué versión está en uso?', ['abrir', { id, ...(numero && { numero }) }]);
    return JSON.parse(base.results.at(-1) ?? '');
  };
  return { ...base, change, opened };
}

test('actualizar: la tarjeta dice origen, versión, destino y diferencias, y el encargo siguiente recibe la nueva', async () => {
  const { attach, say, call, cards, decide, received } = await withSkill();
  assert.match(await received('squai') ?? '', /PRIMERA/);
  const file = await attach('guion-2.zip', SECOND());
  const path = await say('Actualiza esa skill', install(file.id), [file]);
  const [card] = await cards(path);
  assert.equal(card.summary.title, `Actualizar la skill «${NAME}» de Squai`);
  for (const shown of [/Origen: archivo «guion-2\.zip»/, /Antes venía de: archivo «guion\.zip»/, /Versión: 1 → 2/, /Revisión: [0-9a-f]{12} → [0-9a-f]{12}/, /Solo afecta a Squai/, /Antes: PRIMERA/, /Después: SEGUNDA/, /Archivos nuevos: referencias\/cierres\.md/, /Archivos que cambian: referencias\/ejemplos\.md/]) {
    assert.match(card.summary.detail, shown);
  }
  const { files } = (await call('GET', `/profiles/squai/proposals/${card.id}/skill`)).body;
  assert.deepEqual(files.slice(1), [
    { path: 'referencias/cierres.md', text: 'CIERRES', before: null },
    { path: 'referencias/ejemplos.md', text: 'EJEMPLO-DOS', before: 'EJEMPLO-UNO' },
  ]);
  assert.match(await received('squai') ?? '', /PRIMERA/, 'mientras no se confirma rige la de antes');
  await Promise.all([decide(card.id, 'confirm'), decide(card.id, 'confirm')]);
  assert.match((await cards(path))[0].outcome ?? '', /Versión en uso: 2/);
  assert.match(await received('squai') ?? '', /SEGUNDA/);
});

test('cancelar una actualización deja la versión que estaba', async () => {
  const { propose, cards, decide, received, opened } = await withSkill();
  const path = await propose('guion.zip', SECOND());
  await decide((await cards(path))[0].id, 'discard');
  assert.match(await received('squai') ?? '', /PRIMERA/);
  assert.equal((await opened()).instalada.version, 1);
});

test('volver a una versión trae también sus archivos de apoyo, y queda como una versión nueva', async () => {
  const { agreeSkill, change, nextInputs, opened, results, say, cards } = await withSkill();
  await agreeSkill(SECOND());
  const card = await change('restaurar');
  assert.equal(card.summary.title, `Volver a la versión 1 de la skill «${NAME}» de Squai`);
  assert.match(card.summary.detail, /Versión: 2 → 3, igual a la 1/);
  assert.match(card.summary.detail, /Archivos que se quitan: referencias\/cierres\.md/);
  const [input] = await nextInputs('squai');
  assert.match(offeredSkill(input, NAME) ?? '', /PRIMERA/);
  const folder = dirname(/Ruta: (.+guion-corto.+)\n/.exec(input.prompt)?.[1] ?? '');
  assert.equal(readFileSync(join(folder, 'referencias/ejemplos.md'), 'utf8'), 'EJEMPLO-UNO');
  assert.deepEqual((await opened()).instalada.versiones.map(({ numero, cambio }: { numero: number; cambio: string }) => [numero, cambio]), [[3, 'restaurada'], [2, 'actualizada'], [1, 'instalada']]);
  assert.match((await opened(undefined, 2)).contenido, /SEGUNDA/);
  assert.deepEqual(await cards(await say('Vuelve a la 9', state('restaurar', 9))), []);
  assert.match(results.at(-1) ?? '', /no guarda la versión 9/);
});

test('desactivada deja de llegar al encargo siguiente, se puede encontrar y vuelve al activarla', async () => {
  const { change, nextJob, received, opened, say, results } = await withSkill();
  await change('desactivar');
  assert.doesNotMatch(await nextJob('squai'), new RegExp(NAME));
  await say('¿Qué skills tengo?', ['buscar', { texto: 'guion corto', seccion: 'skills' }]);
  const found = JSON.parse(results.at(-1) ?? '').resultados.find(({ titulo }: { titulo: string }) => titulo === NAME);
  assert.equal(found?.id, `retirado:skills/${NAME}`);
  assert.match(found.detalle, /^Desactivada/);
  assert.equal((await opened(found.id)).instalada.estado, 'desactivada');
  const card = await change('activar');
  assert.match(card.outcome ?? '', /Versión en uso: 3/);
  assert.match(await received('squai') ?? '', /PRIMERA/);
});

test('la de otra marca no cambia, y la que es de todos cambia para todos y la tarjeta lo dice', async () => {
  const own = await withSkill();
  own.ctx.workspace.files('ana').changeSkill(NAME, 'instalada', [{ path: 'SKILL.md', text: skillFile(NAME, '', 'DE-ANA') }], 'archivo «ana.md»');
  await own.agreeSkill(SECOND());
  assert.match(await own.received('ana') ?? '', /DE-ANA/);
  await own.change('desactivar');
  assert.match(await own.received('ana') ?? '', /DE-ANA/);

  const shared = await withSkill(true);
  const card = await shared.agreeSkill(SECOND());
  assert.equal(card.summary.title, `Actualizar la skill «${NAME}» para todos los perfiles`);
  assert.match(card.summary.detail, /Afecta a todos los perfiles, no solo a Squai/);
  assert.match(await shared.received('ana') ?? '', /SEGUNDA/);
});

test('un encargo que ya empezó sigue leyendo la versión con la que empezó', async () => {
  const { agreeSkill, change, nextInputs } = await withSkill(true);
  const [input] = await nextInputs('ana');
  const name = /<skill nombre="(guion-corto[\w-]*)">/.exec(input.prompt)?.[1] ?? '';
  await agreeSkill(SECOND());
  assert.match(offeredSkill(input, name) ?? '', /PRIMERA/);
  await change('desactivar');
  assert.match(offeredSkill(input, name) ?? '', /PRIMERA/);
});

test('una pieza en curso conserva la que tenía aunque se actualice o se desactive, y no se vuelve a producir', async () => {
  const { ctx, piece, agreeSkill, change } = await withSkill();
  const started = await piece('Ya en marcha');
  const before = ctx.store.getItem(started.id);
  await agreeSkill(SECOND());
  await change('desactivar');
  const item = ctx.store.getItem(started.id);
  assert.deepEqual([item?.status, item?.spec, item?.iteration], [before?.status, before?.spec, before?.iteration]);
  const kept = perfilDePieza(ctx, item!).agentContext('productor', 'carrusel').skills.find(({ name }) => name === NAME);
  assert.match(kept?.markdown ?? '', /PRIMERA/);
});

test('si falla a mitad, sigue en uso la de antes y se puede confirmar otra vez', async () => {
  const { propose, cards, decide, nextInputs, opened } = await withSkill();
  // El nombre cabe en la ruta que se admite, pero no en el disco: se detiene después de escribir el SKILL.md.
  const path = await propose('guion.zip', packed('SEGUNDA', { [`referencias/${'ñ'.repeat(150)}.md`]: 'X' }));
  const [{ id }] = await cards(path);
  await decide(id, 'confirm');
  const [card] = await cards(path);
  assert.equal(card.status, 'propuesta');
  assert.match(card.error ?? '', /No se pudo cambiar la skill «guion-corto», y sigue en uso la versión 1/);
  const [input] = await nextInputs('squai');
  assert.match(offeredSkill(input, NAME) ?? '', /PRIMERA/);
  assert.equal((await opened()).instalada.version, 1);
});

test('si el servidor se corta a mitad, al arrancar vuelve la última versión completa', async () => {
  const { ctx, agreeSkill } = await withSkill();
  await agreeSkill(SECOND());
  const { root } = ctx.workspace;
  rmSync(join(root, 'bases/perfiles/squai/skills', NAME), { recursive: true });
  const files = createWorkspace(root).files('squai');
  assert.match(files.read('skills', NAME) ?? '', /SEGUNDA/);
  assert.equal(files.skillVersions(NAME).length, 2);
});

test('el hilo que abrió una versión no sigue en su sesión cuando cambia', async () => {
  const { ctx, inputs, say, results, propose, cards, decide } = await withSkill();
  // El proveedor guarda la sesión del hilo.
  const answer = ctx.executor;
  ctx.executor = async (input) => {
    if (input.agent === 'coordinador') {
      input.onUsage?.({ cost_usd: 0, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id: input.session?.resume ?? crypto.randomUUID() });
    }
    return answer(input);
  };
  const path = await say('Lee la skill', ['abrir', { id: `skills:skills/${NAME}` }]);
  assert.match(results.at(-1) ?? '', /PRIMERA/);
  await say('Otra vez', ['abrir', { id: `skills:skills/${NAME}` }], [], path);
  const resumed = inputs.at(-1)?.session?.resume;
  assert.ok(resumed, 'sin cambios se sigue en la misma sesión');
  await decide((await cards(await propose('guion.zip', SECOND())))[0].id, 'confirm');
  await say('Y ahora', ['abrir', { id: `skills:skills/${NAME}` }], [], path);
  assert.equal(inputs.at(-1)?.session?.resume, null);
  assert.match(results.at(-1) ?? '', /SEGUNDA/);
});

test('un texto cambiado en la app no pasa por una actualización: la tarjeta lo avisa y se puede volver a él', async () => {
  const { agree, propose, cards, decide, opened, change, received } = await withSkill();
  await agree('Cámbiale el texto', ['proponer_cambio', { alcance: '', conflicto: '', cambios: [{ archivo: `skills:skills/${NAME}`, anterior: 'PRIMERA', seccion: '', instruccion: 'MI-VARIANTE', restaurar: 0, borrar: false }] }]);
  const { instalada } = await opened();
  assert.deepEqual([instalada.version, instalada.versiones[0].cambio, instalada.origen], [2, 'cambiada', 'archivo «guion.zip»']);
  const path = await propose('guion.zip', SECOND());
  const [card] = await cards(path);
  assert.match(card.summary.detail, /Su texto se cambió en la app: esos cambios no están en la nueva y quedan en la versión 2/);
  await decide(card.id, 'confirm');
  await change('restaurar', 2);
  assert.match(await received('squai') ?? '', /MI-VARIANTE/);
});

test('se actualiza desde el enlace con que se instaló, sin volver a enviarlo', async () => {
  const { ctx, agree, say, cards, decide, received, results, agreeSkill } = await skills();
  await agree(`Instala ${LINK}`, install('', LINK));
  ctx.downloadFile = async () => zip({ 'skills-main/skills/guion/SKILL.md': skillFile(NAME, '', 'DEL-ENLACE') });
  const path = await say('Actualiza esa skill', install('', '', NAME));
  const [card] = await cards(path);
  assert.match(card.summary.detail, new RegExp(`Origen: ${LINK.replaceAll('.', '\\.')}`));
  await decide(card.id, 'confirm');
  assert.match(await received('squai') ?? '', /DEL-ENLACE/);
  await agreeSkill(packed('DE-ARCHIVO'));
  assert.deepEqual(await cards(await say('Actualízala', install('', '', NAME))), []);
  assert.match(results.at(-1) ?? '', /se instaló desde un archivo/);
});

test('una propuesta preparada sobre otra versión caduca', async () => {
  const { propose, cards, decide, agreeSkill, received } = await withSkill();
  const path = await propose('guion.zip', packed('TARDE'));
  await agreeSkill(SECOND());
  await decide((await cards(path))[0].id, 'confirm');
  assert.equal((await cards(path))[0].status, 'vencida');
  assert.match(await received('squai') ?? '', /SEGUNDA/);
});

test('una instalada antes de llevar versiones no se pierde si el servidor se corta en su primer cambio', async () => {
  const { ctx, propose, cards, decide } = await withSkill();
  const { root } = ctx.workspace;
  rmSync(join(root, '.versiones/bases/perfiles/squai/skills', NAME), { recursive: true });
  const path = await propose('guion.zip', packed('SEGUNDA', { [`${'ñ'.repeat(150)}.md`]: 'X' }));
  await decide((await cards(path))[0].id, 'confirm');
  rmSync(join(root, 'bases/perfiles/squai/skills', NAME), { recursive: true });
  assert.match(createWorkspace(root).files('squai').read('skills', NAME) ?? '', /PRIMERA/);
});

test('no se vuelve a un SKILL.md suelto: dejaría el texto de antes con las referencias de ahora', async () => {
  const { say, cards, results, agreeSkill, call } = await withSkill();
  await agreeSkill(SECOND());
  const back = { archivo: `skills:skills/${NAME}`, anterior: '', seccion: '', instruccion: '', restaurar: 1, borrar: false };
  assert.deepEqual(await cards(await say('Vuelve a la primera', ['proponer_cambio', { alcance: '', conflicto: '', cambios: [back] }])), []);
  assert.match(results.at(-1) ?? '', /se vuelve a una de sus versiones entera/);
  assert.equal((await call('POST', `/files/skills/${NAME}/versions/1/restore?profile=squai`)).status, 409);
});

test('un paquete para una desactivada la actualiza y la activa, y el aviso de un cambio propio no se pierde', async () => {
  const { agree, change, propose, cards, decide, received } = await withSkill();
  await agree('Cámbiale el texto', ['proponer_cambio', { alcance: '', conflicto: '', cambios: [{ archivo: `skills:skills/${NAME}`, anterior: 'PRIMERA', seccion: '', instruccion: 'MI-VARIANTE', restaurar: 0, borrar: false }] }]);
  await change('desactivar');
  await change('activar');
  await change('desactivar');
  const path = await propose('guion.zip', SECOND());
  const [card] = await cards(path);
  assert.equal(card.summary.title, `Actualizar la skill «${NAME}» de Squai`);
  assert.match(card.summary.detail, /Versión: desactivada → 6/);
  assert.match(card.summary.detail, /quedan en la versión 4/);
  await decide(card.id, 'confirm');
  assert.match(await received('squai') ?? '', /SEGUNDA/);
});

test('quitarla en la Biblioteca la desactiva, y la pieza en curso la conserva', async () => {
  const { ctx, piece, call, opened } = await withSkill();
  const started = await piece('Ya en marcha');
  assert.equal((await call('DELETE', `/files/skills/${NAME}?profile=squai`)).status, 200);
  assert.equal((await opened(`retirado:skills/${NAME}`)).instalada.estado, 'desactivada');
  const skills = perfilDePieza(ctx, ctx.store.getItem(started.id)!).agentContext('productor', 'carrusel').skills;
  assert.ok(skills.some(({ name }) => name === NAME));
});

test('una pieza en curso conoce la General por el mismo nombre antes y después de actualizarla', async () => {
  const { ctx, piece, agreeSkill, change } = await withSkill(true);
  const started = await piece('Ya en marcha', 'ana');
  const name = () => {
    const files = perfilDePieza(ctx, ctx.store.getItem(started.id)!);
    return offerSkills(ctx, 'ana', files.agentContext('productor', 'carrusel').skills.filter((skill) => skill.name === NAME)).offered.map((skill) => skill.name);
  };
  const before = name();
  await agreeSkill(SECOND());
  assert.deepEqual(name(), before);
  await change('desactivar');
  assert.deepEqual(name(), before);
});

test('las oficiales y las que no se instalaron desde el chat no entran en el ciclo', async () => {
  const { ctx, say, cards, results } = await withSkill();
  const folder = join(ctx.workspace.root, '.claude/skills/hyperframes');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'SKILL.md'), skillFile('hyperframes'));
  writeFileSync(join(folder, 'PROCEDENCIA.json'), '{"origin":"x","version":"1","revision":"r","license":"Apache-2.0"}');
  assert.deepEqual(await cards(await say('Desactívala', state('desactivar', 0, 'hyperframes'))), []);
  assert.match(results.at(-1) ?? '', /es una skill oficial/);
  assert.deepEqual(await cards(await say('Desactívala', state('desactivar', 0, 'llamada-a-la-accion'))), []);
  assert.match(results.at(-1) ?? '', /no es una skill instalada/);
});

test('el coordinador deja de decir que no se puede, y lo que la persona escribió se conserva', async () => {
  const { ctx } = await skills();
  const path = join(ctx.workspace.root, '.claude/agents/coordinador.md');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${INITIAL_FILES['.claude/agents/coordinador.md']}\n## Lo mío\n\nNo tocar.\n`);
  const run = { ...ctx, store: createStore(':memory:') };
  applyWorkspaceUpdates(run, [instalarSkills, cicloDeSkills]);
  const coordinator = ctx.workspace.files(null).read('agents', 'coordinador.md') ?? '';
  assert.doesNotMatch(coordinator, /Todavía no se puede actualizar/);
  assert.equal(coordinator.split('proponer_estado_de_skill').length, 2);
  assert.match(coordinator, /## Lo mío\n\nNo tocar\./);
  assert.match(coordinator, /no es un pedido de instalación/);
});
