import { type KeyboardEvent, useEffect, useRef } from 'react';
import { appBase } from '../api.ts';
import './Laminas.css';

const source = (asset: string) => `${appBase}media/${asset}`;

/** Una versión de las láminas: cómo se nombra y sus archivos. */
export type Vista = { label: string; assets: string[] };

type Props = Vista & {
  /** La lámina que se mira, desde 0. */
  current: number;
  onCurrent: (index: number) => void;
  /** Otra versión, para ver la misma lámina en las dos. */
  against?: Vista;
};

/** Las láminas de una pieza, de una en una: se pasan con el dedo, con las miniaturas o con las flechas del teclado. */
export function Laminas({ label, assets, current, onCurrent, against }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const thumbs = useRef<HTMLDivElement>(null);

  // La tira sigue a la lámina elegida, también al cambiar de versión. Si ya está ahí porque se deslizó, no se mueve.
  useEffect(() => {
    const node = strip.current;
    if (node && Math.round(node.scrollLeft / node.clientWidth) !== current) node.scrollTo({ left: current * node.clientWidth });
    thumbs.current?.children[current]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current, against, assets]);

  const onKeyDown = (event: KeyboardEvent) => {
    const steps: Record<string, number | undefined> = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: assets.length - 1 };
    const to = steps[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(to, assets.length - 1));
    onCurrent(next);
    (thumbs.current?.children[next] as HTMLElement | undefined)?.focus();
  };

  return (
    <section className="sq-laminas" aria-label="Láminas">
      {against ? (
        <div className="sq-laminas-dos">
          {[against, { label, assets }].map((side) => (
            <figure key={side.label}>
              {side.assets[current] ? (
                <a href={source(side.assets[current])} target="_blank" rel="noreferrer">
                  <img src={source(side.assets[current])} alt={`Lámina ${current + 1}, ${side.label.toLowerCase()}`} />
                </a>
              ) : (
                <p className="nota">No tiene lámina {current + 1}.</p>
              )}
              <figcaption className="nota">{side.label}</figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <div
          ref={strip}
          className="sq-laminas-tira"
          onScroll={({ currentTarget: { scrollLeft, clientWidth } }) => {
            const seen = Math.round(scrollLeft / clientWidth);
            if (seen !== current && Math.abs(scrollLeft - seen * clientWidth) < 2) onCurrent(seen);
          }}
        >
          {assets.map((asset, index) => (
            <a key={asset} href={source(asset)} target="_blank" rel="noreferrer" tabIndex={index === current ? undefined : -1}>
              <img src={source(asset)} alt={`Lámina ${index + 1}`} />
            </a>
          ))}
        </div>
      )}
      {assets.length > 1 && (
        <>
          <div ref={thumbs} className="sq-laminas-miniaturas" role="group" aria-label="Elegir lámina" onKeyDown={onKeyDown}>
            {assets.map((asset, index) => (
              <button
                key={asset}
                type="button"
                className="sq-laminas-miniatura"
                aria-label={`Ver la lámina ${index + 1}`}
                aria-current={index === current || undefined}
                tabIndex={index === current ? 0 : -1}
                onClick={() => onCurrent(index)}
              >
                <img src={source(asset)} alt="" />
              </button>
            ))}
          </div>
          <p className="sq-laminas-donde nota" role="status">
            Lámina {current + 1} de {assets.length}
          </p>
        </>
      )}
    </section>
  );
}
