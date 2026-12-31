/** Cómo se averigua con cada red si salió un envío cuya respuesta no llegó (#228): las redes de verdad, con sus APIs simuladas. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Channel } from '../src/server/domain.ts';
import { graphInstagram } from '../src/server/instagram.ts';
import { shareOnLinkedIn } from '../src/server/linkedin.ts';
import { NoAnswer, type Sent } from '../src/server/networks.ts';
import { setup } from './support.ts';

const AT = '2027-03-29T13:00:00.000Z';
const minute = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000);
const POST = { format: 'post' as const, caption: 'Hola', mediaUrls: ['https://a/1.jpg'], files: [] };
const channel = (network: Channel['network'], accountId: string): Channel => ({ id: 1, profile_id: 'squai', network, accountId, username: 'heysquai', avatar: '', token: 'tok', expiresAt: null });

type Answer = (path: string, init?: RequestInit) => Response | Promise<Response>;
/** Una red cuya API contesta `answer`. `calls`: lo que se le pidió. */
function api(answer: Answer) {
  const calls: string[] = [];
  const request = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    return answer(url.pathname, init);
  }) as typeof fetch;
  const { ctx } = setup(async () => assert.fail('No corresponde llamar a Claude'), { IG_GRAPH_URL: 'https://graph.test' });
  return { calls, instagram: graphInstagram({ ...ctx, fetch: request }), linkedin: shareOnLinkedIn({ ...ctx, fetch: request }) };
}
const down = () => {
  throw new TypeError('fetch failed');
};

test('Instagram: si se corta al publicar, se sabe con qué contenedor buscarlo', async () => {
  for (const [name, broken] of [['sin red', down], ['con un fallo de Meta', () => Response.json({ error: { message: 'Error inesperado', code: 100 } }, { status: 500 })], ['con un fallo pasajero que Meta responde como rechazo', () => Response.json({ error: { message: 'Servicio no disponible', code: 2, is_transient: true } }, { status: 400 })]] as const) {
    const refs: (string | null)[] = [];
    const { instagram } = api((path) => {
      if (path.endsWith('/media_publish')) return broken();
      return Response.json(path.endsWith('/media') ? { id: 'c1' } : { status_code: 'FINISHED' });
    });
    await assert.rejects(instagram.publish(channel('instagram', '99'), POST, (ref) => refs.push(ref)), NoAnswer, name);
    assert.deepEqual(refs, ['c1'], name);
  }
});

test('Instagram: un corte antes de pedir que se publique no deja nada por averiguar', async () => {
  const refs: (string | null)[] = [];
  await assert.rejects(api(down).instagram.publish(channel('instagram', '99'), POST, (ref) => refs.push(ref)));
  assert.deepEqual(refs, []);
});

test('Instagram: el contenedor dice si salió, y la publicación se reconoce por su hora y su texto', async () => {
  const sent: Sent = { at: AT, ref: 'c1', format: 'post', caption: 'Hola' };
  const posts = [
    { id: 'm3', caption: 'Otra', permalink: 'https://instagram.com/p/otra', timestamp: minute(1) },
    { id: 'm2', caption: 'Hola', permalink: 'https://instagram.com/p/esta', timestamp: minute(0) },
    { id: 'm1', caption: 'Hola', permalink: 'https://instagram.com/p/vieja', timestamp: minute(-600) },
  ];
  const look = async (status: string, about: Partial<Sent> = {}, list = posts) => {
    const { instagram, calls } = api((path) => Response.json(path.endsWith('/c1') ? { status_code: status } : { data: list }));
    const found = await instagram.find(channel('instagram', '99'), { ...sent, ...about });
    assert.ok(calls.every((call) => call.startsWith('GET ')), 'averiguar no publica nada');
    return found;
  };
  assert.deepEqual(await look('PUBLISHED'), { state: 'salio', id: 'm2', permalink: 'https://instagram.com/p/esta' });
  for (const status of ['FINISHED', 'ERROR', 'EXPIRED']) assert.deepEqual(await look(status), { state: 'no-salio' }, status);
  assert.equal(await look('IN_PROGRESS'), null, 'todavía se está publicando');
  assert.deepEqual(await look('PUBLISHED', {}, []), { state: 'salio', id: null, permalink: null }, 'sin encontrarla, igual salió');
  // Un envío de antes, sin contenedor: solo cuenta si aparece.
  assert.equal((await look('', { ref: null }))?.state, 'salio');
  assert.deepEqual(await look('', { ref: null, caption: 'Nada' }), { state: 'ilegible' });
});

test('Instagram: una story se busca entre las stories', async () => {
  const { instagram, calls } = api((path) => Response.json(path.endsWith('/c1') ? { status_code: 'PUBLISHED' } : { data: [{ id: 's1', permalink: 'https://instagram.com/stories/s1', timestamp: minute(0) }] }));
  assert.deepEqual(await instagram.find(channel('instagram', '99'), { at: AT, ref: 'c1', format: 'story', caption: '' }), { state: 'salio', id: 's1', permalink: 'https://instagram.com/stories/s1' });
  assert.ok(calls.includes('GET /99/stories'));
});

test('LinkedIn: si se corta al publicar no se sabe si salió, y un rechazo sí es un rechazo', async () => {
  const text = { format: 'texto' as const, caption: 'Hola', mediaUrls: [], files: [] };
  const page = channel('linkedin', 'urn:li:organization:42');
  const refs: (string | null)[] = [];
  await assert.rejects(api(down).linkedin.publish(page, text, (ref) => refs.push(ref)), NoAnswer);
  await assert.rejects(api(() => new Response('', { status: 503 })).linkedin.publish(page, text), NoAnswer);
  await assert.rejects(api(() => new Response('', { status: 201 })).linkedin.publish(page, text), NoAnswer, 'la aceptó sin decir cuál es');
  await assert.rejects(api(() => Response.json({ message: 'Texto muy largo' }, { status: 422 })).linkedin.publish(page, text), (error) => !(error instanceof NoAnswer));
  assert.deepEqual(refs, [null], 'un texto no lleva archivo con qué buscarlo');
});

test('LinkedIn: en una página se reconoce por su archivo o su texto; un perfil personal no se puede leer', async () => {
  const sent: Sent = { at: AT, ref: 'urn:li:image:1', format: 'post', caption: 'Hola (a todos)' };
  const published = (id: string, more: object) => ({ id: `urn:li:share:${id}`, publishedAt: minute(0).getTime(), commentary: 'Otra', ...more });
  const look = (elements: object[], about: Partial<Sent> = {}, account = 'urn:li:organization:42') =>
    api(() => Response.json({ elements })).linkedin.find(channel('linkedin', account), { ...sent, ...about });
  const out = (id: string) => ({ state: 'salio', id: `urn:li:share:${id}`, permalink: `https://www.linkedin.com/feed/update/urn:li:share:${id}/` });
  assert.deepEqual(await look([published('1', {}), published('2', { content: { media: { id: 'urn:li:image:1' } } })]), out('2'));
  assert.deepEqual(await look([published('3', { commentary: 'Hola \\(a todos\\)' })], { ref: null, format: 'texto' }), out('3'));
  assert.deepEqual(await look([published('4', { publishedAt: minute(-600).getTime(), commentary: 'Hola (a todos)' })]), { state: 'no-salio' }, 'lo de antes no cuenta');
  assert.deepEqual(await look([published('5', {})]), { state: 'ilegible' }, 'salió algo que no se reconoce');

  const { linkedin, calls } = api(down);
  assert.deepEqual(await linkedin.find(channel('linkedin', 'abc123'), sent), { state: 'ilegible' });
  assert.deepEqual(calls, []);
  assert.deepEqual(await api(() => Response.json({ message: 'Sin permiso' }, { status: 403 })).linkedin.find(channel('linkedin', 'urn:li:organization:42'), sent), { state: 'ilegible' });
});
