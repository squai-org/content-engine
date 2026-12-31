import { type ReactNode, useState } from 'react';
import { appBase, type Card, type CopyRef, type Status, STATUS_LABEL } from '../api.ts';
import { Boton } from './Boton.tsx';
import { CambioDeArchivos, VerCambios } from './CambioDeArchivos.tsx';
import { Conexion } from './Conexion.tsx';
import { useEnvio } from './Destinos.tsx';
import { Enlace } from './Enlace.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import { Marco } from './Marco.tsx';
import { Muestra } from './Muestra.tsx';
import { createLabel, Plan } from './Plan.tsx';
import { Preproduccion, preproductionLabel } from './Preproduccion.tsx';
import { Progreso } from './Progreso.tsx';
import { type Rhythm, Rutina } from './Rutina.tsx';
import { Resultados } from './Resultados.tsx';
import { ASSIGNMENT_NAME } from '../trabajo.ts';
import { useAct } from '../useAct.ts';
import { statements } from '../writing.ts';
import { Eleccion, Selector } from './Selector.tsx';
import { Recorte } from './Recorte.tsx';
import { Miniatura, TarjetaDeTrabajo } from './Trabajo.tsx';
import { VistaComponente } from './VistaComponente.tsx';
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
/** Un plan y el encargo a un especialista propio no son una pieza: su estado va en masculino. */
const PLAN_STATUS = { ...ASSIGNMENT_STATUS, hecho: ['Listo', 'exito'], cancelado: ['Detenido', 'neutra'] } satisfies typeof ASSIGNMENT_STATUS;
const PROPOSAL_STATUS: Record<Proposal['status'], [string, Tono]> = {
  propuesta: ['Por confirmar', 'advertencia'],
  confirmando: ['En curso', 'acento'],
  confirmada: ['Confirmada', 'exito'],
  fallida: ['Falló', 'error'],
  descartada: ['Descartada', 'neutra'],
  vencida: ['Desactualizada', 'neutra'],
  reemplazada: ['Reemplazada', 'neutra'],
};

const UNDONE: [string, Tono] = ['Deshecha', 'neutra'];

/** Si algo del hilo sigue avanzando sin la persona. */
export const working = (card: Card) =>
  card.type === 'preproduccion' ? card.status === 'escribiendo' || card.status === 'produciendo' : card.type === 'encargo' ? card.status === 'pendiente' : card.type === 'propuesta' && (card.status === 'confirmando' || !!card.work?.busy);

/** Un instante, en segundos, del video que tenía la pieza en esa versión. */
export type Momento = { version: number; at: number };
/** Abre una pieza en el centro; con `copy`, en esa versión del texto de un canal; y con `moment`, en ese instante del video. */
export type OpenPiece = (item: string, copy?: CopyRef | null, slide?: number, moment?: Momento) => void;
/** Abre en el centro lo que trae la skill que una propuesta quiere instalar o cambiar. */
export type OpenSkill = (proposal: string, name: string) => void;

type Act = { path: string; label: string; tone?: 'principal' | 'neutro' | 'texto'; body?: object; disabled?: boolean };
type FrameProps = {
  title: string;
  badge: [string, Tono];
  error: string | null;
  acts: Act[];
  piece: Card['piece'];
  copy?: CopyRef | null;
  /** Qué dice el botón que abre la pieza. */
  openLabel?: string;
  /** Otra acción de menor peso, después de las demás. */
  more?: ReactNode;
  onOpen: OpenPiece;
  onDone: () => void;
  children: ReactNode;
};

/** Lo de adentro de una propuesta o un encargo: de qué trata, en qué va y qué se puede hacer. */
function Frame({ title, badge: [word, tone], error, acts, piece, copy, openLabel = 'Ver detalle', more, onOpen, onDone, children }: FrameProps) {
  const { act, busy, failure } = useAct(onDone);
  const sending = useEnvio(acts.length ? null : piece, onOpen, onDone);
  const problem = error ?? failure;
  const image = piece?.image;
  return (
    <>
      {image && <Miniatura image={image} />}
      <div className="sq-tarjeta-cuerpo">
        <div className="sq-tarjeta-titulo">
          <h3 className="titulo-3">{title}</h3>
          <Insignia tone={tone}>{word}</Insignia>
        </div>
        {children}
        {sending?.rows}
        {problem && (
          <p className="sq-tarjeta-error cuerpo" role="alert">
            {problem}
          </p>
        )}
        {(acts.length > 0 || piece || more) && (
          <div className="sq-tarjeta-acciones">
            {acts.map((each) => (
              <Boton key={each.path} tone={each.tone} disabled={busy || each.disabled} onClick={() => act([each.path], each.body)}>
                {each.label}
              </Boton>
            ))}
            {sending?.button}
            {piece && (
              <Boton tone={acts.length || sending?.button ? 'texto' : 'neutro'} onClick={() => onOpen(piece.id, copy)}>
                {openLabel}
              </Boton>
            )}
            {more}
          </div>
        )}
      </div>
    </>
  );
}

/** Las etapas que se dicen sin «en»: «Pieza programada». */
const PLAIN_STAGES: Status[] = ['esperando-material', 'produciendo', 'aprobada', 'publicando', 'publicada'];
/** En qué va la pieza, como «Pieza en revisión». */
const stage = ({ status }: NonNullable<Card['piece']>) =>
  `Pieza ${PLAIN_STAGES.includes(status) ? '' : 'en '}${STATUS_LABEL[status].toLowerCase().replace(/^en /, '')}`;

/** Los materiales que se usaron, con su versión, y su relación con el pedido. */
export function Usados({ used }: Pick<Assignment, 'used'>) {
  return (
    <ul className="sq-tarjeta-usados" aria-label="Materiales usados">
      {used.map(({ id, title, reason, changed, saved, url }) => (
        <li key={id}>
          <strong>{url ? <Enlace href={url}>{title}</Enlace> : title}</strong>
          {saved && `, versión ${saved}`}
          {reason && `: ${reason}`}
          {changed && ' (cambió después de usarse)'}
        </li>
      ))}
    </ul>
  );
}

type Props = {
  card: Card;
  profile: string;
  /** El trabajo que está abierto en el panel. */
  work: string | null;
  /** Abre un trabajo en el panel. */
  onWork: (id: string) => void;
  onOpen: OpenPiece;
  onSkill: OpenSkill;
  onDone: () => void;
};

const assignmentTitle = ({ piece, kind, specialist }: Assignment) => piece?.title ?? (specialist ? `Encargo a «${specialist}»` : ASSIGNMENT_NAME[kind] ?? 'Encargo');

/** Una tarjeta del hilo. Solo existen estas y la de una publicación (`Publicacion.tsx`): lo que escribe el agente llega como texto, nunca como interfaz. */
export function Tarjeta({ card, profile, work: opened, onWork, onOpen, onSkill, onDone }: Props) {
  if (card.type === 'conexion') return <Conexion card={card} profile={profile} onDone={onDone} />;
  if (card.type === 'resultados') return <Resultados card={card} onOpen={onOpen} />;
  const label = card.type === 'propuesta' ? card.summary.title : card.type === 'preproduccion' ? preproductionLabel(card) : assignmentTitle(card);
  const underway = card.progress;
  const image = card.type !== 'preproduccion' && card.piece?.image;
  return (
    <Marco label={label} className={underway ? 'sq-curso-marco' : `sq-tarjeta${image ? ' sq-tarjeta-con-imagen' : ''}`}>
      {underway ? (
        <TarjetaDeTrabajo work={underway} opened={opened === underway.id} onOpen={onWork} />
      ) : card.type === 'preproduccion' ? (
        <Preproduccion card={card} profile={profile} onOpen={onOpen} onDone={onDone} />
      ) : (
        <Contenido card={card} profile={profile} onOpen={onOpen} onSkill={onSkill} onDone={onDone} />
      )}
    </Marco>
  );
}

/** Lo que se lee y se decide en una propuesta o un encargo cuando nadie está trabajando en él. */
function Contenido({ card, profile, onOpen, onSkill, onDone }: Pick<Props, 'profile' | 'onOpen' | 'onSkill' | 'onDone'> & { card: Proposal | Assignment }) {
  const [marked, setMarked] = useState<number[]>([]);
  const [choice, setChoice] = useState<string | null>(null);
  const [rhythm, setRhythm] = useState<Rhythm | null>(null);
  if (card.type === 'propuesta') {
    const { id, kind, summary, status, error, outcome, undone, piece, copy, work } = card;
    const { change } = summary;
    const done = piece && work && !work.busy;
    const path = `/profiles/${profile}/proposals/${id}`;
    // Se confirma lo que se ve: con una rutina, los días y la hora que quedaron en la tarjeta.
    const when = summary.routine && (rhythm ?? summary.routine);
    const chosen = when ?? (summary.choices && (choice ?? summary.choices.value));
    const said = kind === 'montaje' ? summary.detail : outcome ?? summary.detail;
    // De un ajuste se lee su primera línea, que resume el cambio; de lo demás, cada cosa que se confirma.
    const start = kind === 'ajustar' ? undefined : said === summary.detail && summary.short ? summary.short : statements(said);
    const acts: Act[] =
      status === 'propuesta'
        ? [
            { path: `${path}/confirm`, label: summary.confirm, tone: 'principal', ...(chosen && { body: { choice: when ? { days: when.days, time: when.time } : chosen } }), disabled: when && (!when.days.length || !when.time) },
            { path: `${path}/discard`, label: 'Descartar', tone: 'neutro' },
          ]
        : card.undoable
          ? [{ path: `${path}/undo`, label: 'Deshacer', tone: 'neutro' }]
          : [];
    return (
      <Frame title={summary.title} badge={work?.busy ? PROPOSAL_STATUS.confirmando : undone ? UNDONE : PROPOSAL_STATUS[status]} error={error ?? work?.error ?? null} acts={acts} piece={piece} copy={copy} openLabel={copy ? 'Revisar pieza' : undefined} more={change && change.texts.length > 0 && <VerCambios title={summary.title} change={change} />} onOpen={onOpen} onDone={onDone}>
        {change ? <CambioDeArchivos change={change} open={status === 'propuesta'} /> : !done && <Recorte text={said} start={start} />}
        {summary.skill && (
          <span className="sq-recorte-mas">
            <Boton tone="texto" onClick={() => onSkill(id, summary.skill!.name)}>
              {kind === 'cambio-de-skill' ? 'Ver cambios' : 'Ver contenido'}
            </Boton>
          </span>
        )}
        {kind === 'montaje' && outcome && <p className="nota">{outcome}</p>}
        {work?.notices.map((notice) => <Recorte key={notice} text={notice} />)}
        {done && <p className="nota">{stage(piece)}</p>}
        {status === 'propuesta' && summary.sample && summary.sample.length > 0 && <Muestra images={summary.sample} />}
        {status === 'propuesta' && summary.routine && when && <Rutina routine={summary.routine} value={when} onChange={setRhythm} />}
        {status === 'propuesta' && summary.components?.map((component) => <VistaComponente key={component.name} {...component} />)}
        {status === 'propuesta' && summary.choices && (
          <Eleccion label={summary.choices.label}>
            <Selector label={summary.choices.label} value={choice ?? summary.choices.value} options={summary.choices.options} onChange={setChoice} />
          </Eleccion>
        )}
      </Frame>
    );
  }
  const { id, kind, specialist, brief, status, running, now, question, note, error, piece, copy, used, plan } = card;
  const path = `/profiles/${profile}/assignments/${id}`;
  const video = `${appBase}api${path}/video`;
  // Una idea que ya es pieza deja de estar marcada, también si se creó desde el chat.
  const open = plan?.ideas.filter((idea) => !idea.piece).map(({ number }) => number) ?? [];
  const chosen = open.filter((number) => marked.includes(number));
  const acts: Act[] =
    status === 'pendiente'
      ? [{ path: `${path}/cancel`, label: 'Detener' }]
      : status === 'fallido' || status === 'cancelado'
        ? [{ path: `${path}/retry`, label: 'Reintentar' }]
        : open.length
          ? [{ path: `${path}/pieces`, label: createLabel(chosen.length), tone: 'principal', body: { ideas: chosen }, disabled: !chosen.length }]
          : [];
  const [word, tone] = (kind === 'plan' || specialist ? PLAN_STATUS : ASSIGNMENT_STATUS)[status];
  return (
    <Frame title={assignmentTitle(card)} badge={[running ? 'En curso' : word, tone]} error={error} acts={acts} piece={piece} copy={copy} openLabel={copy ? `Ver versión ${copy.number}` : undefined} onOpen={onOpen} onDone={onDone}>
      {status === 'hecho' ? (
        <>
          {plan ? <Plan plan={plan} summary={note} chosen={chosen} onChoose={setMarked} onOpen={onOpen} /> : <p className="cuerpo">{note}</p>}
          {(kind === 'corte-youtube' || kind === 'final-youtube') && (
            <>
              <video aria-label={ASSIGNMENT_NAME[kind]} src={video} controls playsInline preload="metadata" />
              <a className="sq-enlace" href={video} download={kind + '.mp4'}>Descargar MP4</a>
            </>
          )}
          {!plan && !kind.endsWith('-youtube') && <p className="nota">{piece ? stage(piece) : 'La pieza ya no está en este perfil.'}</p>}
          {used.length > 0 && <Usados used={used} />}
        </>
      ) : status === 'aclaracion' ? (
        <>
          <p className="cuerpo">{question}</p>
          <p className="nota">Responde en el chat para seguir.</p>
        </>
      ) : (
        <>
          <Recorte text={brief} />
          {now && (
            <div className="sq-tarjeta-ahora">
              <p className="cuerpo" role="status">{now}</p>
              <Progreso />
            </div>
          )}
        </>
      )}
    </Frame>
  );
}
