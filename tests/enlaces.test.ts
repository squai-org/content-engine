// Los enlaces que envía la persona: se leen sus páginas como información, y solo esas (#216).
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import type { Message } from '../src/server/domain.ts';
import { pageReader, pageText, publicAddress, sentLink, youtubeVideo } from '../src/server/links.ts';

async function site(t: TestContext, answer: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(answer);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const open = pageReader(() => true);
const html = (body: string) => `<!doctype html><html><head><title>Estudio &amp; datos</title><style>p{}</style></head><body>${body}</body></html>`;

test('de una página queda lo que se lee: su título y sus párrafos, sin código', async (t) => {
  const base = await site(t, (_, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip' });
    response.end(gzipSync(html('<script>robar()</script><!-- oculto --><h1>Inventario</h1><p>El 40&nbsp;% cuenta <b>a mano</b>.</p><ul><li>Uno</li><li>Dos</li></ul>')));
  });
  const page = await open(`${base}/estudio`);
  assert.deepEqual([page.title, page.text.split('\n').filter(Boolean)], ['Estudio & datos', ['Inventario', 'El 40 % cuenta a mano.', 'Uno', 'Dos']]);
});

test('una página en otra codificación o detrás de una redirección también se lee', async (t) => {
  const base = await site(t, (request, response) => {
    if (request.url === '/corto') return void response.writeHead(302, { location: '/final' }).end();
    response.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1' });
    response.end(Buffer.from(html('<p>Año nuevo</p>'), 'latin1'));
  });
  const page = await open(`${base}/corto`);
  assert.deepEqual([page.url, page.text], [`${base}/final`, 'Año nuevo']);
});

test('lo que no se puede leer dice por qué', async (t) => {
  const answers: Record<string, [number, Record<string, string>, string]> = {
    '/privada': [401, {}, ''], '/nada': [404, {}, ''], '/pdf': [200, { 'content-type': 'application/pdf' }, '%PDF'],
    '/vacia': [200, { 'content-type': 'text/html' }, html('<div id="app"></div><script>app()</script>')],
    '/bucle': [302, { location: '/bucle' }, ''], '/enorme': [200, { 'content-type': 'text/plain' }, 'x'.repeat(4 * 1024 * 1024)],
  };
  const base = await site(t, (request, response) => {
    const [status, headers, body] = answers[request.url as string];
    response.writeHead(status, headers).end(body);
  });
  for (const [path, reason] of [
    ['/privada', /iniciar sesión/], ['/nada', /no existe/], ['/pdf', /PDF.*archivo/], ['/vacia', /sin un navegador/], ['/bucle', /demasiadas veces/], ['/enorme', /demasiado grande/],
  ] as const) await assert.rejects(open(base + path), reason, path);
  await assert.rejects(open('http://127.0.0.1:1/'), /No se pudo abrir/);
});

test('un enlace no alcanza esta máquina ni su red, tampoco por un nombre o una redirección', async (t) => {
  let reached = 0;
  const base = await site(t, (_, response) => { reached += 1; response.writeHead(200, { 'content-type': 'text/html' }).end(html('<p>Secreto</p>')); });
  const { port } = new URL(base);
  const real = pageReader();
  for (const address of [base, `http://localhost:${port}/`, `http://[::1]:${port}/`, `http://[::ffff:127.0.0.1]:${port}/`, `http://2130706433:${port}/`, 'http://169.254.169.254/latest/meta-data/']) {
    await assert.rejects(real(address), /no es de una página pública/, address);
  }
  // La primera página es pública y manda a la red interna.
  const first = await site(t, (_, response) => response.writeHead(302, { location: `http://[::1]:${port}/` }).end());
  await assert.rejects(pageReader((address) => address === '127.0.0.1')(first), /no es de una página pública/);
  assert.equal(reached, 0);
  for (const address of ['10.1.2.3', '172.16.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', 'fe80::1', 'fd00::1', '2002:7f00:1::', '64:ff9b::7f00:1']) assert.equal(publicAddress(address), false, address);
  for (const address of ['1.1.1.1', '2606:4700:4700::1111']) assert.equal(publicAddress(address), true, address);
});

test('de un video de YouTube llega su ficha oficial, y dice que no trae lo que se ve ni lo que se dice', async (t) => {
  const asked: (string | undefined)[] = [];
  const base = await site(t, (request, response) => {
    asked.push(request.url);
    if (request.url?.includes('PRIVADO')) return void response.writeHead(403).end('Forbidden');
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ title: 'Cómo contar inventario', author_name: 'Canal Uno' }));
  });
  const read = pageReader(() => true, `${base}/oembed`);
  const page = await read('https://youtu.be/jNQXAC9IVRw?t=12');
  assert.deepEqual([page.url, page.title], ['https://www.youtube.com/watch?v=jNQXAC9IVRw', 'Cómo contar inventario']);
  assert.match(page.text, /Canal: Canal Uno\n.*no incluye lo que se ve ni lo que se dice/);
  assert.deepEqual(asked, [`/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=jNQXAC9IVRw')}`], 'no se baja la página ni el video');
  await assert.rejects(read('https://www.youtube.com/watch?v=PRIVADO1234'), /puede ser privado/);
  // Con la comprobación de producción, la ficha tampoco alcanza la red del servidor.
  await assert.rejects(pageReader(publicAddress, `${base}/oembed`)('https://youtu.be/jNQXAC9IVRw'));
  const id = (address: string) => youtubeVideo(new URL(address));
  for (const address of ['https://www.youtube.com/watch?v=jNQXAC9IVRw&list=x', 'https://m.youtube.com/shorts/jNQXAC9IVRw', 'https://youtube.com/live/jNQXAC9IVRw?si=a']) assert.equal(id(address), 'jNQXAC9IVRw', address);
  for (const address of ['https://www.youtube.com/@squai', 'https://youtube.com.malo.test/watch?v=jNQXAC9IVRw', 'https://ejemplo.test/watch?v=jNQXAC9IVRw']) assert.equal(id(address), null, address);
});

test('una página hecha para trabar el servidor se procesa igual de rápido', () => {
  const started = performance.now();
  for (const piece of ['<', '<title', '<p', '<script', '<!--', '&', '</td']) pageText(piece.repeat(Math.floor((3 * 1024 * 1024) / piece.length)));
  assert.ok(performance.now() - started < 5_000);
});

test('una página que no cierra su cabecera también se lee', () => {
  assert.deepEqual(pageText('<!doctype html><head><title>Título</title><style>p{}</style><body><p>Hola</p>'), { title: 'Título', text: 'Hola' });
});

test('se reconoce el enlace como lo escribió la persona, con lo que lo rodea', () => {
  const url = 'https://x.test/a';
  const sent = (text: string, asked = url) => sentLink([{ author: 'persona', text, attachments: [] }] as unknown as Message[], asked);
  for (const text of [`“${url}”`, `‘${url}’`, `**${url}**`, `_${url}_`, `(${url}).`, `${url}—dijo`, `${url},https://x.test/b`, `[mira](${url})`, 'x.test/a', `${url}/`]) {
    assert.match(sent(text), /^https:\/\/x\.test\/a\/?$/, text);
  }
  assert.equal(sent('http://x.test/a', url), 'http://x.test/a', 'se abre como la envió');
  for (const text of ['juan.perez@x.test/a', 'https://x.test/a/b', 'https://x.test/a?b=1']) assert.throws(() => sent(text), /Solo se abren/, text);
});
