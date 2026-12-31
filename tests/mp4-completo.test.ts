/** Un MP4 cortado a la mitad con el índice al principio dice su duración entera: solo sus cajas revelan que falta contenido (#295). */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { mediaTools } from '../src/server/engines.ts';
import { UnreadableMedia } from '../src/server/render.ts';
import { setup } from './support.ts';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const options = { skip: spawnSync(ffmpeg, ['-version']).status === 0 ? false : 'sin FFmpeg local' };

test('se rechaza un MP4 cortado, con el índice al principio o al final, y se acepta uno entero', options, async () => {
  const { ctx } = setup(async () => null, { FFMPEG_PATH: ffmpeg });
  const { videoFacts } = mediaTools(ctx.config);
  const folder = mkdtempSync(join(tmpdir(), 'ce-mp4-'));
  const film = (name: string, flags: string[]) => {
    const path = join(folder, name);
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=10', '-pix_fmt', 'yuv420p', ...flags, path]);
    return path;
  };
  const cut = (path: string, keep: (whole: Buffer) => number) => {
    const whole = readFileSync(path);
    const target = join(folder, `cortado-${keep(whole)}-${path.endsWith('.mov') ? 'c.mov' : 'c.mp4'}`);
    writeFileSync(target, whole.subarray(0, keep(whole)));
    return target;
  };
  const fast = film('rapido.mp4', ['-movflags', '+faststart']);
  const files = [fast, film('normal.mp4', []), film('telefono.mov', []), film('partes.mp4', ['-g', '5', '-movflags', 'frag_keyframe+empty_moov'])];
  for (const file of files) {
    assert.equal(Math.round((await videoFacts(file)).seconds), 2, file);
    await assert.rejects(videoFacts(cut(file, ({ length }) => Math.floor(length * 0.6))), UnreadableMedia, file);
  }
  // Cortado justo donde empezaba el contenido, y con unos bytes de más al final, que no le quitan nada.
  await assert.rejects(videoFacts(cut(fast, (whole) => whole.indexOf('mdat') - 4)), UnreadableMedia);
  const padded = join(folder, 'relleno.mp4');
  writeFileSync(padded, Buffer.concat([readFileSync(fast), Buffer.from('basura al final')]));
  assert.equal(Math.round((await videoFacts(padded)).seconds), 2);
});
