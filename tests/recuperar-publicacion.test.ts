/**
 * Publicar y recuperar un envío que falló (#228), de principio a fin: se pide en el hilo, sale a redes simuladas y se
 * recupera por la API que usan el hilo y el detalle. En cada paso se compara lo que ve la persona en los dos sitios y qué
 * archivo recibió cada cuenta.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { ConversationView, ItemChannel, ItemView } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { nextStep } from '../src/web/envios.ts';
import { joinCards, type PublicationCard, standing } from '../src/web/publicaciones.ts';
import { JPG, scene as thread, to } from './archivo-terminado-escena.ts';
import { linkedinAccount, login } from './support.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const INSTAGRAM = 'https://instagram.com/p/x';
const LINKEDIN = 'https://www.linkedin.com/feed/update/urn:li:share:1/';

/** Una imagen confirmada en el hilo para salir ya en el Instagram y el LinkedIn de Squai, y con `more` también en otros canales. Todavía no salió. */
async function scene(more: string[] = []) {
  const env = await thread();
  env.ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  env.ctx.store.saveChannel('ana', 'instagram', { accountId: '2', username: 'ana.funda', avatar: '', token: 'tok-2', expiresAt: null });
  const { attach, say, open, decide, api, call, cards, tick, clock, instagram, linkedin } = env;
  const file = await attach('final.jpg', JPG);
  const { pieza } = await say({ adjunto: file, cuando: 'ahora', destinos: [to('instagram', 'Para Instagram'), to('linkedin', 'Para LinkedIn'), ...more.map((channel) => to(channel, `Para ${channel}`))] }, [file]);
  assert.equal((await decide((await open())[0].id)).status, 200);

  const detail = async () => (await api('GET', `items/${pieza}`)) as ItemView;
  /** Cómo está cada destino, igual en el hilo y en el detalle: su estado, su enlace, por qué no salió y qué se puede hacer. */
  const seen = async () => {
    const inDetail = (await detail()).active_channels;
    const inThread = (await cards()).at(-1)?.piece?.channels;
    assert.deepEqual(inThread, inDetail, 'el hilo y el detalle dicen lo mismo');
    return Object.fromEntries(inDetail.map(({ profile_id, network, status, permalink, reason, recovery }: ItemChannel) => [profile_id === 'squai' ? network : `${profile_id}/${network}`, { status, permalink, reason, recovery }]));
  };
  /** Lo que muestra la única tarjeta de la publicación: en qué va y el botón con que se recupera. */
  const card = async () => {
    const { messages } = (await api('GET', `profiles/squai/conversations/${env.thread()}`)) as ConversationView;
    const [shown, ...others] = [...joinCards(messages).values()].flat() as PublicationCard[];
    assert.deepEqual([shown.type, others], ['publicacion', []]);
    return [standing(shown, clock.current.toISOString()).badge[0], nextStep(shown.piece?.channels ?? [])?.label ?? null];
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
  return {
    ...env, pieza, detail, seen, card, received, later, path,
    retry: (network: string) => call('POST', `${path(network)}/retry`),
    check: (network: string) => call('POST', `${path(network)}/check`),
    outcome: (network: string, sent: boolean) => call('POST', `${path(network)}/outcome`, { sent }),
  };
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

test('la respuesta tarda y la página se recarga: pedirlo otra vez no manda nada nuevo, y el resultado llega a los dos sitios', async () => {
  const { tick, seen, received, retry, instagram, ctx } = await scene();
  const { publish } = instagram;
  let answer = () => {};
  const waiting = new Promise<void>((resolve) => (answer = resolve));
  ctx.networks.instagram.publish = async (...sent) => {
    const result = await publish(...sent);
    await waiting;
    return result;
  };
  const going = tick();
  assert.equal((await seen()).instagram.status, 'publicando');
  assert.equal((await retry('instagram')).status, 200);
  await tick();
  assert.equal(received().instagram.length, 1);
  answer();
  await going;
  assert.deepEqual(await seen(), { instagram: { ...OUT, permalink: INSTAGRAM }, linkedin: { ...OUT, permalink: LINKEDIN } });
  assert.deepEqual(received(), ONCE);
});

test('un reinicio a mitad del envío: lo que no se alcanzó a pedir no salió, y lo que se pidió se averigua', async () => {
  for (const asked of [false, true]) {
    const { tick, seen, received, retry, instagram, ctx } = await scene();
    const { publish } = instagram;
    // El servidor se detiene y nunca oye la respuesta.
    ctx.networks.instagram.publish = async (...sent) => {
      if (asked) await publish(...sent);
      return new Promise(() => {});
    };
    void tick();
    await new Promise((resolve) => setTimeout(resolve, 20));
    ctx.networks.instagram.publish = publish;
    lifecycle.recover(ctx);
    assert.deepEqual([(await seen()).instagram.status, (await seen()).instagram.recovery], asked ? ['por-comprobar', 'comprobar'] : ['error', 'reintentar']);
    if (!asked) assert.equal((await retry('instagram')).status, 200);
    await tick();
    assert.deepEqual(received().instagram, ONCE.instagram);
    assert.equal((await seen()).instagram.status, 'publicada');
  }
});

test('si la red no deja comprobarlo, lo dice la persona, y solo si no salió se puede reintentar', async () => {
  for (const sent of [true, false]) {
    const { tick, later, seen, received, retry, check, outcome, linkedin, detail } = await scene();
    linkedin.cut.squai = sent ? 'salio' : 'no-salio';
    linkedin.readable = false;
    await tick();
    assert.equal((await outcome('linkedin', sent)).status, 409, 'primero se le pregunta a la red');
    assert.equal((await check('linkedin')).status, 200);
    // Recién enviada todavía puede aparecer: que no se vea en la cuenta no quiere decir nada.
    assert.equal((await seen()).linkedin.recovery, null);
    assert.equal((await outcome('linkedin', sent)).status, 409);
    await later(3 * MINUTE);
    assert.equal((await seen()).linkedin.recovery, 'decidir');
    assert.match((await seen()).linkedin.reason ?? '', /aquí no se puede comprobar/);
    assert.equal((await retry('linkedin')).status, 409);

    assert.deepEqual([(await outcome('linkedin', sent)).status, (await outcome('linkedin', sent)).status], [200, 200]);
    if (sent) assert.deepEqual((await seen()).linkedin, { ...OUT, permalink: null }, 'salió, sin enlace que mostrar');
    else {
      assert.equal((await seen()).linkedin.recovery, 'reintentar');
      linkedin.cut = {};
      await retry('linkedin');
      await tick();
    }
    assert.deepEqual([received(), (await detail()).status], [ONCE, 'publicada']);
  }
});

test('cancelar: se quita el destino que falló; el que pudo haber salido no se puede quitar ni mandar otra vez al aprobar', async () => {
  const { tick, seen, received, api, call, path, pieza, instagram, linkedin, detail, later, clock } = await scene();
  instagram.cut.squai = 'salio';
  linkedin.failure = 'LinkedIn: la imagen no se pudo leer.';
  await tick();
  assert.equal((await call('DELETE', path('instagram'))).status, 409);
  // La persona la devuelve a revisión y la aprueba otra vez: lo que no se sabe si salió sigue esperando respuesta.
  await api('PATCH', `items/${pieza}`, { status: 'revision' });
  await api('PATCH', `items/${pieza}`, { status: 'aprobada', scheduled_at: new Date(clock.current.getTime() + MINUTE).toISOString() });
  assert.equal((await seen()).instagram.status, 'por-comprobar');
  assert.equal((await call('DELETE', path('linkedin'))).status, 200);
  await later(4 * MINUTE);
  await tick();
  assert.deepEqual(await seen(), { instagram: { ...OUT, permalink: INSTAGRAM } });
  assert.deepEqual(received(), { ...ONCE, linkedin: [] });
  assert.equal((await detail()).status, 'publicada');
});

test('la tarjeta del hilo dice en qué va el envío y ofrece un solo paso a la vez', async () => {
  const { tick, card, retry, instagram, linkedin } = await scene();
  assert.deepEqual(await card(), ['Programada', null]);
  linkedin.revoked.push('squai');
  instagram.failure = 'Instagram: la imagen no se pudo leer.';
  await tick();
  assert.deepEqual(await card(), ['Error', 'Reconectar LinkedIn']);
  instagram.failure = null;
  await retry('instagram');
  await tick();
  assert.deepEqual(await card(), ['Espera reconexión', 'Reconectar LinkedIn']);
});

test('lo que no se sabe si salió se dice así en la tarjeta, con cómo averiguarlo', async () => {
  const { tick, later, card, check, linkedin } = await scene();
  linkedin.cut.squai = 'no-salio';
  linkedin.readable = false;
  await tick();
  assert.deepEqual(await card(), ['Por comprobar', 'Comprobar LinkedIn']);
  await check('linkedin');
  assert.deepEqual(await card(), ['Por comprobar', null]);
  await later(3 * MINUTE);
  assert.deepEqual(await card(), ['Por comprobar', 'Indicar si salió en LinkedIn']);
});

test('comprobar muchas veces no adelanta que se pueda reintentar', async () => {
  const { tick, seen, check, outcome, retry, instagram } = await scene();
  instagram.cut.squai = 'no-salio';
  await tick();
  for (let times = 0; times < 8; times += 1) assert.equal((await check('instagram')).status, 200);
  assert.equal((await seen()).instagram.recovery, 'comprobar');
  assert.deepEqual([(await outcome('instagram', false)).status, (await retry('instagram')).status], [409, 409]);
});

test('no se sabe si salió y la cuenta se desconectó: se puede reconectar, y si pasa el tiempo lo dice la persona', async () => {
  const { tick, seen, outcome, later, call, instagram } = await scene();
  instagram.cut.squai = 'salio';
  await tick();
  assert.equal((await call('DELETE', 'profiles/squai/channels/instagram')).status, 200);
  assert.equal((await seen()).instagram.recovery, 'reconectar');
  await later(3 * 60 * MINUTE);
  assert.equal((await seen()).instagram.recovery, 'decidir');
  assert.equal((await outcome('instagram', true)).status, 200);
  assert.equal((await seen()).instagram.status, 'publicada');
});

test('un destino que no salió no deja encerrado al que esperaba su cuenta', async () => {
  const { tick, seen, retry, received, instagram, linkedin, ctx } = await scene();
  instagram.failure = 'Instagram: la imagen no se pudo leer.';
  linkedin.revoked.push('squai');
  await tick();
  assert.deepEqual(Object.values(await seen()).map(({ recovery }) => recovery), ['reintentar', 'reconectar']);
  linkedin.revoked = [];
  ctx.store.saveChannel('squai', 'linkedin', linkedinAccount(ctx.now()));
  await tick();
  assert.equal((await seen()).linkedin.recovery, 'reintentar');
  assert.equal((await retry('linkedin')).status, 200);
  await tick();
  assert.deepEqual(received(), { instagram: [], linkedin: ONCE.linkedin });
  const { status, recovery } = (await seen()).instagram;
  assert.deepEqual([status, recovery], ['error', 'reintentar']);
});

test('borrar la pieza mientras se sube el archivo cancela ese envío', async () => {
  const { call, pieza, received, instagram, ctx, tick } = await scene();
  const { publish } = instagram;
  ctx.networks.instagram.publish = async (channel, publication, sending) => {
    assert.equal((await call('DELETE', `items/${pieza}`)).status, 200);
    return publish(channel, publication, sending);
  };
  await tick();
  assert.deepEqual(received(), { instagram: [], linkedin: [] });
});

test('un envío vencido no se reintenta: hay que programarlo otra vez', async () => {
  const { tick, later, seen, received, retry, pieza, api, linkedin, clock } = await scene();
  linkedin.failure = 'LinkedIn: la imagen no se pudo leer.';
  await tick();
  linkedin.failure = null;
  await later(2 * DAY);
  assert.equal((await seen()).linkedin.recovery, 'programar');
  assert.equal((await retry('linkedin')).status, 409);
  await api('PATCH', `items/${pieza}`, { status: 'aprobada', scheduled_at: new Date(clock.current.getTime() + MINUTE).toISOString() });
  await later(2 * MINUTE);
  assert.deepEqual(received(), ONCE);
});

test('la cuenta perdió el acceso: se autoriza desde la pieza, se vuelve a ella y sale con esa misma cuenta', async () => {
  const { tick, seen, received, api, app, pieza, linkedin, ctx, detail } = await scene(['ana/instagram']);
  linkedin.revoked.push('squai');
  await tick();
  const waiting = await seen();
  assert.deepEqual([waiting.linkedin.status, waiting.linkedin.recovery, waiting['ana/instagram'].status], ['esperando-reconexion', 'reconectar', 'publicada']);

  const place = `?vista=chat&perfil=squai&pieza=${pieza}`;
  ctx.networks.linkedin.authorizeUrl = (state) => `https://linkedin.test/?state=${state}`;
  /** Sale a LinkedIn desde la pieza y vuelve; devuelve a dónde. */
  const leave = async (query: Record<string, string>) => {
    const session = await login(app);
    const started = await app.request('/api/profiles/squai/channels/linkedin/reconnect', { method: 'POST', headers: { cookie: session }, body: JSON.stringify({ back: place }) });
    const state = new URL(((await started.json()) as { url: string }).url).searchParams.get('state') ?? '';
    const back = await app.request(`/api/connections/linkedin/callback?${new URLSearchParams({ state, ...query })}`, { headers: { cookie: `${session}; ${(started.headers.get('set-cookie') ?? '').split(';')[0]}` } });
    return back.headers.get('location');
  };
  assert.equal(await leave({ error: 'user_cancelled_login' }), `/${place}`);
  assert.match((await seen()).linkedin.reason ?? '', /Se canceló la autorización en LinkedIn\./);

  // Autorizó otra cuenta: lo pendiente se aprobó para la de antes, y no se cambia sin que lo decida.
  const { connect } = linkedin;
  ctx.networks.linkedin.connect = async () => [{ ...linkedinAccount(ctx.now()), accountId: 'otra', username: 'Otra' }];
  assert.equal(await leave({ code: 'x' }), `/${place}`);
  assert.match((await seen()).linkedin.reason ?? '', /Se autorizó otra cuenta/);
  await tick();
  assert.deepEqual(received().linkedin, []);

  ctx.networks.linkedin.connect = connect;
  linkedin.revoked = [];
  assert.equal(await leave({ code: 'x' }), `/${place}`);
  await tick();
  await tick();
  assert.deepEqual((await seen()).linkedin, { ...OUT, permalink: LINKEDIN });
  assert.deepEqual(received(), { ...ONCE, instagram: [...ONCE.instagram, [true, 'Para ana/instagram']] });
  assert.equal((await detail()).status, 'publicada');
  await assert.rejects(api('POST', 'profiles/squai/channels/linkedin/reconnect', { back: 'https://otro.sitio' }), /400/);
});
