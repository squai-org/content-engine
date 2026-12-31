/**
 * La tarjeta única de una publicación (#231): escribir sus textos, proponerla y confirmarla son una sola tarjeta que cambia
 * de estado. Se arma con lo que entrega la API del hilo, así que aquí se recorre con ella, sin navegador.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { joinPublications, openProposal, type PublicationCard, shortDate, spokenNetworks, standing, writingNotes } from '../src/web/publicaciones.ts';
import { JPG, kept, scene as thread, to, TOMORROW, written } from './archivo-terminado-escena.ts';
import { seeing } from './support.ts';

async function scene() {
  const env = await thread();
  const messages = async () => ((await env.api('GET', `profiles/squai/conversations/${env.thread()}`)) as ConversationView).messages;
  /** Las tarjetas del hilo como se ven, con el lugar de cada una. */
  const shown = async () => [...joinPublications(await messages()).values()].flatMap((cards, place) => cards.map((card) => ({ card, place })));
  const card = async () => {
    const all = await shown();
    assert.deepEqual(all.map(({ card: { type } }) => type), ['publicacion'], 'una sola tarjeta');
    return all[0].card as PublicationCard;
  };
  const state = async () => {
    const now = standing(await card(), env.ctx.now().toISOString());
    return [now.step, now.badge[0], now.lines];
  };
  return { ...env, messages, shown, card, state };
}

test('una publicación con texto por escribir es una sola tarjeta de principio a fin', async () => {
  const { attach, say, card, state, shown, messages, open, work, decide, ctx } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('instagram', 'El mío'), written('linkedin')] }, [file]);
  assert.deepEqual((await state()).slice(0, 2), ['trabajando', 'En cola']);
  const first = await card();
  assert.deepEqual([first.title, spokenNetworks(first), shortDate(first)], ['Taller', 'Instagram y LinkedIn', 'mar, 30 mar, 16:00'], 'la fecha que se pidió se ve desde el principio');
  assert.equal(first.image, ctx.store.getItem(pieza)?.assets[0], 'lleva su imagen');
  assert.equal(openProposal(await messages(), pieza), null, 'mientras se escribe no hay nada que confirmar');

  await work();
  assert.deepEqual(await state(), ['confirmar', 'Por confirmar', []], 'cómo se escribió no va en la tarjeta');
  assert.deepEqual([...writingNotes(await messages()).values()].flat().length, 1, 'va con lo que hizo la IA');
  assert.equal((await card()).id, first.id, 'es la misma tarjeta');
  const offer = openProposal(await messages(), pieza);
  assert.deepEqual([offer?.id, offer?.summary.output?.destinations.map(({ copy }) => copy)], [(await open())[0].id, ['El mío', 'Generado 1']], 'el panel recibe todos los textos de lo que se confirma');

  await decide(offer!.id);
  assert.deepEqual(await state(), ['abrir', 'Programada', []]);
  assert.equal(openProposal(await messages(), pieza), null);
  assert.equal(shortDate(await card()), 'mar, 30 mar, 16:00');

  await lifecycle.remove(ctx, pieza);
  assert.deepEqual(await state(), ['quieta', 'Eliminada', ['Se eliminó y no se va a publicar.']]);
  const { title, image } = await card();
  assert.deepEqual([title, image, (await shown()).length], ['Taller', null, 1], 'conserva su nombre, ya sin imagen');
});

test('si se vuelve a hablar de ella, la tarjeta pasa a ese mensaje y no se repite', async () => {
  const { attach, say, shown, card, state, open, decide } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('linkedin', 'Uno')] }, [file]);
  const [{ place }] = await shown();
  await say({ pieza, destinos: [to('linkedin', 'Dos')] });
  const [moved, ...others] = await shown();
  assert.deepEqual([moved.place > place, others], [true, []]);
  assert.equal((await card()).proposal?.summary.output?.destinations[0].copy, 'Dos');
  await decide((await open())[0].id, 'discard');
  assert.deepEqual((await state()).slice(0, 2), ['abrir', 'Descartada']);
});

test('dos publicaciones son dos tarjetas', async () => {
  const { attach, say, shown } = await scene();
  for (const [name, title] of [['uno.jpg', 'Uno'], ['dos.jpg', 'Dos']]) {
    const file = await attach(name, JPG);
    await say({ adjunto: file, titulo: title, cuando: TOMORROW, destinos: [to('linkedin', title)] }, [file]);
  }
  assert.deepEqual((await shown()).map(({ card }) => card.type === 'publicacion' && card.title), ['Uno', 'Dos']);
});

test('si falla o se detiene se reintenta, y si falta un dato lo pregunta', async () => {
  const { attach, say, state, card, work, writes, api } = await scene();
  const file = await attach('final.jpg', JPG);
  const answer = writes.answer;
  writes.answer = () => ({ copy: '', first_comment: '', motivo: '', aclaracion: '¿Cuánto cuesta el taller?', fuentes: [] });
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [written('linkedin')] }, [file]);
  await work();
  assert.deepEqual(await state(), ['quieta', 'Falta un dato', ['¿Cuánto cuesta el taller?', 'Responde en el chat para seguir.']]);
  writes.answer = answer;
  await say({ pieza, destinos: [written('linkedin', { indicacion: 'Cuesta 20 dólares' })] });
  const [{ id }] = standing(await card()).over;
  await api('POST', `profiles/squai/assignments/${id}/cancel`);
  assert.deepEqual((await state()).slice(0, 2), ['reintentar', 'Detenida']);
  await api('POST', `profiles/squai/assignments/${id}/retry`);
  await work();
  assert.deepEqual((await state()).slice(0, 2), ['confirmar', 'Por confirmar']);
});

test('si la pieza cambia por otro lado, la tarjeta deja de ofrecer lo que ya no saldría', async () => {
  const { ctx, attach, say, state, api, messages, decide, open, work } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: TOMORROW, destinos: [to('linkedin', 'Uno')] }, [file]);
  await api('PATCH', `items/${pieza}/publications/squai/linkedin`, seeing(ctx, pieza, 'squai/linkedin', { copy: 'Otro' }));
  assert.deepEqual((await state()).slice(0, 2), ['abrir', 'Desactualizada']);
  assert.equal(openProposal(await messages(), pieza), null);

  await say({ pieza, destinos: [kept('linkedin')], cuando: TOMORROW });
  await decide((await open())[0].id);
  // Corregir el texto de algo programado retira su aprobación: vuelve a la misma tarjeta.
  await say({ pieza, canal: 'squai/linkedin', version: 0, pedido: 'Más corto' }, [], 'corregir_texto');
  assert.deepEqual((await state())[0], 'trabajando');
  await work();
  assert.deepEqual((await state()).slice(0, 2), ['confirmar', 'Por confirmar']);
});

test('lo confirmado para una hora que ya pasó no promete que no salió', async () => {
  const { attach, say, open, decide, state, tick, ctx } = await scene();
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: 'ahora', destinos: [to('linkedin', 'Uno')] }, [file]);
  assert.deepEqual((await state()).slice(0, 2), ['confirmar', 'Por confirmar']);
  await decide((await open())[0].id);
  await tick();
  assert.deepEqual((await state()).slice(0, 2), ['abrir', 'Publicada']);
  await lifecycle.remove(ctx, pieza);
  assert.deepEqual((await state())[2], ['La pieza ya no está en este perfil.']);
});
