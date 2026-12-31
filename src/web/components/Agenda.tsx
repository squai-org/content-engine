/** Las piezas del Calendario: en miniatura en un mes, en grande en una semana y en renglones donde no hay ancho. */
import { type DragEvent, useId, useRef } from 'react';
import { FORMAT_LABEL, type ItemView, localClock, NETWORK_LABEL } from '../api.ts';
import './Agenda.css';
import { BotonIcono } from './BotonIcono.tsx';
import { Cuadro, dayAndTime, EstadoDePieza, FORMAT_ICON, MetaDePieza, NETWORK_ICON, networksOf, stateOf } from './Ficha.tsx';
import { Icono } from './Icono.tsx';
import { fit } from './Selector.tsx';
import { Fila } from './Tareas.tsx';

export type Pieza = {
  item: ItemView;
  /** La zona del servidor: las horas se leen en ella. */
  timezone: string;
  /** Dice de quién es la pieza, si se ven las de varios perfiles. */
  owned?: boolean;
  onOpen: (item: ItemView) => void;
};

const DRAGGED = 'text/plain';
/** La pieza que se soltó en un día. */
export const dropped = (event: DragEvent) => event.dataTransfer.getData(DRAGGED);

const timeOf = (item: ItemView, timezone: string) => (item.scheduled_at ? localClock(new Date(item.scheduled_at), timezone).time : '');

const LIST = new Intl.ListFormat('es');
/** Todo lo que la imagen no dice: qué es, cómo va, cuándo sale, en qué redes y de quién es. */
function spoken({ item, timezone }: Pick<Pieza, 'item' | 'timezone'>): string {
  const networks = LIST.format(networksOf(item).map((network) => NETWORK_LABEL[network]));
  return `${item.title}. ${stateOf(item)[0]}, ${item.scheduled_at ? dayAndTime(item.scheduled_at, timezone) : 'sin fecha'}. ${[FORMAT_LABEL[item.format], networks && `en ${networks}`, `de ${item.owner}`].filter(Boolean).join(' ')}`;
}

/** Lo que tienen en común la miniatura y la tarjeta: se abren al pulsarlas y se arrastran a otro día. */
const held = ({ item, timezone, onOpen }: Pieza) => ({
  type: 'button' as const,
  draggable: item.allowed.date,
  'aria-label': spoken({ item, timezone }),
  onClick: () => onOpen(item),
  onDragStart: (event: DragEvent) => event.dataTransfer.setData(DRAGGED, item.id),
});

/** Cómo se ve la pieza y, sobre ella, cómo va y a qué hora sale. Lo de encima usa los colores del tema oscuro en los dos: va sobre un degradado oscuro. */
const Imagen = ({ item, timezone }: Pick<Pieza, 'item' | 'timezone'>) => (
  <span className="sq-pieza-imagen">
    <Cuadro image={item.assets[0] ?? null} icon={FORMAT_ICON[item.format]} />
    {item.scheduled_at && (
      <span className="sq-pieza-hora nota" data-theme="dark">
        <EstadoDePieza item={item} />
        <time dateTime={item.scheduled_at}>{timeOf(item, timezone)}</time>
      </span>
    )}
  </span>
);

/** Una pieza en la celda de un mes, o en la tira de las que no tienen fecha. */
export const Mini = (piece: Pieza) => (
  <button {...held(piece)} className="sq-pieza" data-ayuda={[piece.item.title, stateOf(piece.item)[0], piece.owned && piece.item.owner].filter(Boolean).join(' · ')}>
    <Imagen {...piece} />
    <span className="sq-pieza-titulo">{piece.item.title}</span>
  </button>
);

const Mover = ({ item, onMove }: { item: ItemView; onMove: (item: ItemView) => void }) =>
  item.allowed.date ? <BotonIcono icon="calendario" label={`Reprogramar ${item.title}`} onClick={() => onMove(item)} /> : null;

/** Una pieza en la columna de su día. */
export function Tarjeta({ onMove, ...piece }: Pieza & { onMove: (item: ItemView) => void }) {
  const { item, timezone, owned } = piece;
  return (
    <div className="sq-tarjeta-dia">
      <button {...held(piece)} className="sq-pieza sq-pieza-grande">
        <Imagen item={item} timezone={timezone} />
        <span className="sq-pieza-titulo etiqueta">{item.title}</span>
        <span className="sq-pieza-destino nota">
          <Icono name={FORMAT_ICON[item.format]} />
          {networksOf(item).map((network) => (
            <Icono key={network} name={NETWORK_ICON[network]} />
          ))}
          {owned && <span>{item.owner}</span>}
        </span>
      </button>
      <Mover item={item} onMove={onMove} />
    </div>
  );
}

/** Una pieza en un renglón, como en Producción, con el botón de cambiar su fecha. */
export function Renglon({ onMove, item, timezone, owned, onOpen }: Pieza & { onMove: (item: ItemView) => void }) {
  return (
    <div className="sq-fila-con-boton">
      <Fila
        image={item.assets[0]}
        icon={FORMAT_ICON[item.format]}
        title={item.title}
        meta={<MetaDePieza item={item} timezone={timezone} dated={false} />}
        line={[timeOf(item, timezone), owned && item.owner].filter(Boolean).join(' · ')}
        end={<EstadoDePieza item={item} />}
        onOpen={() => onOpen(item)}
      />
      <Mover item={item} onMove={onMove} />
    </div>
  );
}

const WIDTH = 340;
const ROW = 80;

/** Las que no caben en su celda: abre el día entero. */
export function Resto({ count, day, items, onMove, ...row }: { count: number; day: string; items: ItemView[]; onMove: (item: ItemView) => void } & Omit<Pieza, 'item'>) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  /** El diálogo se abre con el foco de vuelta en su celda, y al cerrarlo sigue ahí. */
  const move = (item: ItemView) => {
    popup.current?.hidePopover();
    button.current?.focus({ preventScroll: true });
    onMove(item);
  };
  return (
    <>
      <button ref={button} type="button" className="sq-dia-mas nota" aria-label={`${count} más el ${day}`} popoverTarget={id}>
        {count} más
      </button>
      <div
        ref={popup}
        id={id}
        popover="auto"
        role="dialog"
        aria-label={day}
        className="sq-dia-entero"
        onBeforeToggle={(event) => event.newState === 'open' && button.current && fit(event.currentTarget, button.current, { width: WIDTH, room: items.length * ROW + 44 })}
      >
        <h2 className="etiqueta">{day}</h2>
        {items.map((item) => (
          <Renglon key={item.id} {...row} item={item} onMove={move} />
        ))}
      </div>
    </>
  );
}
