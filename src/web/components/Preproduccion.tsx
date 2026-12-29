import { type ReactNode, useRef, useState } from 'react';
import { api, type Card, uploadMaterial } from '../api.ts';
import './Adjuntos.css';
import { Boton } from './Boton.tsx';
import './CargaVideo.css';
import { useGrabacion } from './Grabacion.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import { Progreso } from './Progreso.tsx';
import './Preproduccion.css';
import type { OpenPiece } from './Tarjetas.tsx';

type Preproduction = Extract<Card, { type: 'preproduccion' }>;

const BADGE: Record<Preproduction['status'], [string, Tono]> = {
  escribiendo: ['En curso', 'acento'],
  'por-aprobar': ['Por aprobar', 'advertencia'],
  esperando: ['Falta material', 'advertencia'],
  produciendo: ['En curso', 'acento'],
  lista: ['Listo', 'exito'],
  fallo: ['Falló', 'error'],
};
const MISSING = { voz: 'tu voz en off', video: 'tu grabación', foto: 'tu foto' } as const;
const WAITING = {
  voz: 'Graba tu voz leyendo este guion y súbela. El video se produce solo cuando llegue.',
  video: 'Graba con este guion y sube el video. Se produce solo cuando llegue.',
  foto: 'Solo falta tu foto. Súbela desde la pieza y el video se produce solo.',
} as const;
/** Qué se graba y dónde sale. Un motion no se graba: no lo dice. */
const KIND: Record<Preproduction['kind'], string | null> = { motion: null, reel: 'Reel', 'story de video': 'Story de video · sale solo en Instagram' };
const AUDIO = '.mp3,.wav,.m4a,.ogg,.aac,.flac,audio/*';

/** Lo que falta de la persona, o que ya está. */
function materialNote({ status, material }: Preproduction): string | null {
  if (!material) return null;
  const { kind, ready } = material;
  if (status === 'esperando') return WAITING[kind];
  if (status !== 'por-aprobar') return null;
  if (!ready) return `Al aprobarlo queda esperando ${MISSING[kind]}.`;
  return kind === 'voz' ? 'Va con la voz en off que ya subiste.' : 'Se compone sobre lo que ya grabaste.';
}

function workNote({ status, progress }: Preproduction): string {
  if (progress?.waiting === 'reintento') return 'Un intento falló. Se repite solo en unos minutos.';
  if (status === 'escribiendo') return progress?.waiting ? 'El guion y la propuesta empiezan cuando termine lo que está en curso.' : 'Escribiendo el guion y la propuesta.';
  if (progress?.waiting) return 'El video empieza cuando termine lo que está en curso.';
  return progress?.percent ? `Renderizando el video: ${progress.percent} %` : 'Componiendo el video con lo que aprobaste.';
}

const Part = ({ title, children }: { title: string; children: string }) => (
  <div className="sq-preproduccion-parte">
    <h4 className="etiqueta">{title}</h4>
    <p className="cuerpo">{children}</p>
  </div>
);

type Props = { card: Preproduction; profile: string; onOpen: OpenPiece; onDone: () => void };

/** El guion y la propuesta de un video, con su única aprobación, y después cómo va hasta quedar listo. */
export function Preproduccion({ card, profile, onOpen, onDone }: Props) {
  const { piece, kind, status, version, guion, tomas, parts, material, progress, error, copy } = card;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  /** La voz que se está subiendo o la que no se pudo subir, para reintentarla sin elegirla otra vez. */
  const [audio, setAudio] = useState<{ file: File; error: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Mientras se graba manda el guion; la propuesta aprobada queda a un toque. */
  const [consulting, setConsulting] = useState(false);
  const recording = useGrabacion(profile, piece.id, onDone);
  const path = `/profiles/${profile}/preproductions/${piece.id}`;

  async function act(action: 'approve' | 'retry') {
    setBusy(true);
    setFailure('');
    try {
      await api(`${path}/${action}`, 'POST', { version });
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    setBusy(false);
    onDone();
  }
  async function upload(file: File) {
    setBusy(true);
    setAudio({ file, error: '' });
    try {
      await uploadMaterial(piece.id, file, 'voice');
      setAudio(null);
    } catch (problem) {
      setAudio({ file, error: (problem as Error).message });
    }
    setBusy(false);
    onDone();
  }

  const deciding = status === 'por-aprobar';
  const reading = deciding || status === 'esperando';
  const working = status === 'escribiendo' || status === 'produciendo';
  const missing = reading && material && !material.ready ? material.kind : null;
  const wantsVoice = missing === 'voz';
  const wantsVideo = missing === 'video';
  const note = materialNote(card);
  const [word, tone] = BADGE[status];
  const open = (label: string, main = false) => (
    <Boton tone={main ? 'neutro' : 'texto'} onClick={() => onOpen(piece.id, copy)}>
      {label}
    </Boton>
  );
  const uploading = (main: boolean): ReactNode => (
    <Boton tone={main ? 'principal' : 'neutro'} disabled={busy} onClick={() => input.current?.click()}>
      Subir voz en off
    </Boton>
  );

  return (
    <section className="sq-tarjeta" aria-label={`Guion y propuesta de «${piece.title}»`}>
      <div className="sq-tarjeta-titulo">
        <h3 className="titulo-3">{piece.title}</h3>
        <Insignia tone={tone}>{word}</Insignia>
      </div>
      {KIND[kind] && <p className="nota">{KIND[kind]}</p>}
      {working && (
        <>
          <p className="cuerpo" role="status">
            {workNote(card)}
          </p>
          {progress?.percent ? <progress className="sq-carga-barra" max={100} value={progress.percent} aria-label="Avance del render" /> : <Progreso />}
        </>
      )}
      {status === 'lista' && <p className="cuerpo">El video está hecho con el guion y la propuesta que aprobaste.</p>}
      {reading && (
        <div className="sq-preproduccion">
          {guion && <Part title="Guion">{guion}</Part>}
          {tomas && <Part title="Tomas">{tomas}</Part>}
          {(deciding || consulting) && parts.map(({ titulo, texto }, index) => <Part key={index} title={titulo}>{texto}</Part>)}
        </div>
      )}
      {note && <p className="cuerpo">{note}</p>}
      {wantsVoice && (
        <input
          ref={input}
          type="file"
          accept={AUDIO}
          hidden
          onChange={({ target }) => {
            const file = target.files?.[0];
            if (file) upload(file);
            target.value = '';
          }}
        />
      )}
      {audio && (
        <div className={`sq-adjuntos-fila${audio.error ? ' sq-adjuntos-error' : ''}`} role={audio.error ? 'alert' : 'status'}>
          {!audio.error && (
            <span className="sq-adjuntos-estado">
              <span className="sq-adjuntos-giro" />
            </span>
          )}
          <span className="sq-adjuntos-datos">
            <span className="sq-adjuntos-nombre cuerpo">{audio.file.name}</span>
            <span className="sq-adjuntos-detalle nota">{audio.error || 'Subiendo'}</span>
          </span>
          {audio.error && (
            <Boton tone="texto" disabled={busy} onClick={() => upload(audio.file)}>
              Reintentar
            </Boton>
          )}
        </div>
      )}
      {recording.progress(wantsVideo)}
      {(failure || error) && (
        <p className="sq-tarjeta-error cuerpo" role="alert">
          {failure || error}
        </p>
      )}
      <div className="sq-tarjeta-acciones">
        {deciding && (
          <Boton tone="principal" disabled={busy} onClick={() => act('approve')}>
            {material && !material.ready ? 'Aprobar' : 'Aprobar y producir'}
          </Boton>
        )}
        {status === 'fallo' && (
          <Boton tone="principal" disabled={busy} onClick={() => act('retry')}>
            Reintentar
          </Boton>
        )}
        {wantsVoice && uploading(!deciding)}
        {wantsVideo && recording.button(!deciding)}
        {status === 'esperando' && parts.length > 0 && (
          <Boton tone="texto" aria-expanded={consulting} onClick={() => setConsulting(!consulting)}>
            {consulting ? 'Ocultar propuesta' : 'Ver propuesta'}
          </Boton>
        )}
        {!(deciding && (wantsVoice || wantsVideo)) && open(status === 'lista' ? 'Revisar video' : 'Abrir pieza', working || status === 'lista')}
      </div>
    </section>
  );
}
