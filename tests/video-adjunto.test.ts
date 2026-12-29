/**
 * Un video adjunto al chat, también un MOV de teléfono: Claude no recibe video, así que el coordinador pide sus fotogramas
 * y lo que se dice en él. Con cola, proveedor y ffmpeg simulados, salvo la última prueba.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { mediaTools } from '../src/server/engines.ts';
import { watchAttachment } from '../src/server/final-file-look.ts';
import { type Args, MP4, PNG, scene } from './archivo-terminado-escena.ts';
import { setup } from './support.ts';

const MOV = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt   grabado con el teléfono')]);

test('el coordinador mira y escucha un MOV adjunto sin prepararlo como pieza, solo si se envió en ese hilo', async () => {
  const { attach, say, ctx, items } = await scene();
  const seen: [string, number][] = [];
  ctx.media.still = async (path, at, target) => { seen.push([path.slice(-4), at]); writeFileSync(target, 'jpg'); };
  ctx.media.transcribe = async () => [{ text: 'Hola', start: 1, end: 2 }, { text: 'equipo', start: 12, end: 13 }];
  const look = (args: Args, sent: string[] = []) => say({ pieza: '', segundos: [], voz: false, ...args }, sent, 'mirar_video') as unknown as Promise<{ duracion?: number; voz?: string; error?: string }>;

  const clip = await attach('IMG_0001.MOV', MOV);
  const heard = await look({ adjunto: clip, voz: true }, [clip]);
  assert.deepEqual([heard.duracion, heard.voz], [20, '0:01 Hola\n0:12 equipo']);
  const shown = await watchAttachment(ctx, 'squai', clip, [0, 5], false);
  assert.deepEqual([seen, 'content' in shown && shown.content.map(({ type }) => type)], [[['.mov', 0], ['.mov', 5]], ['text', 'image', 'text', 'image']]);
  assert.match((await look({ adjunto: clip, segundos: [500] })).error ?? '', /no tiene 500/);
  assert.equal((await items()).length, 0, 'mirarlo no crea nada');

  const unsent = await attach('otro.mov', MOV);
  assert.match((await look({ adjunto: unsent, voz: true })).error ?? '', /no se envió en este hilo/);
  const photo = await attach('foto.png', PNG);
  assert.match((await look({ adjunto: photo, segundos: [1] }, [photo])).error ?? '', /no es un video/);
  await assert.rejects(watchAttachment(ctx, 'ana', clip, [1], false), /No existe ese adjunto/);

  const broken = await attach('roto.mp4', MP4);
  ctx.media.seconds = async () => { throw new Error('moov atom not found'); };
  assert.match((await look({ adjunto: broken, segundos: [1] }, [broken])).error ?? '', /puede estar dañado/);
});

test('un MOV de teléfono, girado, en HEVC y HDR, se mira y conserva sus cuadros por segundo y sus colores', { timeout: 120_000 }, async (t) => {
  const { ctx } = setup(async () => null);
  const folder = mkdtempSync(join(tmpdir(), 'telefono-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  const [flat, clip, target] = ['plano.mov', 'IMG_0001.MOV', 'listo.mp4'].map((name) => join(folder, name));
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=60000/1001:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2', '-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv',
    '-c:v', 'libx265', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-tag:v', 'hvc1', '-c:a', 'aac', flat);
  // El teléfono graba acostado y anota cuánto girarlo.
  ffmpeg('-display_rotation', '-90', '-i', flat, '-c', 'copy', clip);
  const media = mediaTools(ctx.config);
  const { width, height, codec, fps } = await media.videoFacts(clip);
  assert.deepEqual([width, height, codec, fps], [360, 640, 'hevc', 59.94]);
  assert.equal(await media.frameRate(clip), '60000/1001');
  await media.still(clip, 1, join(folder, 'uno.jpg'));
  await media.normalize(clip, target);
  const made = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,pix_fmt,color_transfer,avg_frame_rate', '-of', 'json', target], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(made).streams, [{ width: 1080, height: 1920, pix_fmt: 'yuv420p', color_transfer: 'bt709', avg_frame_rate: '60000/1001' }]);
});
