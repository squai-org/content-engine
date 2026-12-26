import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Los instantes de un video que se miran, repartidos en su duración. */
const FRAMES = 6;

const ffmpegRun = (ffmpeg: string, args: string[]) =>
  new Promise<{ failed: boolean; stderr: string }>((done) => {
    execFile(ffmpeg, args, { windowsHide: true }, (error, _stdout, stderr) => done({ failed: error !== null, stderr }));
  });

/** Deja en `folder` los fotogramas de un video, para mirarlo sin reproducirlo. */
export async function videoFrames(ffmpeg: string, video: string, folder: string): Promise<string[]> {
  // Sin ffprobe: `thumbnail` no reparte y `fps` pide la duración, que ffmpeg dice al abrir el archivo.
  const info = await ffmpegRun(ffmpeg, ['-hide_banner', '-i', video]);
  const [, hours, minutes, seconds] = /Duration: (\d+):(\d+):([\d.]+)/.exec(info.stderr) ?? [];
  const duration = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  if (!(duration > 0)) throw new Error(`No se pudo leer la duración de ${video}.`);
  const { failed, stderr } = await ffmpegRun(ffmpeg, ['-v', 'error', '-y', '-i', video, '-vf', `fps=${FRAMES}/${duration},scale=540:-2`, '-frames:v', String(FRAMES), join(folder, 'cuadro-%d.jpg')]);
  if (failed) throw new Error(`No se pudieron sacar fotogramas de ${video}: ${stderr.trim()}`);
  return readdirSync(folder).filter((name) => /^cuadro-\d+\.jpg$/.test(name)).sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).map((name) => join(folder, name));
}
