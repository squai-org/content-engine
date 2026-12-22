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

/** Se conserva la fracción exacta de ffprobe, por ejemplo 30000/1001. */
export function outputRate(source = ''): string {
  const fps = fpsNumber(source);
  return fps >= 23 && fps <= 60 ? source : '30';
}

