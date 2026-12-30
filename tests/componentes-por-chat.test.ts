/**
 * Regresión de los componentes de marca por chat: crear, cambiar, retirar y recuperar un componente, con su vista previa
 * aislada, y lo que recibe el productor. Se ejecuta sola: `node --test tests/componentes-por-chat.test.ts`.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG, scene } from './chat-support.ts';

const component = (description: string, mark: string) => `<!--
${description}
-->
<template>
  <div id="sello" data-composition-id="sello" data-width="1080" data-height="1920">${mark}</div>
  <script>window.__timelines["sello"] = gsap.timeline({ paused: true });</script>
</template>
`;
const file = 'recursos:componentes/sello.html';
const change = (fields: object) => ({ alcance: 'el sello', conflicto: '', cambios: [{ archivo: file, seccion: '', anterior: '', instruccion: '', restaurar: 0, borrar: false, ...fields }] });
const path = '/files/componentes/sello.html?profile=squai';

test('un componente se crea, se cambia, se retira y se recupera desde el chat, viendo antes su vista previa', async () => {
  const { ctx, results, call, say, cards, decide } = await scene();
  const read = async () => (await call('GET', path)).body.content as string | undefined;
  const ask = async (text: string, fields: object) => {
    const thread = await say(text, ['proponer_cambio', change(fields)]);
    return { thread, card: (await cards(thread))[0] };
  };

  const created = await ask('Crea un sello', { instruccion: component('Sello de cierre.', 'uno') });
  assert.ok(created.card, results.at(-1) + ' paso: pedir un componente nuevo; esperado: una tarjeta por confirmar');
  assert.match(created.card.summary.detail, /Origen: nuevo, escrito en este chat/);
  assert.match(created.card.summary.detail, /Solo afecta a Squai/);
  assert.match(created.card.summary.detail, /Versión: 1/);
  assert.match(created.card.summary.detail, /Sello de cierre\./);
  assert.doesNotMatch(created.card.summary.detail, /data-composition-id/, 'la tarjeta no muestra código');
  assert.deepEqual(created.card.summary.components, [{ name: 'sello', profile: 'squai', content: component('Sello de cierre.', 'uno').trim() + '\n' }]);
  assert.equal(await read(), undefined, 'paso: antes de confirmar; esperado: el componente no existe');
  await decide(created.card.id, 'confirm');
  assert.match((await read()) ?? '', />uno</);

  const discarded = await ask('Cambia el sello', { anterior: '>uno<', instruccion: '>descartado<' });
  assert.match(discarded.card.summary.detail, /Origen: componente de Squai/);
  assert.match(discarded.card.summary.detail, /Versión: 1 → 2/);
  assert.match(discarded.card.summary.components?.[0].content ?? '', />descartado</);
  await decide(discarded.card.id, 'discard');
  assert.match((await read()) ?? '', />uno</);

  await decide((await ask('Cambia el sello', { anterior: '>uno<', instruccion: '>dos<' })).card.id, 'confirm');
  assert.match((await read()) ?? '', />dos</);

  const retired = await ask('Retira el sello', { borrar: true });
  assert.equal(retired.card.summary.confirm, 'Retirar', JSON.stringify(retired.card.summary));
  assert.match(retired.card.summary.title, /^Retirar /);
  assert.match(retired.card.summary.components?.[0].content ?? '', />dos</, 'paso: retirar; esperado: ver lo que se retira');
  await decide(retired.card.id, 'confirm');
  assert.equal(await read(), undefined);

  const back = await ask('Recupera la primera versión del sello', { restaurar: 1 });
  assert.match(back.card.summary.detail, /Vuelve a la versión 1/);
  assert.match(back.card.summary.components?.[0].content ?? '', />uno</);
  await decide(back.card.id, 'confirm');
  assert.match((await read()) ?? '', />uno</);
  assert.ok(ctx);
});

test('la vista previa lleva el recurso versionado, sin red, y los de otro perfil no llegan', async () => {
  const { ctx, call } = await scene();
  const [logo] = ctx.workspace.profile('ana').resources.save([{ kind: 'imagen', name: 'foto.png', mime: 'image/png', bytes: PNG }]);
  const content = component('Foto.', `<img src="recurso:${logo.id}-v${logo.version}">`);

  const own = await call('POST', '/componentes/preview', { content, profile: 'ana' });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.ok(own.body.html.includes(`data:image/png;base64,${PNG.toString('base64')}`), 'paso: previsualizar; esperado: el recurso dentro de la página');
  assert.match(own.body.html, /Content-Security-Policy" content="default-src 'none'/);

  const other = await call('POST', '/componentes/preview', { content, profile: 'squai' });
  assert.equal(other.status, 404, 'paso: previsualizar con otro perfil; esperado: su recurso no llega');
});

test('lo retirado se encuentra y se abre con su historial para recuperarlo', async () => {
  const { ctx, results, say, cards, decide } = await scene();
  ctx.workspace.profile('squai').write('componentes', 'sello.html', component('Sello.', 'uno'), 'archivos');
  await decide((await cards(await say('Retíralo', ['proponer_cambio', change({ borrar: true })])))[0].id, 'confirm');
  await say('¿Qué retiré?', ['buscar', { texto: 'sello' }]);
  assert.match(results.at(-1) ?? '', /componentes\/sello\.html/);
  assert.match(results.at(-1) ?? '', /retirado/);
  await say('Ábrelo', ['abrir', { id: 'retirado:componentes/sello.html', desde: 0, numero: 1 }]);
  assert.match(results.at(-1) ?? '', /historial/);
  assert.match(results.at(-1) ?? '', />uno</);
});

test('no se propone un componente que cite un recurso ajeno o inexistente', async () => {
  const { ctx, results, say, cards } = await scene();
  const [logo] = ctx.workspace.profile('ana').resources.save([{ kind: 'imagen', name: 'foto.png', mime: 'image/png', bytes: PNG }]);
  const thread = await say('Usa la foto', ['proponer_cambio', change({ instruccion: component('Foto.', `<img src="recurso:${logo.id}-v1">`) })]);
  assert.deepEqual(await cards(thread), [], 'paso: pedir un componente con el recurso de otro perfil; esperado: sin tarjeta');
  assert.match(results.at(-1) ?? '', /Versión del recurso no encontrada en este perfil/);
});

test('el propio con nombre de uno General se retira y se recupera desde el chat sin tocar el General', async () => {
  const { ctx, results, call, say, cards, decide } = await scene();
  const general = () => ctx.workspace.files(null).read('componentes', 'sello.html') ?? '';
  const read = async () => (await call('GET', path)).body.content as string;
  const ask = async (text: string, fields: object) => (await cards(await say(text, ['proponer_cambio', change(fields)])))[0];
  ctx.workspace.profile('squai').write('componentes', 'sello.html', component('Sello de Squai.', 'propio'), 'archivos');
  ctx.workspace.files(null).write('componentes', 'sello.html', component('Sello común.', 'común'), 'archivos');
  const retired = 'retirado:componentes/sello.html';

  const out = await ask('Retira el sello', { borrar: true });
  assert.ok(out, results.at(-1) + ' paso: retirar el propio; esperado: una tarjeta por confirmar');
  await decide(out.id, 'confirm');
  assert.match(await read(), />común</, 'paso: retirado el propio; esperado: rige el General');

  await say('¿Qué retiré?', ['buscar', { texto: 'sello' }]);
  assert.ok((results.at(-1) ?? '').includes(retired), results.at(-1));
  await say('Ábrelo', ['abrir', { id: retired }]);
  const opened = JSON.parse(results.at(-1) ?? '');
  assert.deepEqual(opened.historial.map(({ numero }: { numero: number }) => numero), [1], 'paso: abrir lo retirado; esperado: su historial');
  await say('Ábrelo', ['abrir', { id: retired, numero: 1 }]);
  assert.match(results.at(-1) ?? '', />propio</);

  const back = await ask('Recupera mi sello', { archivo: retired, restaurar: 1 });
  assert.ok(back, results.at(-1) + ' paso: recuperar; esperado: una tarjeta por confirmar');
  assert.match(back.summary.detail, /Solo afecta a Squai/);
  assert.match(back.summary.detail, /Origen: componente retirado de Squai/);
  assert.match(back.summary.components?.[0].content ?? '', />propio</);
  assert.equal(back.summary.components?.[0].profile, 'squai');
  await decide(back.id, 'confirm');
  assert.match(await read(), />propio</);
  assert.equal(general(), component('Sello común.', 'común'), 'paso: recuperar el propio; esperado: el General intacto');
  assert.equal(ctx.workspace.files(null).versions('componentes', 'sello.html').length, 1);

  // Desde un perfil, el General sigue sin poder retirarse.
  await decide((await ask('Retíralo otra vez', { borrar: true })).id, 'confirm');
  assert.equal(await ask('Retira también el común', { borrar: true }), undefined);
  assert.match(results.at(-1) ?? '', /es General/);
});

test('lo retirado desde la Biblioteca se recupera desde el chat', async () => {
  const { results, call, say, cards, decide, ctx } = await scene();
  ctx.workspace.profile('squai').write('componentes', 'sello.html', component('Sello.', 'uno'), 'archivos');
  assert.equal((await call('DELETE', path)).status, 200);
  await say('¿Qué retiré?', ['buscar', { texto: 'sello' }]);
  assert.ok((results.at(-1) ?? '').includes('retirado:componentes/sello.html'), 'paso: retirar en la Biblioteca; esperado: queda en el historial como retirado');
  const back = (await cards(await say('Recupéralo', ['proponer_cambio', change({ restaurar: 1 })])))[0];
  assert.ok(back, results.at(-1) + ' paso: recuperar lo retirado en la Biblioteca; esperado: una tarjeta por confirmar');
  await decide(back.id, 'confirm');
  assert.match((await call('GET', path)).body.content, />uno</);
});
