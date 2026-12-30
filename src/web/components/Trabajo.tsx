import { useState } from 'react';
import { api, type CopyRef, FORMAT_LABEL, type Pending, type Work, type WorkBoard, type WorkDetail, type WorkHelper } from '../api.ts';
import { helperLine, isActive, useWorkDetail, WORK_STATUS, workLine, workTitle } from '../trabajo.ts';
import { Markdown } from '../ui.tsx';
import { spent } from '../writing.ts';
import { Hecho, useElapsed } from './Actividad.tsx';
import { Boton } from './Boton.tsx';
import './CargaVideo.css';
import { Icono } from './Icono.tsx';
import { Insignia } from './Insignia.tsx';
import { PanelLateral } from './PanelLateral.tsx';
import { Progreso } from './Progreso.tsx';
import './Trabajo.css';

/** Lo que lleva, contado aquí entre un aviso del servidor y otro. */
function Tiempo({ work: { seconds, status } }: { work: Pick<Work, 'seconds' | 'status'> }) {
  const elapsed = useElapsed(seconds ?? 0, status === 'en-curso');
  return seconds === null ? null : <span className="sq-actividad-tiempo cuerpo" aria-hidden={status === 'en-curso'}>{spent(elapsed)}</span>;
}

/** Progreso de la IA del kit: qué hace, cuánto lleva y la barra. Sin un porcentaje informado, la barra no promete cuánto falta. */
export function Avance({ work }: { work: Work }) {
  const running = work.status === 'en-curso';
  return (
    <span className="sq-avance">
      <span className="sq-actividad-ahora cuerpo">
        <span>{workLine(work)}</span>
        {running && <Tiempo work={work} />}
      </span>
      {running && (work.percent ? <progress className="sq-carga-barra" max={100} value={work.percent} aria-label="Avance del render" /> : <Progreso />)}
    </span>
  );
}

type CardProps = {
  work: Work;
  /** Cómo se nombra la tarjeta para quien no la ve. */
  label?: string;
  opened: boolean;
  onOpen: (id: string) => void;
};

/** Lo que alguien está haciendo, en corto. Tarjeta clicable del kit: abre su detalle en el panel. */
export function TarjetaDeTrabajo({ work, label, opened, onOpen }: CardProps) {
  const [word, tone] = WORK_STATUS[work.status];
  const title = workTitle(work);
  return (
    <section className="sq-publicacion" aria-label={label ?? title}>
      <button type="button" className={`sq-tarjeta sq-tarjeta-clicable${opened ? ' sq-publicacion-abierta' : ''}`} aria-expanded={opened} onClick={() => onOpen(work.id)}>
        <span className="sq-tarjeta-titulo">
          <span className="titulo-3">{title}</span>
          <Insignia tone={tone}>{word}</Insignia>
        </span>
        <Avance work={work} />
        <span className="sq-tarjeta-flecha">
          <Icono name="flecha" size={20} />
        </span>
      </button>
      {/* Dentro de un botón un lector no anuncia los cambios. */}
      <span className="sq-chat-oculto" role="status">{workLine(work)}</span>
    </section>
  );
}

const MARK = { 'en-curso': 'sq-trabajo-vivo', 'en-espera': 'sq-trabajo-espera', reintento: 'sq-trabajo-espera' } as const;

function Marca({ status }: Pick<Work, 'status'>) {
  if (status in MARK) return <span className={`sq-trabajo-marca ${MARK[status as keyof typeof MARK]}`} />;
  return (
    <span className={`sq-trabajo-marca sq-trabajo-${status}`}>
      <Icono name={status === 'hecho' ? 'check' : status === 'fallido' ? 'alerta' : 'detener'} />
    </span>
  );
}

function Fila({ work, onOpen }: { work: Work; onOpen: (id: string) => void }) {
  return (
    <li>
      <button type="button" className="sq-trabajo-fila" onClick={() => onOpen(work.id)}>
        <Marca status={work.status} />
        <span className="sq-trabajo-texto">
          <span className="etiqueta">{workTitle(work)}</span>
          <span className="cuerpo">{workLine(work)}</span>
        </span>
        {work.status === 'en-curso' && <Tiempo work={work} />}
        <Icono name="derecha" />
      </button>
    </li>
  );
}

function Grupo({ title, works, onOpen }: { title: string; works: Work[]; onOpen: (id: string) => void }) {
  if (!works.length) return null;
  return (
    <section className="sq-trabajo-grupo" aria-label={title}>
      <h3 className="etiqueta">{title}</h3>
      <ul className="sq-trabajo-lista">
        {works.map((work) => <Fila key={work.id} work={work} onOpen={onOpen} />)}
      </ul>
    </section>
  );
}

type EsperanProps = Pick<WorkBoard, 'pending' | 'proposals'> & { timezone: string; onOpen: (item: string) => void; onThread: (id: string) => void };

function Esperan({ pending, proposals, timezone, onOpen, onThread }: EsperanProps) {
  const when = (iso: string) => new Intl.DateTimeFormat('es', { timeZone: timezone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  if (!pending.length && !proposals.length) return null;
  return (
    <section className="sq-trabajo-grupo" aria-label="Te esperan">
      <h3 className="etiqueta">Te esperan</h3>
      <ul className="sq-trabajo-lista">
        {proposals.map(({ id, title, updated_at }) => (
          <li key={id}>
            <button type="button" className="sq-trabajo-fila" onClick={() => onThread(id)}>
              <span className="sq-trabajo-texto">
                <span className="etiqueta">{title}</span>
                <span className="cuerpo">{`Responder al coordinador · Rutina · ${when(updated_at)}`}</span>
              </span>
              <Icono name="derecha" />
            </button>
          </li>
        ))}
        {pending.map(({ item, reason }) => (
          <li key={item.id}>
            <button type="button" className="sq-trabajo-fila" onClick={() => onOpen(item.id)}>
              <span className="sq-trabajo-texto">
                <span className="etiqueta">{item.title}</span>
                <span className="cuerpo">{[reason, FORMAT_LABEL[item.format], item.scheduled_at && when(item.scheduled_at)].filter(Boolean).join(' · ')}</span>
              </span>
              <Icono name="derecha" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

type PanelProps = {
  profile: string;
  timezone: string;
  board: WorkBoard | null;
  /** Si el trabajo no se pudo leer. */
  failure: string;
  /** El que se mira por dentro; sin él, la lista. */
  selected: string | null;
  /** Se abrió solo: no le quita el foco a lo que la persona hacía. */
  quiet: boolean;
  onSelect: (id: string | null) => void;
  onOpenPiece: (item: string, copy?: CopyRef | null) => void;
  /** Abre el hilo donde una rutina dejó su propuesta. */
  onThread: (id: string) => void;
  /** Se detuvo o se repitió algo. */
  onChanged: () => void;
  onClose: () => void;
};

/** Lo que corre aparte del chat, en el Panel lateral del kit: la lista y, al elegir uno, cómo va por dentro. */
export function PanelTrabajo({ selected, ...props }: PanelProps) {
  return selected ? <Detalle key="detalle" id={selected} {...props} /> : <Lista key="lista" {...props} />;
}

function Lista({ board, timezone, failure, quiet, onSelect, onOpenPiece, onThread, onClose }: Omit<PanelProps, 'selected'>) {
  const empty = board && !board.pending.length && !board.proposals.length && !board.running.length && !board.waiting.length && !board.ended.length;
  return (
    <PanelLateral title="Trabajo" quiet={quiet} onClose={onClose}>
      {!board && (
        <p className={failure ? 'sq-trabajo-error cuerpo' : 'sq-trabajo-nada cuerpo'} role={failure ? 'alert' : 'status'}>
          {failure || 'Cargando el trabajo…'}
        </p>
      )}
      {empty && <p className="sq-trabajo-nada cuerpo">No hay nada en curso.</p>}
      {board && (
        <>
          <Esperan pending={board.pending} proposals={board.proposals} timezone={timezone} onOpen={onOpenPiece} onThread={onThread} />
          <Grupo title="En curso" works={board.running} onOpen={onSelect} />
          <Grupo title="En espera" works={board.waiting} onOpen={onSelect} />
          <Grupo title="Terminados hoy" works={board.ended} onOpen={onSelect} />
        </>
      )}
    </PanelLateral>
  );
}

/** Quienes ayudaron en un trabajo. La fila es la de la lista del panel. */
function Ayudantes({ helpers, onOpen }: { helpers: WorkHelper[]; onOpen: (id: string) => void }) {
  if (!helpers.length) return null;
  return (
    <section className="sq-trabajo-grupo" aria-label="Subagentes">
      <h3 className="etiqueta">Subagentes</h3>
      <ul className="sq-trabajo-lista">
        {helpers.map((helper) => (
          <li key={helper.id}>
            <button type="button" className="sq-trabajo-fila" onClick={() => onOpen(helper.id)}>
              <Marca status={helper.status} />
              <span className="sq-trabajo-texto">
                <span className="etiqueta">{helper.title}</span>
                <span className="cuerpo">{helperLine(helper)}</span>
              </span>
              <Tiempo work={helper} />
              <Icono name="derecha" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Un subagente por dentro. Solo se lee: para cambiar algo se le habla al coordinador. */
function Ayudante({ helper, onBack, onClose }: { helper: WorkHelper; onBack: () => void; onClose: () => void }) {
  const { title, status, brief, steps, found } = helper;
  const [word, tone] = WORK_STATUS[status];
  const running = status === 'en-curso';
  return (
    <PanelLateral title={title} badge={<Insignia tone={tone}>{word}</Insignia>} onBack={onBack} onClose={onClose}>
      <div className="sq-avance" role={running ? 'status' : undefined}>
        <span className="sq-actividad-ahora cuerpo">
          <span>{helperLine(helper)}</span>
          <Tiempo work={helper} />
        </span>
        {running && <Progreso />}
      </div>
      {brief && (
        <section className="sq-trabajo-grupo" aria-label="Lo que le pidieron">
          <h3 className="etiqueta">Lo que le pidieron</h3>
          <p className="sq-trabajo-encargo cuerpo">{brief}</p>
        </section>
      )}
      {steps.length > 0 && (
        <section className="sq-trabajo-grupo">
          <h3 className="etiqueta">Lo que hizo</h3>
          <Hecho steps={steps} />
        </section>
      )}
      {found && (
        <section className="sq-trabajo-grupo" aria-label="Lo que encontró">
          <h3 className="etiqueta">Lo que encontró</h3>
          <div className="cuerpo">
            <Markdown source={found} />
          </div>
        </section>
      )}
    </PanelLateral>
  );
}

function Detalle({ id, profile, board, quiet, onSelect, onOpenPiece, onChanged, onClose }: Omit<PanelProps, 'selected' | 'timezone' | 'onThread'> & { id: string }) {
  // Al repetirlo desde el chat, la lista se entera antes.
  const listed = [...(board?.running ?? []), ...(board?.waiting ?? [])].some((work) => work.id === id);
  const { value: work, error, set } = useWorkDetail(profile, id, String(listed));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  /** El subagente que se mira por dentro. */
  const [inside, setInside] = useState<string | null>(null);
  async function act(action: 'stop' | 'retry') {
    setBusy(true);
    setFailure('');
    try {
      const next = await api<WorkDetail>(`/profiles/${profile}/work/${id}/${action}`, 'POST');
      // Un trabajo de la semana se repite como otro.
      if (next.id === id) set(next);
      else onSelect(next.id);
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    setBusy(false);
    onChanged();
  }
  const back = () => onSelect(null);
  if (!work) {
    return (
      <PanelLateral title="Trabajo" quiet={quiet} onBack={back} onClose={onClose}>
        <p className={error ? 'sq-trabajo-error cuerpo' : 'sq-trabajo-nada cuerpo'} role={error ? 'alert' : 'status'}>
          {error || 'Cargando el trabajo…'}
        </p>
      </PanelLateral>
    );
  }
  const helper = work.helpers.find((each) => each.id === inside);
  if (helper) return <Ayudante key={helper.id} helper={helper} onBack={() => setInside(null)} onClose={onClose} />;
  const { status, brief, steps, can, piece, copy } = work;
  const [word, tone] = WORK_STATUS[status];
  const problem = failure || work.error || error;
  const reviewable = piece && !isActive(work);
  return (
    <PanelLateral
      title={workTitle(work)}
      badge={<Insignia tone={tone}>{word}</Insignia>}
      quiet={quiet}
      onBack={back}
      onClose={onClose}
      actions={
        (can.stop || can.retry || reviewable) && (
          <>
            {can.stop && (
              <Boton tone="texto" disabled={busy} onClick={() => act('stop')}>
                {status === 'en-curso' ? 'Detener' : 'Cancelar'}
              </Boton>
            )}
            {reviewable && (
              <Boton tone={can.retry ? 'texto' : 'neutro'} onClick={() => onOpenPiece(piece.id, copy)}>
                {status === 'hecho' ? 'Revisar pieza' : 'Abrir pieza'}
              </Boton>
            )}
            {can.retry && (
              <Boton tone={status === 'fallido' ? 'principal' : 'neutro'} disabled={busy} onClick={() => act('retry')}>
                {status === 'fallido' ? 'Reintentar' : 'Volver a correr'}
              </Boton>
            )}
          </>
        )
      }
    >
      {isActive(work) ? <div role="status"><Avance work={work} /></div> : status !== 'fallido' && <p className="sq-trabajo-nada cuerpo">{workLine(work)}</p>}
      {problem && (
        <p className="sq-trabajo-error cuerpo" role="alert">
          {problem}
        </p>
      )}
      {brief && (
        <section className="sq-trabajo-grupo" aria-label="Lo que se encargó">
          <h3 className="etiqueta">Lo que se encargó</h3>
          <p className="sq-trabajo-encargo cuerpo">{brief}</p>
        </section>
      )}
      <Ayudantes helpers={work.helpers} onOpen={setInside} />
      <Hecho steps={steps} />
    </PanelLateral>
  );
}
