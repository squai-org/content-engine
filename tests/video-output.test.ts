import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fpsNumber, verifyOutput, type VideoInfo } from '../src/server/video-output.ts';

const standard: VideoInfo = {
  width: 1080, height: 1920, codec: 'h264', profile: 'High', pixelFormat: 'yuv420p', fps: 25,
  bitrate: 10_000_000, audioCodec: 'aac', sampleRate: 48000, audioBitrate: 128_000, faststart: true, bytes: 30_000_000,
};

test('los fps promedio de la salida admiten el redondeo de las marcas de tiempo del MP4', () => {
  // Material de celular a 403500/16139 fps; ffprobe midió la salida en 309081000/12362473.
  const expected = fpsNumber('403500/16139');
  assert.doesNotThrow(() => verifyOutput({ ...standard, fps: fpsNumber('309081000/12362473') }, expected));
  assert.doesNotThrow(() => verifyOutput({ ...standard, fps: 29.97002997 }, fpsNumber('30000/1001')));
  assert.throws(() => verifyOutput({ ...standard, fps: 30 }, 25), /25 fps/);
  assert.throws(() => verifyOutput({ ...standard, fps: 25.1 }, 25), /25 fps/);
});

test('el render no se bloquea por el peso ni la tasa que admita cada red: los tramita la API del destino', () => {
  assert.doesNotThrow(() => verifyOutput({ ...standard, bytes: 900_000_000, bitrate: 60_000_000 }, 25));
});
