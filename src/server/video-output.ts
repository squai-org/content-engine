export type VideoInfo = {
  width: number;
  height: number;
  codec: string;
  profile: string;
  pixelFormat: string;
  fps: number;
  bitrate: number;
  audioCodec: string;
  sampleRate: number;
  audioBitrate: number;
  faststart: boolean;
  bytes: number;
};

export function fpsNumber(rate: string): number {
  const [numerator, denominator = 1] = rate.split('/').map(Number);
  return numerator / denominator;
}

/** HyperFrames exige un entero o una fracción explícita, incluso para las tasas NTSC habituales. */
export function renderRate(fps: number): string {
  if (Number.isInteger(fps)) return String(fps);
  for (const rate of [24000, 30000, 60000]) {
    if (Math.abs(fps - rate / 1001) < 0.001) return rate + '/1001';
  }
  return Math.round(fps * 1_000_000) + '/1000000';
}

/** Se conserva la fracción exacta de ffprobe, por ejemplo 30000/1001. */
export function outputRate(source = ''): string {
  const fps = fpsNumber(source);
  return fps >= 23 && fps <= 60 ? source : '30';
}

