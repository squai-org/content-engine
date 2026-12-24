/**
 * Sube un video por partes, para que un corte no obligue a empezar de nuevo. El id de cada carga queda anotado en el
 * navegador: elegir otra vez el mismo archivo, aun después de recargar, sigue desde las partes confirmadas.
 */
import { useEffect, useState } from 'react';
import type { VideoLimits, VideoTarget, VideoUploadState } from '../shared/video-upload.ts';
import { api, ApiError, appBase, Unauthorized } from './api.ts';

/** `crypto.randomUUID` no existe en una página sin HTTPS. */
export function newId(): string {
  const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

const keyOf = (profile: string, file: File, target: VideoTarget) =>
  `carga:${profile}:${target.target}:${'item' in target ? target.item : ''}:${file.size}:${file.lastModified}:${file.name}`;

/** El id con que ya se empezó a subir este archivo a este destino, o uno nuevo. */
export function uploadId(profile: string, file: File, target: VideoTarget): string {
  const key = keyOf(profile, file, target);
  try {
    const saved = localStorage.getItem(key);
    if (saved) return saved;
    const id = newId();
    localStorage.setItem(key, id);
    return id;
  } catch {
    return newId();
  }
}

/** Olvida una carga terminada o cancelada: el mismo archivo empieza de cero la próxima vez. */
export function forgetUpload(id: string): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith('carga:') && localStorage.getItem(key) === id) localStorage.removeItem(key);
  } catch {}
}

const uploadPath = (profile: string, id: string) => `/profiles/${profile}/uploads/${id}`;

/** Descarta lo subido. Si no llega, el servidor lo borra al caducar. */
export function cancelUpload(profile: string, id: string): void {
  forgetUpload(id);
  api(uploadPath(profile, id), 'DELETE').catch(() => {});
}

const limits = new Map<string, Promise<VideoLimits>>();

/** El tamaño máximo de video que admite el servidor, en bytes; `null` mientras se consulta. */
export function useVideoLimit(profile: string): number | null {
  const [limit, setLimit] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const asked = limits.get(profile) ?? api<VideoLimits>(`/profiles/${profile}/uploads/limits`);
    limits.set(profile, asked);
    asked.then(({ videoBytes }) => live && setLimit(videoBytes)).catch(() => limits.delete(profile));
    return () => {
      live = false;
    };
  }, [profile]);
  return limit;
}

const lost = () => new ApiError('Se cortó la conexión. Al reintentar sigue desde lo que ya llegó.', 0, {});

/** `api` con el corte de red dicho como los demás errores. */
async function call<T>(path: string, method: string, body: unknown, signal: AbortSignal): Promise<T> {
  try {
    return await api<T>(path, method, body, signal);
  } catch (failure) {
    throw failure instanceof TypeError ? lost() : failure;
  }
}

/** La huella de una parte; una página sin HTTPS no puede calcularla y el servidor comprueba solo el tamaño. */
async function hashOf(part: Blob): Promise<string> {
  if (!crypto.subtle) return '';
  const digest = await crypto.subtle.digest('SHA-256', await part.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Usa XMLHttpRequest porque `fetch` no informa del avance. */
function putPart(path: string, part: Blob, hash: string, onSent: (bytes: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    request.open('PUT', `${appBase}api${path}`);
    request.responseType = 'json';
    if (hash) request.setRequestHeader('X-Part-SHA256', hash);
    request.upload.onprogress = ({ loaded }) => onSent(loaded);
    request.onload = () => {
      const data = (request.response ?? {}) as { error?: string };
      if (request.status >= 200 && request.status < 300) resolve();
      else if (request.status === 401) reject(new Unauthorized(data.error ?? 'No autorizado.'));
      else reject(new ApiError(data.error ?? (request.status === 413 ? 'El servidor no admite partes de este tamaño.' : `Error ${request.status}`), request.status, data));
    };
    request.onerror = () => reject(lost());
    request.onabort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    request.onloadend = () => signal.removeEventListener('abort', abort);
    request.send(part);
  });
}

type Options = { id: string; signal: AbortSignal; onProgress: (percent: number) => void };

/** Sube lo que falte del video y lo asocia a su destino. Devuelve el adjunto o la pieza. */
export async function uploadVideo<T>(profile: string, file: File, target: VideoTarget, { id, signal, onProgress }: Options): Promise<T> {
  const path = uploadPath(profile, id);
  const start = () => call<VideoUploadState>(path, 'POST', { ...target, name: file.name, size: file.size }, signal);
  let state = await start();
  const slice = (index: number) => file.slice(index * state.partBytes, (index + 1) * state.partBytes);
  // Lo confirmado tiene que ser de este mismo archivo: otro con igual nombre y tamaño empieza de cero.
  for (const [index, confirmed] of state.parts.entries()) {
    const hash = await hashOf(slice(index));
    if (!hash || hash === confirmed) continue;
    await call(path, 'DELETE', undefined, signal);
    state = await start();
    break;
  }
  if (!state.complete) {
    const count = Math.ceil(file.size / state.partBytes);
    for (let index = state.parts.length; index < count; index++) {
      const part = slice(index);
      const before = index * state.partBytes;
      const report = (sent: number) => onProgress(Math.min(99, Math.floor(((before + sent) / file.size) * 100)));
      report(0);
      await putPart(`${path}/parts/${index}`, part, await hashOf(part), report, signal);
    }
  }
  onProgress(100);
  const result = await call<T>(`${path}/complete`, 'POST', undefined, signal);
  forgetUpload(id);
  return result;
}
