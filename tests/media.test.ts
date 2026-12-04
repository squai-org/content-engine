import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import { mediaFolder } from '../src/server/media.ts';
import { transcript } from './support.ts';

function folder() {
  const dataDir = mkdtempSync(join(tmpdir(), 'ce-media-'));
  return { dataDir, media: mediaFolder({ dataDir, publicUrl: 'https://ce.test' }) };
}

function stream(text: string): ReadableStream {
  return Readable.toWeb(Readable.from([Buffer.from(text)])) as ReadableStream;
}

test('cada versión de una pieza tiene sus archivos y su url pública', () => {
  const { dataDir, media } = folder();
  const version = media.version('p1', 3);
  assert.equal(version.video, 'p1/v3.mp4');
  assert.deepEqual(version.images(2), ['p1/v3-1.jpg', 'p1/v3-2.jpg']);
  assert.equal(version.path('p1/v3.mp4'), join(dataDir, 'media', 'p1', 'v3.mp4'));
  assert.equal(media.root, join(dataDir, 'media'));
  assert.equal(media.publicUrl('p1/v3-1.jpg'), 'https://ce.test/media/p1/v3-1.jpg');
  assert.equal(media.url('p1/v3.mp4'), '/media/p1/v3.mp4');
});

test('podar conserva la versión actual y el video grabado; borrar la pieza quita su carpeta', async () => {
  const { media } = folder();
  await media.saveFootage('p1', '.mov', stream('video'));
  const old = media.upload('p1', '.jpg', Buffer.from('x'));
  assert.match(old, /^p1\/upload-\d+\.jpg$/);
  assert.equal(readFileSync(media.path(old), 'utf8'), 'x');
  const current = media.version('p1', 2).images(1);
  writeFileSync(media.path(current[0]), 'y');
  media.prune('p1', current);
  assert.deepEqual(readdirSync(join(media.root, 'p1')).sort(), ['material-original.mov', 'v2-1.jpg']);
  media.prune('nada', []);
  media.remove('p1');
  assert.equal(existsSync(join(media.root, 'p1')), false);
});

test('el video grabado reemplaza al anterior, se normaliza una vez y su transcripción queda en caché', async () => {
  const { media } = folder();
  assert.equal(await media.saveFootage('p1', '.webm', stream('a')), 'p1/material-original.webm');
  const original = await media.saveFootage('p1', '.mov', stream('b'));
  assert.equal(original, 'p1/material-original.mov');
  assert.deepEqual(readdirSync(join(media.root, 'p1')), ['material-original.mov']);
  assert.equal(media.footage('p1'), 'p1/material.mp4');

  const normalized: string[][] = [];
  await media.normalizeFootage('p1', original, async (source, target) => {
    normalized.push([source, target]);
    writeFileSync(target, readFileSync(source));
    return 20;
  });
  assert.deepEqual(normalized, [[media.path(original), media.path('p1/material.mp4')]]);
  media.discard(original);
  assert.equal(existsSync(media.path(original)), false);

  let transcribed = 0;
  const transcribe = async (path: string) => {
    transcribed += 1;
    assert.equal(path, media.path('p1/material.mp4'));
    return transcript;
  };
  assert.deepEqual(await media.transcript('p1', transcribe), { duration: 20, words: transcript });
  assert.deepEqual(await media.transcript('p1', transcribe), { duration: 20, words: transcript });
  assert.equal(transcribed, 1);
  assert.equal(existsSync(join(media.root, 'p1', 'material.json')), true);
  media.prune('p1', []);
  assert.deepEqual(readdirSync(join(media.root, 'p1')).sort(), ['material.json', 'material.mp4']);
});

test('las muestras se nombran por su contenido y solo quedan las seis más nuevas', () => {
  const { media } = folder();
  const sample = media.sample('One\n<html>');
  assert.match(sample.video, /^_muestras\/[0-9a-f]{16}\.mp4$/);
  assert.equal(media.sample('One\n<html>').video, sample.video);
  assert.equal(media.has(sample.video), false);
  for (let index = 0; index < 8; index += 1) {
    const { video, path } = media.sample(`muestra ${index}`);
    writeFileSync(path(video), '');
    utimesSync(path(video), index, index);
  }
  assert.equal(media.has(media.sample('muestra 7').video), true);
  media.pruneSamples();
  const kept = readdirSync(join(media.root, '_muestras'));
  assert.equal(kept.length, 6);
  assert.equal(media.has(media.sample('muestra 0').video), false);
  assert.equal(media.has(media.sample('muestra 2').video), true);
});
