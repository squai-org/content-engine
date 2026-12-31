import { appBase, isVideo, type Work } from '../api.ts';
import { WORK_STATUS, workLine, workTitle } from '../trabajo.ts';
import { spent } from '../writing.ts';
import { useElapsed } from './Actividad.tsx';
import './CargaVideo.css';
import { Icono } from './Icono.tsx';
import { Progreso } from './Progreso.tsx';
import './Trabajo.css';

/** Lo que lleva, contado aquí entre un aviso del servidor y otro. */
export function Tiempo({ work: { seconds, status } }: { work: Pick<Work, 'seconds' | 'status'> }) {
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

/** Cómo se ve una pieza, en pequeño. Un video enseña un cuadro quieto, el mismo de la parrilla. */
export function Miniatura({ image }: { image: string | null }) {
  if (!image) return null;
  const source = `${appBase}media/${image}`;
  return (
    <span className="sq-miniatura" aria-hidden="true">
      {isVideo(image) ? <video src={`${source}#t=2.5`} muted playsInline preload="metadata" /> : <img src={source} alt="" loading="lazy" />}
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

/** Lo que alguien está haciendo, en una línea. Abre su tarea en el panel de la derecha. */
export function TarjetaDeTrabajo({ work, label, opened, onOpen }: CardProps) {
  const [word, tone] = WORK_STATUS[work.status];
  const title = workTitle(work);
  return (
    <section className="sq-curso-marco" aria-label={label ?? title}>
      <button type="button" className={`sq-curso${opened ? ' sq-curso-abierta' : ''}`} aria-expanded={opened} onClick={() => onOpen(work.id)}>
        <Miniatura image={work.piece?.image ?? null} />
        <span className="sq-fila-texto">
          <span className="sq-fila-titulo etiqueta">{title}</span>
          <span className="sq-fila-linea cuerpo">
            <span className={`sq-tono-${tone}`}>{word}</span>
            <span aria-hidden="true"> · </span>
            <span>{workLine(work)}</span>
          </span>
        </span>
        {work.status === 'en-curso' && <Tiempo work={work} />}
        <Icono name="derecha" />
      </button>
      {/* Dentro de un botón un lector no anuncia los cambios. */}
      <span className="sq-chat-oculto" role="status">{workLine(work)}</span>
    </section>
  );
}
