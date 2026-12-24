/** La carga de un video de pieza, con su avance según Progreso del kit. */
import { useEffect, useRef, useState } from 'react';
import type { VideoTarget } from '../../shared/video-upload.ts';
import { cancelUpload, uploadId, uploadVideo } from '../video-upload.ts';
import { Boton } from './Boton.tsx';
import './CargaVideo.css';

type Running = { id: string; profile: string; name: string; size: number; percent: number; error: string };

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString('es', { maximumFractionDigits: 1 })} MB`;
export const limitText = (limit: number | null) => (limit ? `hasta ${megabytes(limit)}` : '');

export type VideoUpload = ReturnType<typeof useVideoUpload>;

/** Una carga a la vez. Al cerrar la vista se detiene; elegir el mismo archivo la sigue desde donde quedó. */
export function useVideoUpload() {
  const [running, setRunning] = useState<Running | null>(null);
  const abort = useRef<AbortController | null>(null);
  const again = useRef<(() => void) | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  function send<T>(profile: string, file: File, target: VideoTarget, done: (result: T) => void): void {
    const id = uploadId(profile, file, target);
    const start = async () => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      const show = (changes: Partial<Running>) =>
        !controller.signal.aborted && setRunning((now) => ({ id, profile, name: file.name, size: file.size, percent: now?.id === id ? now.percent : 0, error: '', ...changes }));
      show({});
      try {
        const result = await uploadVideo<T>(profile, file, target, { id, signal: controller.signal, onProgress: (percent) => show({ percent }) });
        if (controller.signal.aborted) return;
        setRunning(null);
        done(result);
      } catch (failure) {
        show({ error: (failure as Error).message });
      }
    };
    again.current = start;
    void start();
  }

  return {
    running,
    busy: Boolean(running && !running.error),
    send,
    retry: () => again.current?.(),
    cancel() {
      abort.current?.abort();
      if (running) cancelUpload(running.profile, running.id);
      setRunning(null);
    },
  };
}

export function VideoProgress({ upload, limit }: { upload: VideoUpload; limit: number | null }) {
  const { running, retry, cancel } = upload;
  if (!running) return null;
  const { name, size, percent, error } = running;
  return (
    <div className="sq-carga">
      <p className="cuerpo" role={error ? 'alert' : undefined}>
        {error || `Subiendo ${name}: ${percent} % de ${megabytes(size)}`}
      </p>
      <progress className="sq-carga-barra" max={100} value={percent} aria-label={`Carga de ${name}`} />
      <div className="sq-carga-acciones">
        <span className="nota">{limit ? `Video ${limitText(limit)}` : ''}</span>
        {error && <Boton onClick={retry}>Reintentar</Boton>}
        <Boton tone="texto" onClick={cancel}>
          Cancelar
        </Boton>
      </div>
    </div>
  );
}
