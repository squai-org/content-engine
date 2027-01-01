import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Los instantes de un video que se miran, repartidos en su duración. */
const FRAMES = 6;

const ffmpegRun = (ffmpeg: string, args: string[], signal?: AbortSignal) =>
  new Promise<{ failed: boolean; stderr: string }>((done) => {
    execFile(ffmpeg, args, { windowsHide: true, signal }, (error, _stdout, stderr) => done({ failed: error !== null, stderr }));
  });

/** Cuántos segundos dura un video. Sin ffprobe: ffmpeg lo dice al abrir el archivo. */
export async function videoSeconds(ffmpeg: string, video: string, signal?: AbortSignal): Promise<number> {
  const info = await ffmpegRun(ffmpeg, ['-hide_banner', '-i', video], signal);
  const [, hours, minutes, seconds] = /Duration: (\d+):(\d+):([\d.]+)/.exec(info.stderr) ?? [];
  const duration = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  if (!(duration > 0)) throw new Error(`No se pudo leer la duración de ${video}.`);
  return duration;
}

/** Deja en `target` lo que se ve en el segundo `at`; con `width`, sin agrandarlo. */
export async function videoStill(ffmpeg: string, video: string, at: number, target: string, signal?: AbortSignal, width?: number): Promise<void> {
  const size = width ? ['-vf', `scale='min(${width},iw)':-2`, '-q:v', '4'] : ['-vf', 'scale=720:-2'];
  // En una imagen no hay a dónde saltar: con `-ss`, FFmpeg no saca nada.
  const from = at > 0 ? ['-ss', String(at)] : [];
  const { failed, stderr } = await ffmpegRun(ffmpeg, ['-v', 'error', '-y', ...from, '-i', video, '-frames:v', '1', ...size, target], signal);
  if (failed || !existsSync(target)) throw new Error(`No se pudo sacar el segundo ${at} de ${video}: ${stderr.trim()}`);
}

/** Deja en `folder` los fotogramas de un video, para mirarlo sin reproducirlo. */
export async function videoFrames(ffmpeg: string, video: string, folder: string): Promise<string[]> {
  // `thumbnail` no reparte y `fps` pide la duración.
  const duration = await videoSeconds(ffmpeg, video);
  const { failed, stderr } = await ffmpegRun(ffmpeg, ['-v', 'error', '-y', '-i', video, '-vf', `fps=${FRAMES}/${duration},scale=540:-2`, '-frames:v', String(FRAMES), join(folder, 'cuadro-%d.jpg')]);
  if (failed) throw new Error(`No se pudieron sacar fotogramas de ${video}: ${stderr.trim()}`);
  return readdirSync(folder).filter((name) => /^cuadro-\d+\.jpg$/.test(name)).sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).map((name) => join(folder, name));
}
