// Las láminas que escribe un agente se dibujan en Chromium sin red, sin scripts y sin salir de su carpeta.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pageSettler, slideFileAt, slidesRenderer } from '../src/server/render.ts';
import { headlessShell } from './support.ts';

const chromium = process.env.CHROMIUM_PATH ?? headlessShell();
const real = { skip: !chromium && 'falta el headless shell de playwright', timeout: 60_000 };

function folder(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'ce-laminas-'));
  const dir = join(root, 'trabajo');
  mkdirSync(join(dir, 'recursos'), { recursive: true });
  writeFileSync(join(root, 'secreto.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

test('la página solo recibe archivos de su carpeta', () => {
  const dir = folder({ 'lamina-1.html': 'x', 'recursos/a b.svg': '<svg/>', 'notas.sh': 'x' });
  symlinkSync(join(dir, '..', 'secreto.svg'), join(dir, 'enlace.svg'));
  const at = (url: string) => slideFileAt(dir, url);
  assert.deepEqual(at('http://pieza.local/recursos/a%20b.svg'), { path: join(dir, 'recursos/a b.svg'), type: 'image/svg+xml' });
  const refused: [string, RegExp][] = [
    ['https://fonts.googleapis.com/css2?family=Inter', /pide fonts\.googleapis\.com y al dibujar no hay red/],
    ['http://pieza.local/foto/falta.jpg', /pide foto\/falta\.jpg, que no está/],
    ['http://pieza.local/enlace.svg', /no se puede usar/],
    ['http://pieza.local/..%2fsecreto.svg', /no se puede usar|no está/],
    ['http://pieza.local/notas.sh', /no se puede usar/],
    ['http://pieza.local/%E0%A4%A', /no es una ruta válida/],
  ];
  for (const [url, why] of refused) assert.match((at(url) as { problem: string }).problem, why, url);
});

test('Chromium dibuja cada lámina a su medida, dice lo que no pudo cargar y lee el texto que se ve', real, async (t) => {
  const asked: string[] = [];
  const outside = createServer((request, response) => {
    asked.push(request.url ?? '');
    response.end();
  });
  await new Promise<void>((ready) => outside.listen(0, '127.0.0.1', ready));
  t.after(() => outside.close());
  const port = (outside.address() as AddressInfo).port;
  const dir = folder({
    'estilo.css': 'body{margin:0;background:#123456;color:#fff}h1{text-transform:uppercase}.oculto{display:none}',
    'lamina-1.html': '<!doctype html><link rel="stylesheet" href="estilo.css"><h1>Título <b>partido</b></h1><p class="oculto">no se ve</p><svg><text y="20">en el dibujo</text></svg>',
    'lamina-2.html': `<!doctype html><link rel="preconnect" href="http://127.0.0.1:${port}"><img src="http://127.0.0.1:${port}/pixel.png"><img src="foto/falta.jpg"><p id="p">quieto</p>
      <script>document.getElementById('p').textContent = 'corrió un script'; fetch('http://127.0.0.1:${port}/fuga');</script>`,
  });
  const outputs = [1, 2].map((number) => join(dir, '.capturas', `${number}.jpg`));
  const { problems, texts } = await slidesRenderer(chromium)({ dir, entries: ['lamina-1.html', 'lamina-2.html'], outputs, width: 1080, height: 1350 });
  assert.match(texts[0].toLowerCase(), /título partido[\s\S]*en el dibujo/);
  assert.doesNotMatch(texts[0], /no se ve/);
  assert.match(texts[1], /quieto/);
  assert.deepEqual(problems, [`lamina-2.html pide 127.0.0.1:${port} y al dibujar no hay red.`, 'lamina-2.html pide foto/falta.jpg, que no está en la carpeta.']);
  assert.deepEqual(asked, [], 'nada salió del navegador');
  for (const path of outputs) assert.deepEqual([...readFileSync(path).subarray(0, 3)], [0xff, 0xd8, 0xff]);
  const jpg = readFileSync(outputs[0]);
  const frame = jpg.indexOf(Buffer.from([0xff, 0xc0]));
  assert.deepEqual([jpg.readUInt16BE(frame + 7), jpg.readUInt16BE(frame + 5)], [1080, 1350]);
});

test('una plantilla de antes llega a la carpeta con lo que hacía su script ya resuelto', real, async () => {
  const page = `<!doctype html><html lang="es"><head><style>h1{font-size:200px}</style></head><body data-servicio=""><h1>Título</h1>
    <script>document.body.dataset.servicio = 'azul'; document.querySelector('h1').style.fontSize = innerWidth / 10 + 'px';</script></body></html>`;
  const [html] = await pageSettler(chromium)([page], { width: 1080, height: 1350 });
  assert.match(html, /^<!doctype html>\n<html lang="es">/);
  assert.match(html, /data-servicio="azul"/);
  assert.match(html, /<h1 style="font-size: 108px;">Título<\/h1>/);
  assert.doesNotMatch(html, /<script/);
});
