import { useEffect, useRef, useState } from 'react';
import { api } from '../api.ts';
import { Icono } from './Icono.tsx';
import './Dictado.css';

const MAX_MS = 120_000;

type Phase = 'libre' | 'permiso' | 'grabando' | 'transcribiendo';

const STATUS: Record<Exclude<Phase, 'libre'>, string> = {
  permiso: 'Permite el micrófono para dictar. El audio se transcribe en el servidor de Contenido y no se guarda.',
  grabando: 'Grabando. El audio se transcribe en el servidor de Contenido y no se guarda.',
  transcribiendo: 'Transcribiendo…',
};

type Props = {
  disabled?: boolean;
  /** Mientras dura el dictado, para que no se envíe el mensaje a medias. */
  onBusy: (busy: boolean) => void;
  /** Lo dictado, para revisarlo en el borrador. Este componente nunca envía. */
  onText: (text: string) => void;
};

/** Botón de dictar del compositor, con su estado. Cancelar, fallar o salir de la vista no tocan el borrador. */
export function Dictado({ disabled, onBusy, onText }: Props) {
  const [phase, setPhase] = useState<Phase>('libre');
  const [notice, setNotice] = useState('');
  const session = useRef<AbortController | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const mic = useRef<HTMLButtonElement>(null);
  // La transcripción llega después: se entrega a la función del último dibujado, que ve el borrador de ahora.
  const deliver = useRef(onText);
  deliver.current = onText;

  useEffect(() => onBusy(phase !== 'libre'), [phase]);
  useEffect(() => () => session.current?.abort(), []);

  /** Corta lo que haya en curso y deja el motivo a la vista. */
  function end(message = '') {
    session.current?.abort();
    setPhase('libre');
    setNotice(message);
  }

  // Con la pantalla apagada o en otra pestaña no se graba a escondidas. Lo ya enviado a transcribir sigue.
  useEffect(() => {
    if (phase !== 'permiso' && phase !== 'grabando') return;
    const hidden = () => {
      if (document.hidden) end('El dictado se interrumpió. Tu borrador sigue igual.');
    };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, [phase]);

  async function start() {
    setNotice('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      return setNotice('Este navegador no permite dictar. Puedes escribir el mensaje.');
    }
    const controller = new AbortController();
    const { signal } = controller;
    session.current = controller;
    setPhase('permiso');
    let stream: MediaStream | undefined;
    const release = () => stream?.getTracks().forEach((track) => track.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Se canceló mientras el navegador preguntaba.
      if (signal.aborted) return release();
      const chunks: Blob[] = [];
      const current = new MediaRecorder(stream);
      recorder.current = current;
      const timer = setTimeout(() => current.stop(), MAX_MS);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        release();
      });
      current.ondataavailable = (event) => chunks.push(event.data);
      current.onerror = () => end('El dictado se interrumpió. Tu borrador sigue igual.');
      // También llega solo, si el micrófono se desconecta: se transcribe lo que alcanzó a grabar.
      current.onstop = () => {
        clearTimeout(timer);
        release();
        if (!signal.aborted) transcribe(new Blob(chunks, { type: current.mimeType }), signal);
      };
      current.start();
      setPhase('grabando');
    } catch (failure) {
      release();
      if (signal.aborted) return;
      const denied = (failure as Error).name === 'NotAllowedError';
      end(`${denied ? 'No hay permiso para usar el micrófono.' : 'No se pudo usar el micrófono.'} Puedes seguir escribiendo.`);
    }
  }

  async function transcribe(audio: Blob, signal: AbortSignal) {
    setPhase('transcribiendo');
    const form = new FormData();
    form.append('audio', audio, 'dictado');
    try {
      const { text } = await api<{ text: string }>('/dictation', 'POST', form, signal);
      if (signal.aborted) return;
      setPhase('libre');
      deliver.current(text);
    } catch (failure) {
      if (!signal.aborted) end(`${(failure as Error).message} Tu borrador sigue igual.`);
    }
  }

  return (
    <>
      <p className="sq-dictado-estado" role="status">
        {phase === 'libre' ? notice : STATUS[phase]}
      </p>
      {phase !== 'libre' && (
        <button
          type="button"
          className="sq-dictado-boton"
          aria-label="Cancelar dictado"
          onClick={() => {
            end();
            mic.current?.focus();
          }}
        >
          <Icono name="cerrar" size={20} />
        </button>
      )}
      <button
        ref={mic}
        type="button"
        className="sq-dictado-boton"
        aria-label={phase === 'grabando' ? 'Terminar dictado' : 'Dictar'}
        data-activo={phase !== 'libre' || undefined}
        disabled={disabled || phase === 'permiso' || phase === 'transcribiendo'}
        onClick={() => (phase === 'grabando' ? recorder.current?.stop() : start())}
      >
        <Icono name="microfono" size={20} />
      </button>
    </>
  );
}
