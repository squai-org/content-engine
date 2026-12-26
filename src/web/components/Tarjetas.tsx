import { type ReactNode, useState } from 'react';
import { api, type Card, type CopyRef, type Status, STATUS_LABEL } from '../api.ts';
import { Boton } from './Boton.tsx';
import { Conexion } from './Conexion.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import { Resultados } from './Resultados.tsx';
import { Salida } from './Salida.tsx';
import './Tarjetas.css';

type Assignment = Extract<Card, { type: 'encargo' }>;
type Proposal = Extract<Card, { type: 'propuesta' }>;

const ASSIGNMENT_STATUS: Record<Assignment['status'], [string, Tono]> = {
  pendiente: ['En cola', 'acento'],
  aclaracion: ['Falta un dato', 'advertencia'],
  hecho: ['Lista', 'exito'],
  fallido: ['Falló', 'error'],
  cancelado: ['Detenida', 'neutra'],
};
/** Cómo se llama en el hilo lo que se encargó, mientras no tiene título propio. */
const ASSIGNMENT_NAME: Record<string, string> = { idea: 'Idea nueva', texto: 'Texto nuevo', correccion: 'Otra versión del texto' };
const PROPOSAL_STATUS: Record<Proposal['status'], [string, Tono]> = {
  propuesta: ['Por confirmar', 'advertencia'],
  confirmando: ['En curso', 'acento'],
  confirmada: ['Confirmada', 'exito'],
  fallida: ['Falló', 'error'],
  descartada: ['Descartada', 'neutra'],
  vencida: ['Desactualizada', 'neutra'],
  reemplazada: ['Reemplazada', 'neutra'],
};

/** Si algo del hilo sigue avanzando sin la persona. */
export const working = (card: Card) =>
  card.type === 'encargo' ? card.status === 'pendiente' : card.type === 'propuesta' && (card.status === 'confirmando' || !!card.work?.busy);

/** Abre una pieza; con `copy`, en esa versión del texto de un canal. */
export type OpenPiece = (item: string, copy?: CopyRef | null) => void;
type Act = { path: string; label: string; tone?: 'principal' | 'neutro' | 'texto' };
type FrameProps = {
  title: string;
  badge: [string, Tono];
  error: string | null;
  acts: Act[];
  piece: Card['piece'];
  copy?: CopyRef | null;
  /** Qué dice el botón que abre la pieza. */
  openLabel?: string;
  onOpen: OpenPiece;
  onDone: () => void;
  children: ReactNode;
};

function Frame({ title, badge: [word, tone], error, acts, piece, copy, openLabel = 'Abrir pieza', onOpen, onDone, children }: FrameProps) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  async function act(path: string) {
    setBusy(true);
    setFailure('');
    try {
      await api(path, 'POST');
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    setBusy(false);
    // También tras un fallo: el servidor pudo cambiar el estado, como en una propuesta que ya no está al día.
    onDone();
  }
  const problem = error ?? failure;
  return (
    <section className="sq-tarjeta" aria-label={title}>
      <div className="sq-tarjeta-titulo">
        <h3 className="titulo-3">{title}</h3>
        <Insignia tone={tone}>{word}</Insignia>
      </div>
      {children}
      {problem && (
        <p className="sq-tarjeta-error cuerpo" role="alert">
          {problem}
        </p>
      )}
      {(acts.length > 0 || piece) && (
        <div className="sq-tarjeta-acciones">
          {acts.map(({ path, label, tone }) => (
            <Boton key={path} tone={tone} disabled={busy} onClick={() => act(path)}>
              {label}
            </Boton>
          ))}
          {piece && (
            <Boton tone={acts.length ? 'texto' : 'neutro'} onClick={() => onOpen(piece.id, copy)}>
              {openLabel}
            </Boton>
          )}
        </div>
      )}
    </section>
  );
}

/** Las etapas que se dicen sin «en»: «Pieza programada». */
const PLAIN_STAGES: Status[] = ['esperando-material', 'produciendo', 'aprobada', 'publicando', 'publicada'];
/** En qué va la pieza, como «Pieza en revisión». */
const stage = ({ status }: NonNullable<Card['piece']>) =>
  `Pieza ${PLAIN_STAGES.includes(status) ? '' : 'en '}${STATUS_LABEL[status].toLowerCase().replace(/^en /, '')}`;

/** Los materiales que se usaron y su relación con el pedido. */
export function Usados({ used }: Pick<Assignment, 'used'>) {
  return (
    <ul className="sq-tarjeta-usados" aria-label="Materiales usados">
      {used.map(({ id, title, reason, changed }) => (
        <li key={id}>
          <strong>{title}</strong>
          {reason && `: ${reason}`}
          {changed && ' (cambió después de usarse)'}
        </li>
      ))}
    </ul>
  );
}

type Props = { card: Card; profile: string; onOpen: OpenPiece; onDone: () => void };

/** Una tarjeta del hilo. Solo existen estas: lo que escribe el agente llega como texto, nunca como interfaz. */
export function Tarjeta({ card, profile, onOpen, onDone }: Props) {
  if (card.type === 'propuesta') {
    const { id, summary, status, error, outcome, piece, copy, work } = card;
    const done = piece && work && !work.busy;
    const path = `/profiles/${profile}/proposals/${id}`;
    const acts: Act[] =
      status === 'propuesta'
        ? [
            { path: `${path}/confirm`, label: summary.confirm, tone: 'principal' },
            { path: `${path}/discard`, label: 'Descartar', tone: 'neutro' },
          ]
        : [];
    return (
      <Frame title={summary.title} badge={work?.busy ? PROPOSAL_STATUS.confirmando : PROPOSAL_STATUS[status]} error={error ?? work?.error ?? null} acts={acts} piece={piece} copy={copy} openLabel={copy ? 'Revisar pieza' : undefined} onOpen={onOpen} onDone={onDone}>
        {!done && <p className="sq-tarjeta-pedido cuerpo">{outcome ?? summary.detail}</p>}
        {work?.notices.map((notice) => <p key={notice} className="sq-tarjeta-pedido cuerpo">{notice}</p>)}
        {done && <p className="nota">{stage(piece)}</p>}
        {status === 'propuesta' && summary.output && <Salida output={summary.output} />}
      </Frame>
    );
  }
  if (card.type === 'conexion') return <Conexion card={card} profile={profile} onDone={onDone} />;
  if (card.type === 'resultados') return <Resultados card={card} onOpen={onOpen} />;
  const { id, kind, brief, status, running, question, note, error, piece, copy, used } = card;
  const path = `/profiles/${profile}/assignments/${id}`;
  const acts: Act[] =
    status === 'pendiente'
      ? [{ path: `${path}/cancel`, label: 'Detener' }]
      : status === 'fallido' || status === 'cancelado'
        ? [{ path: `${path}/retry`, label: 'Reintentar' }]
        : [];
  const [word, tone] = ASSIGNMENT_STATUS[status];
  return (
    <Frame title={piece?.title ?? ASSIGNMENT_NAME[kind] ?? 'Encargo'} badge={[running ? 'En curso' : word, tone]} error={error} acts={acts} piece={piece} copy={copy} openLabel={copy ? `Ver versión ${copy.number}` : undefined} onOpen={onOpen} onDone={onDone}>
      {status === 'hecho' ? (
        <>
          <p className="cuerpo">{note}</p>
          <p className="nota">{piece ? stage(piece) : 'La pieza ya no está en este perfil.'}</p>
          {used.length > 0 && <Usados used={used} />}
        </>
      ) : status === 'aclaracion' ? (
        <>
          <p className="cuerpo">{question}</p>
          <p className="nota">Responde en el chat para seguir.</p>
        </>
      ) : (
        <p className="sq-tarjeta-pedido cuerpo">{brief}</p>
      )}
    </Frame>
  );
}
