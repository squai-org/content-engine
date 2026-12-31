import { useState } from 'react';
import { appBase, isVideo, type Work } from '../api.ts';
import { WORK_STATUS, workLine, workTitle } from '../trabajo.ts';
import { spent } from '../writing.ts';
import { useElapsed } from './Actividad.tsx';
import './CargaVideo.css';
import { Progreso } from './Progreso.tsx';
import { Mosaico, Tarjeta } from './Tarjeta.tsx';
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

/** Cómo se ve una pieza, en pequeño. Un video enseña un cuadro quieto, el mismo de la parrilla. La que no carga deja el fondo. */
export function Miniatura({ image }: { image: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!image) return null;
  const source = `${appBase}media/${image}`;
  return (
    <span className="sq-miniatura" aria-hidden="true">
      {image === broken ? null : isVideo(image) ? <video src={`${source}#t=2.5`} muted playsInline preload="metadata" onError={() => setBroken(image)} /> : <img src={source} alt="" loading="lazy" onError={() => setBroken(image)} />}
    </span>
  );
}

type CardProps = {
  work: Work;
  opened: boolean;
  onOpen: (id: string) => void;
};

/** Lo que alguien está haciendo, en la caja de su tarjeta. Se abre por dentro en el panel de la derecha. */
export function TarjetaDeTrabajo({ work, opened, onOpen }: CardProps) {
  const image = work.piece?.image;
  return (
    <>
      <Tarjeta
        title={workTitle(work)}
        badge={WORK_STATUS[work.status]}
        thumb={image ? <Miniatura image={image} /> : <Mosaico icon="rayo" />}
        text={workLine(work)}
        aside={work.status === 'en-curso' && <Tiempo work={work} />}
        open={opened}
        onPress={() => onOpen(work.id)}
      />
      {/* Dentro de un botón un lector no anuncia los cambios. */}
      <span className="sq-chat-oculto" role="status">{workLine(work)}</span>
    </>
  );
}
