/** Objetivos de codificación del render: tasa máxima de video y peso para el que se presupuesta el bitrate. Tasas en bits/s, tamaño en bytes. */
export const MAX_VIDEO_BITRATE = 25_000_000;
export const MAX_VIDEO_BYTES = 300_000_000;
export const AUDIO_BITRATE = 128_000;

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

/**
 * Sin la caja btrt (FFmpeg 8 no la escribe en el audio) la tasa sale del promedio real que mide ffprobe, que
 * ronda la configurada: 128085 bps a 128 kbps.
 */
const AUDIO_BITRATE_TOLERANCE = 0.01;

/** ffprobe da los fps promedio de frames y duración: con tasas fraccionarias difieren por el redondeo de las marcas de tiempo. */
const FPS_TOLERANCE = 0.01;

/**
 * Comprueba que el render salió con la codificación pedida. Los límites de cada red (peso, tasa, duración) no
 * bloquean aquí: los tramita la API del destino al publicar y su rechazo queda en esa publicación.
 */
export function verifyOutput(video: VideoInfo, fps: number): void {
  if (video.width !== 1080 || video.height !== 1920) throw new Error('El video debe medir 1080×1920.');
  if (video.codec !== 'h264' || video.profile !== 'High') throw new Error('El video debe usar H.264 High.');
  if (video.pixelFormat !== 'yuv420p') throw new Error('El video debe usar yuv420p.');
  if (!(Math.abs(video.fps - fps) < FPS_TOLERANCE)) throw new Error(`El video debe tener ${Math.round(fps * 100) / 100} fps.`);
  if (video.audioCodec !== 'aac' || video.sampleRate !== 48000 || !(Math.abs(video.audioBitrate - AUDIO_BITRATE) <= AUDIO_BITRATE * AUDIO_BITRATE_TOLERANCE)) {
    throw new Error(`El video debe tener audio AAC a 48 kHz y 128 kbps: tiene ${video.audioCodec || 'sin audio'}, ${video.sampleRate} Hz y ${video.audioBitrate} bps.`);
  }
  if (!video.faststart) throw new Error('El MP4 debe tener faststart.');
}
