import { type ReactNode, useState } from 'react';
import { appBase, type Card, type CopyRef, type Status, STATUS_LABEL } from '../api.ts';
import type { ThreadCard } from '../publicaciones.ts';
import { ASSIGNMENT_NAME } from '../trabajo.ts';
import { useAct } from '../useAct.ts';
import { Boton } from './Boton.tsx';
import { cambio, Colores } from './CambioDeArchivos.tsx';
import { Conexion } from './Conexion.tsx';
import { useEnvio } from './Destinos.tsx';
import { Enlace } from './Enlace.tsx';
import type { IconoName } from './Icono.tsx';
import type { Tono } from './Insignia.tsx';
import { Marco } from './Marco.tsx';
import { Muestra } from './Muestra.tsx';
import { createLabel, Ideas, Razones } from './Plan.tsx';
import { Preproduccion, preproductionLabel } from './Preproduccion.tsx';
import { Progreso } from './Progreso.tsx';
import { Publicacion } from './Publicacion.tsx';
import { type Rhythm, Rutina } from './Rutina.tsx';
import { Resultados } from './Resultados.tsx';
import { Eleccion, Selector } from './Selector.tsx';
import { Mosaico, Tarjeta } from './Tarjeta.tsx';
import './Tarjetas.css';
import { Miniatura, TarjetaDeTrabajo } from './Trabajo.tsx';
import { VerMas } from './VerMas.tsx';
import { VistaComponente } from './VistaComponente.tsx';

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
type DecisionProps = Omit<Parameters<typeof Tarjeta>[0], 'actions' | 'onPress' | 'thumb'> & {
  acts: Act[];
  /** Lo que identifica de qué trata, si la pieza no tiene imagen. */
  icon: ReactNode;
  piece: Card['piece'];
  copy?: CopyRef | null;
  /** Qué dice el botón que abre la pieza. */
  openLabel?: string;
  /** Si lo que se propone ya se ve completo más abajo. */
  pictured?: boolean;
  /** Otra acción de menor peso, después de las demás. */
  other?: ReactNode;
  onOpen: OpenPiece;
  onDone: () => void;
};

/** Una propuesta o un encargo en la tarjeta: pone sus acciones, la imagen de su pieza y cómo quedó cada destino. */
function Decision({ acts, icon, piece, copy, openLabel = 'Ver detalle', pictured, other, onOpen, onDone, error, children, ...shown }: DecisionProps) {
  const { act, busy, failure } = useAct(onDone);
  const sending = useEnvio(acts.length ? null : piece, onOpen, onDone);
  return (
    <Tarjeta
      {...shown}
      thumb={pictured ? null : piece?.image ? <Miniatura image={piece.image} /> : icon}
      error={error ?? failure}
      actions={(acts.length > 0 || piece || other) && (
        <>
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
          {other}
        </>
      )}
    >
      {sending?.rows}
      {children}
    </Tarjeta>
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
  card: ThreadCard;
  profile: string;
  /** El trabajo que está abierto en el panel. */
  work: string | null;
  /** Abre un trabajo en el panel. */
  onWork: (id: string) => void;
  /** El trabajo donde se ve la tarjeta, si es dentro de uno: no ofrece abrirlo. */
  within?: string;
  onOpen: OpenPiece;
  onSkill: OpenSkill;
  onDone: () => void;
};

/** Abre cómo se trabajó: qué se pidió, quién ayudó y qué contó quien lo hizo. */
export type VerTrabajo = (id: string, title: string) => ReactNode;

const assignmentTitle = ({ piece, kind, specialist }: Assignment) => piece?.title ?? (specialist ? `Encargo a «${specialist}»` : ASSIGNMENT_NAME[kind] ?? 'Encargo');

/** Cómo se nombra cada una para quien no la ve. */
function labelOf(card: ThreadCard): string {
  if (card.type === 'propuesta') return card.summary.title;
  if (card.type === 'preproduccion') return preproductionLabel(card);
  if (card.type === 'resultados') return 'Resultados';
  return card.type === 'encargo' ? assignmentTitle(card) : card.title;
}

/** Lo que va en el hilo: una caja que no cambia y, adentro, siempre la misma `Tarjeta`. Lo que escribe el agente llega como texto, nunca como interfaz. */
export function TarjetaDelHilo({ card, profile, work: opened, onWork, within, onOpen, onSkill, onDone }: Props) {
  const trabajo: VerTrabajo = (id, title) => id !== within && <VerMas label={`Ver trabajo: ${title}`} onClick={() => onWork(id)}>Ver trabajo</VerMas>;
  const underway = 'progress' in card ? card.progress : null;
  return (
    <Marco label={labelOf(card)} className="sq-tarjeta">
      {underway ? (
        <TarjetaDeTrabajo work={underway} opened={opened === underway.id} onOpen={onWork} />
      ) : card.type === 'publicacion' ? (
        <Publicacion card={card} profile={profile} onOpen={onOpen} onDone={onDone} />
      ) : card.type === 'conexion' ? (
        <Conexion card={card} profile={profile} onDone={onDone} />
      ) : card.type === 'resultados' ? (
        <Resultados card={card} onOpen={onOpen} />
      ) : card.type === 'preproduccion' ? (
        <Preproduccion card={card} profile={profile} trabajo={trabajo} onOpen={onOpen} onDone={onDone} />
      ) : card.type === 'propuesta' ? (
        <Propuesta card={card} profile={profile} trabajo={trabajo} onOpen={onOpen} onSkill={onSkill} onDone={onDone} />
      ) : (
        <Encargo card={card} profile={profile} trabajo={trabajo} onOpen={onOpen} onDone={onDone} />
      )}
    </Marco>
  );
}

/** El icono de lo que trata una propuesta que no tiene imagen. */
const PROPOSAL_ICON: Record<string, IconoName> = {
  montaje: 'video', producir: 'reproducir', crear_perfil: 'grupo', 'deshacer-memoria': 'idea', aprendizaje: 'idea', 'cambio-aprendizaje': 'idea', logo: 'imagen', recurso: 'imagen', 'estado-de-recurso': 'imagen',
  sonido: 'sonido', 'story-de-foto': 'celular', ajustar: 'rehacer', voz: 'microfono', grabacion: 'camara', 'recuperar-texto': 'texto', 'recuperar-visual': 'deshacer', 'version-de-video': 'video',
  plantilla: 'laminas', 'contexto-plantilla': 'laminas', especialista: 'grupo', skill: 'guion', 'cambio-de-skill': 'guion', pendientes: 'lista', rutina: 'reloj', 'estado-de-rutina': 'reloj',
};
const ASSIGNMENT_ICON: Record<string, IconoName> = { idea: 'idea', texto: 'texto', copy: 'texto', correccion: 'texto', investigacion: 'buscar', plan: 'calendario', 'guion-youtube': 'video', 'corte-youtube': 'video', 'final-youtube': 'video', 'resumen-de-video': 'video' };

type Inner<C> = Pick<Props, 'profile' | 'onOpen' | 'onDone'> & { card: C; trabajo: VerTrabajo };

/** Lo que se lee y se decide en una propuesta cuando nadie está trabajando en ella. */
function Propuesta({ card, profile, trabajo, onOpen, onSkill, onDone }: Inner<Proposal> & Pick<Props, 'onSkill'>) {
  const [choice, setChoice] = useState<string | null>(null);
  const [rhythm, setRhythm] = useState<Rhythm | null>(null);
  const { id, kind, summary, status, error, outcome, undone, piece, copy, work } = card;
  const open = status === 'propuesta';
  const done = piece && work && !work.busy;
  const path = `/profiles/${profile}/proposals/${id}`;
  // Se confirma lo que se ve: con una rutina, los días y la hora que quedaron en la tarjeta.
  const when = summary.routine && (rhythm ?? summary.routine);
  const chosen = when ?? (summary.choices && (choice ?? summary.choices.value));
  const acts: Act[] = open
    ? [
        { path: `${path}/confirm`, label: summary.confirm, tone: 'principal', ...(chosen && { body: { choice: when ? { days: when.days, time: when.time } : chosen } }), disabled: when && (!when.days.length || !when.time) },
        { path: `${path}/discard`, label: 'Descartar', tone: 'neutro' },
      ]
    : card.undoable
      ? [{ path: `${path}/undo`, label: 'Deshacer', tone: 'neutro' }]
      : [];
  /** Lo que se lee: en qué quedó la pieza; los archivos que cambian; el resultado; o lo que se propone, con su resumen si lo tiene. */
  function reading() {
    if (done) return { lead: stage(piece), text: work.notices.join('\n') };
    if (summary.change) return cambio(summary.change, open);
    if (outcome && kind !== 'montaje') return { text: outcome };
    const [text, ...notes] = (summary.short ?? summary.detail).split('\n');
    return summary.short ? { text, notes, full: summary.detail } : { text: summary.detail, notes: outcome ? [outcome] : [] };
  }
  return (
    <Decision
      title={summary.title}
      badge={work?.busy ? PROPOSAL_STATUS.confirmando : undone ? UNDONE : PROPOSAL_STATUS[status]}
      icon={<Mosaico icon={PROPOSAL_ICON[kind] ?? 'pagina'} />}
      pictured={open && !!summary.sample?.length}
      {...reading()}
      error={error ?? work?.error ?? null}
      acts={acts}
      piece={piece}
      copy={copy}
      openLabel={copy ? 'Revisar pieza' : undefined}
      other={summary.skill && (
        <Boton tone="texto" onClick={() => onSkill(id, summary.skill!.name)}>
          {kind === 'cambio-de-skill' ? 'Ver cambios' : 'Ver contenido'}
        </Boton>
      )}
      links={done && trabajo(`pieza-${piece.id}`, piece.title)}
      onOpen={onOpen}
      onDone={onDone}
    >
      {summary.change?.rows.length === 1 && <Colores colors={summary.change.rows[0].colors} />}
      {open && summary.sample && summary.sample.length > 0 && <Muestra images={summary.sample} />}
      {open && summary.routine && when && <Rutina routine={summary.routine} value={when} onChange={setRhythm} />}
      {open && summary.components?.map((component) => <VistaComponente key={component.name} {...component} />)}
      {open && summary.choices && (
        <Eleccion label={summary.choices.label}>
          <Selector label={summary.choices.label} value={choice ?? summary.choices.value} options={summary.choices.options} onChange={setChoice} />
        </Eleccion>
      )}
    </Decision>
  );
}

/** Lo que se lee y se decide en un encargo cuando nadie está trabajando en él. */
function Encargo({ card, profile, trabajo, onOpen, onDone }: Inner<Assignment>) {
  const [marked, setMarked] = useState<number[]>([]);
  const { id, kind, specialist, brief, status, running, worked, now, question, note, error, piece, copy, used, plan } = card;
  const path = `/profiles/${profile}/assignments/${id}`;
  const video = `${appBase}api${path}/video`;
  const done = status === 'hecho';
  const montage = kind === 'corte-youtube' || kind === 'final-youtube';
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
  function reading() {
    if (status === 'aclaracion') return { notes: [question ?? '', 'Responde en el chat para seguir.'].filter(Boolean) };
    if (!done) return { text: brief };
    const explained = plan && (plan.hypotheses.length > 0 || plan.ideas.length > 0);
    return {
      lead: plan ? plan.period : piece && stage(piece),
      text: note,
      notes: !plan && !piece && !kind.endsWith('-youtube') ? ['La pieza ya no está en este perfil.'] : [],
      more: explained || used.length ? { content: <>{plan && <Razones plan={plan} />}{used.length > 0 && <Usados used={used} />}</> } : null,
    };
  }
  return (
    <Decision
      title={assignmentTitle(card)}
      badge={[running ? 'En curso' : word, tone]}
      icon={<Mosaico icon={specialist ? 'grupo' : ASSIGNMENT_ICON[kind] ?? 'pagina'} />}
      {...reading()}
      error={error}
      acts={acts}
      piece={piece}
      copy={copy}
      openLabel={copy ? `Ver versión ${copy.number}` : undefined}
      links={worked && status !== 'aclaracion' && trabajo(`encargo-${id}`, assignmentTitle(card))}
      onOpen={onOpen}
      onDone={onDone}
    >
      {done && plan && plan.ideas.length > 0 && <Ideas plan={plan} chosen={chosen} onChoose={setMarked} onOpen={onOpen} />}
      {done && montage && (
        <>
          <video aria-label={ASSIGNMENT_NAME[kind]} src={video} controls playsInline preload="metadata" />
          <a className="sq-enlace" href={video} download={kind + '.mp4'}>Descargar MP4</a>
        </>
      )}
      {status === 'pendiente' && now && (
        <div className="sq-tarjeta-ahora">
          <p className="cuerpo" role="status">{now}</p>
          <Progreso />
        </div>
      )}
    </Decision>
  );
}
