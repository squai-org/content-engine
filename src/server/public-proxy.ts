/**
 * La salida a internet de Claude y su consola. Solo conecta con direcciones públicas: ni esta máquina, ni su red, ni la de
 * la nube, tampoco por un nombre que apunte ahí. Lo que pasa por aquí va cifrado de punta a punta y no se lee ni se guarda.
 */
import { createServer, type IncomingMessage, request, type ServerResponse } from 'node:http';
import { type AddressInfo, connect, isIP, type Socket } from 'node:net';
import { guarded, publicAddress } from './links.ts';

type Allowed = (address: string) => boolean;

/** El host y el puerto de un pedido, si se puede conectar con él. */
function target(host: string, port: string, allowed: Allowed): { host: string; port: number } | null {
  const name = host.replace(/^\[|\]$/g, '');
  return !name || (isIP(name) && !allowed(name)) ? null : { host: name, port: Number(port) };
}

/** Abre la salida en un puerto libre de esta máquina. `allowed`: a qué direcciones se puede conectar. */
export async function openProxy(allowed: Allowed = publicAddress): Promise<{ url: string; close(): void }> {
  const lookup = guarded(allowed);
  const plain = (incoming: IncomingMessage, response: ServerResponse) => {
    const url = URL.canParse(incoming.url ?? '') ? new URL(incoming.url!) : null;
    const to = url?.protocol === 'http:' ? target(url.hostname, url.port || '80', allowed) : null;
    if (!url || !to) return void response.writeHead(403).end();
    const { 'proxy-connection': _hop, 'proxy-authorization': _auth, ...headers } = incoming.headers;
    const sent = request({ ...to, lookup, method: incoming.method, path: url.pathname + url.search, headers }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    });
    sent.on('error', () => (response.headersSent ? response.destroy() : response.writeHead(502).end()));
    response.on('close', () => sent.destroy());
    incoming.pipe(sent);
  };
  const server = createServer(plain);
  server.on('connect', (incoming: IncomingMessage, client: Socket, head: Buffer) => {
    client.on('error', () => client.destroy());
    const [, host = '', port = ''] = /^(.+):(\d+)$/.exec(incoming.url ?? '') ?? [];
    const to = target(host, port, allowed);
    if (!to) return void client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const remote = connect({ ...to, lookup });
    remote.on('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      remote.write(head);
      remote.pipe(client).pipe(remote);
    });
    remote.on('error', () => (remote.connecting || !client.bytesWritten ? client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n') : client.destroy()));
    client.on('close', () => remote.destroy());
    remote.on('close', () => client.destroy());
  });
  // Una respuesta larga de Claude no se corta por el reloj de Node.
  server.requestTimeout = 0;
  server.unref();
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) };
}

let shared: Promise<string> | null = null;
/** La de la app: se abre con la primera ejecución que la necesita y dura lo que dura el proceso. */
export const publicProxy = (): Promise<string> => (shared ??= openProxy().then(({ url }) => url));
