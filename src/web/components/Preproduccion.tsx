import { type ReactNode, useRef, useState } from 'react';
import { api, type Card, uploadMaterial } from '../api.ts';
import './Adjuntos.css';
import { Boton } from './Boton.tsx';
import './CargaVideo.css';
import { useEnvio } from './Destinos.tsx';
import { useGrabacion } from './Grabacion.tsx';
import type { Tono } from './Insignia.tsx';
import { Mosaico, Tarjeta } from './Tarjeta.tsx';
import type { OpenPiece, VerTrabajo } from './Tarjetas.tsx';
import { Miniatura } from './Trabajo.tsx';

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

/** Cómo se nombra su tarjeta para quien no la ve. */
export const preproductionLabel = ({ piece }: Pick<Preproduction, 'piece'>) => `Guion y propuesta de «${piece.title}»`;

type Props = { card: Preproduction; profile: string; trabajo: VerTrabajo; onOpen: OpenPiece; onDone: () => void };

/** El guion y la propuesta de un video, con su única aprobación, y lo que quedó. Mientras alguien trabaja en él, el hilo muestra su `TarjetaDeTrabajo`. */
export function Preproduccion({ card, profile, trabajo, onOpen, onDone }: Props) {
  const { piece, kind, status, version, guion, tomas, parts, material, error, copy } = card;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  /** La voz que se está subiendo o la que no se pudo subir, para reintentarla sin elegirla otra vez. */
  const [audio, setAudio] = useState<{ file: File; error: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const sending = useEnvio(status === 'lista' ? piece : null, onOpen, onDone);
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
  const missing = reading && material && !material.ready ? material.kind : null;
  const wantsVoice = missing === 'voz';
  const wantsVideo = missing === 'video';
  const note = materialNote(card);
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

  /** Lo que se aprueba, y después se lee al grabar: una línea de cada cosa y lo demás aparte. */
  const items = reading
    ? [
        ...(guion ? [{ title: 'Guion', text: guion }] : []),
        ...(tomas ? [{ title: 'Tomas', text: tomas }] : []),
        ...(parts.length
          ? [{ title: 'Propuesta', text: parts[0].texto, full: parts.map(({ titulo, texto }) => `### ${titulo}\n\n${texto}`).join('\n\n') }]
          : []),
      ]
    : [];
  return (
    <Tarjeta
      title={piece.title}
      badge={BADGE[status]}
      thumb={piece.image ? <Miniatura image={piece.image} /> : <Mosaico icon="video" />}
      text={status === 'lista' ? 'Hecho con el guion y la propuesta que aprobaste.' : KIND[kind]}
      notes={note ? [note] : []}
      items={items}
      error={failure || error}
      links={trabajo(`pieza-${piece.id}`, piece.title)}
      actions={
        <>
          {sending?.button}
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
          {!(deciding && (wantsVoice || wantsVideo)) && open(status === 'lista' || copy ? 'Revisar video' : 'Ver detalle', status === 'lista' && !sending?.button)}
        </>
      }
    >
      {sending?.rows}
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
    </Tarjeta>
  );
}
