/**
 * Publicar y recuperar un envío que falló (#228), de principio a fin: se pide en el hilo, sale a redes simuladas y se
 * recupera por la API que usan el hilo y el detalle. En cada paso se compara lo que ve la persona en los dos sitios y qué
 * archivo recibió cada cuenta.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { ItemChannel, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { JPG, scene as thread, to } from './archivo-terminado-escena.ts';
import { linkedinAccount } from './support.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const INSTAGRAM = 'https://instagram.com/p/x';
const LINKEDIN = 'https://www.linkedin.com/feed/update/urn:li:share:1/';

/** Una imagen confirmada en el hilo para salir ya en el Instagram y el LinkedIn de Squai. Todavía no salió. */
async function scene() {
  const env = await thread();
  const { attach, say, open, decide, api, call, cards, tick, clock, ctx, instagram, linkedin } = env;
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: 'ahora', destinos: [to('instagram', 'Para Instagram'), to('linkedin', 'Para LinkedIn')] }, [file]);
  assert.equal((await decide((await open())[0].id)).status, 200);

  const detail = async () => (await api('GET', `items/${pieza}`)) as ItemView;
  /** Cómo está cada destino, igual en el hilo y en el detalle: su estado, su enlace, por qué no salió y qué se puede hacer. */
  const seen = async () => {
    const inDetail = (await detail()).active_channels;
    const inThread = (await cards()).at(-1)?.piece?.channels;
    assert.deepEqual(inThread, inDetail, 'el hilo y el detalle dicen lo mismo');
    return Object.fromEntries(inDetail.map(({ network, status, permalink, reason, recovery }: ItemChannel) => [network, { status, permalink, reason, recovery }]));
  };
  const path = (network: string) => `items/${pieza}/publications/squai/${network}`;
  /** Qué recibió cada cuenta: sus bytes y su texto, una vez por envío. */
  const received = () => {
    const of = ({ published }: typeof instagram | typeof linkedin) => published.map(({ files, caption }) => [readFileSync(files[0]).equals(JPG), caption]);
    return { instagram: of(instagram), linkedin: of(linkedin) };
  };
  const later = async (ms: number) => {
    clock.advance(ms);
    await tick();
  };
  return { ...env, pieza, detail, seen, received, later, path, retry: (network: string) => call('POST', `${path(network)}/retry`), check: (network: string) => call('POST', `${path(network)}/check`), say: (network: string, sent: boolean) => call('POST', `${path(network)}/outcome`, { sent }), ctx };
}

const OUT = { status: 'publicada', reason: null, recovery: null };
const ONCE = { instagram: [[true, 'Para Instagram']], linkedin: [[true, 'Para LinkedIn']] };

test('éxito parcial: cada destino dice cómo quedó, y reintentar manda solo el que falta con el archivo aprobado', async () => {
  const { tick, seen, received, retry, linkedin, detail } = await scene();
  linkedin.failure = 'LinkedIn: la imagen no se pudo leer.';
  await tick();
  assert.deepEqual(await seen(), {
    instagram: { ...OUT, permalink: INSTAGRAM },
    linkedin: { status: 'error', permalink: null, reason: 'LinkedIn: la imagen no se pudo leer.', recovery: 'reintentar' },
  });
  assert.equal((await retry('instagram')).status, 409, 'lo que salió no se repite');

  linkedin.failure = null;
  // Dos toques, o dos pestañas: el segundo no cambia nada.
  assert.deepEqual([(await retry('linkedin')).status, (await retry('linkedin')).status], [200, 200]);
  await tick();
  await tick();
  assert.deepEqual(received(), ONCE);
  assert.deepEqual(await seen(), { instagram: { ...OUT, permalink: INSTAGRAM }, linkedin: { ...OUT, permalink: LINKEDIN } });
  assert.equal((await detail()).status, 'publicada');
});

test('la respuesta se perdió pero sí salió: se averigua en la red y nunca se manda otra vez', async () => {
  const { tick, seen, received, retry, instagram, detail } = await scene();
  instagram.cut.squai = 'salio';
  await tick();
  const [{ status, reason, recovery }, linkedin] = Object.values(await seen());
  assert.deepEqual([status, recovery, linkedin.status], ['por-comprobar', 'comprobar', 'publicada']);
  assert.match(reason ?? '', /^Instagram no respondió\. .*se comprueba en Instagram/);
  assert.equal((await retry('instagram')).status, 409, 'mientras no se sepa, no se reintenta');

  await tick();
  assert.deepEqual(await seen(), { instagram: { ...OUT, permalink: INSTAGRAM }, linkedin: { ...OUT, permalink: LINKEDIN } });
  assert.deepEqual([received(), (await detail()).status], [ONCE, 'publicada']);
});

test('la respuesta se perdió y no salió: solo entonces se puede reintentar, y sale una vez', async () => {
  const { tick, later, seen, received, retry, instagram } = await scene();
  instagram.cut.squai = 'no-salio';
  await tick();
  await tick();
  assert.equal((await seen()).instagram.status, 'por-comprobar', 'recién enviada todavía puede aparecer');
  await later(3 * MINUTE);
  const { status, reason, recovery } = (await seen()).instagram;
  assert.deepEqual([status, recovery], ['error', 'reintentar']);
  assert.match(reason ?? '', /no salió/i);

  instagram.cut = {};
  await retry('instagram');
  await tick();
  assert.deepEqual(received(), ONCE);
});
