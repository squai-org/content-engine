/** La salida a internet de Claude y su consola: llega a lo público y a nada de la red del servidor. */
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { test, type TestContext } from 'node:test';
import { openProxy } from '../src/server/public-proxy.ts';

/** Un sitio de esta máquina y una salida que admite esas direcciones. */
async function scene(t: TestContext, allowed?: (address: string) => boolean) {
  const site = createServer((incoming, response) => response.end(`${incoming.method} ${incoming.url}`));
  await new Promise<void>((ready) => site.listen(0, '0.0.0.0', ready));
  const proxy = await openProxy(allowed);
  t.after(() => { proxy.close(); site.close(); });
  const { port } = new URL(proxy.url);
  const at = (site.address() as AddressInfo).port;
  const plain = (host: string) => new Promise<string>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: `http://${host}:${at}/hola?x=1` }, async (response) => {
      let body = '';
      for await (const chunk of response) body += chunk;
      resolve(`${response.statusCode} ${body}`);
    }).on('error', reject).end();
  });
  const tunnel = (host: string) => new Promise<string>((resolve, reject) => {
    const socket = connect(Number(port), '127.0.0.1');
    let seen = '';
    socket.on('data', (chunk) => {
      seen += chunk;
      if (seen.endsWith('Established\r\n\r\n')) socket.write(`GET /dentro HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n`);
    }).on('close', () => resolve(seen)).on('error', reject);
    socket.write(`CONNECT ${host}:${at} HTTP/1.1\r\n\r\n`);
  });
  return { plain, tunnel };
}

test('pasa un pedido y un túnel a una dirección que se admite', async (t) => {
  const { plain, tunnel } = await scene(t, () => true);
  assert.equal(await plain('127.0.0.1'), '200 GET /hola?x=1');
  assert.match(await tunnel('127.0.0.1'), /^HTTP\/1\.1 200 .*GET \/dentro/s);
});

test('no conecta con esta máquina, su red ni un nombre que lleve ahí', async (t) => {
  const { plain, tunnel } = await scene(t);
  for (const host of ['127.0.0.1', '127.0.0.2', '10.0.0.1', '192.168.1.1', '169.254.169.254', '[::1]', 'localhost']) {
    assert.match(await plain(host), /^(?:403|502) $/, host);
    assert.match(await tunnel(host), /^HTTP\/1\.1 (?:403|502) /, host);
  }
});
