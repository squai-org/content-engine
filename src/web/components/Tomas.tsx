import { useEffect, useRef, useState } from 'react';
import { instant } from '../api.ts';
import { Boton } from './Boton.tsx';
import './Tomas.css';

/** El video de una versión: cómo se nombra y dónde está. */
export type Toma = { label: string; src: string };

type Props = {
  shown: Toma;
  /** Otra versión, para verla al lado. */
  against?: Toma;
  /** El segundo en que se abre. */
  start?: number;
  /** Señala el instante en que está el video. Sin él, solo se mira. */
  onMark?: (at: number) => void;
};

/** Un instante se dice con décimas: es lo que lee quien corrige. */
const tenths = (seconds: number) => Math.floor(seconds * 10) / 10;

/** El video de una pieza, solo o junto al de otra versión, y el instante que se quiere señalar. */
export function Tomas({ shown, against, start, onMark }: Props) {
  const player = useRef<HTMLVideoElement>(null);
  const [at, setAt] = useState(start ?? 0);

  // Con los metadatos ya cargados no vuelve a avisar: se mueve al montar.
  const open = () => {
    if (start !== undefined && player.current) player.current.currentTime = start;
  };
  useEffect(() => {
    if ((player.current?.readyState ?? 0) >= 1) open();
  }, []);

  const follow = () => setAt(tenths(player.current?.currentTime ?? 0));
  return (
    <section className="sq-tomas" aria-label="Video">
      <div className={against ? 'sq-tomas-dos' : undefined}>
        {against && (
          <figure>
            <video key={against.src} src={against.src} aria-label={`Video, ${against.label.toLowerCase()}`} controls playsInline preload="metadata" />
            <figcaption className="nota">{against.label}</figcaption>
          </figure>
        )}
        <figure>
          <video ref={player} src={shown.src} aria-label={`Video, ${shown.label.toLowerCase()}`} controls playsInline preload="metadata" onLoadedMetadata={open} onTimeUpdate={follow} onSeeked={follow} />
          {against && <figcaption className="nota">{shown.label}</figcaption>}
        </figure>
      </div>
      {onMark && (
        <Boton
          onClick={() => {
            const video = player.current;
            if (!video) return;
            video.pause();
            onMark(tenths(video.currentTime));
          }}
        >
          Pedir un cambio en {instant(at)}
        </Boton>
      )}
    </section>
  );
}
