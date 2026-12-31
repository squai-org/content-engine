/** Las piezas del Calendario: en miniatura en un mes, en grande en una semana y en renglones donde no hay ancho. */
import { type DragEvent, type ReactNode, useId, useRef } from 'react';
import { type ItemView, localClock } from '../api.ts';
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

/** Lo que tienen en común la miniatura y la tarjeta: se abren al pulsarlas y se arrastran a otro día. */
const held = ({ item, timezone, onOpen }: Pieza) => ({
  type: 'button' as const,
  draggable: item.allowed.date,
  'aria-label': `${item.title}. ${stateOf(item)[0]}, ${item.scheduled_at ? dayAndTime(item.scheduled_at, timezone) : 'sin fecha'}`,
  onClick: () => onOpen(item),
  onDragStart: (event: DragEvent) => event.dataTransfer.setData(DRAGGED, item.id),
});

const Hora = ({ item, timezone }: Pick<Pieza, 'item' | 'timezone'>) => (
  <span className="sq-pieza-hora nota">
    <EstadoDePieza item={item} />
    {item.scheduled_at && <time dateTime={item.scheduled_at}>{timeOf(item, timezone)}</time>}
  </span>
);

/** Una pieza en la celda de un mes, o en la tira de las que no tienen fecha. */
export const Mini = (piece: Pieza) => (
  <button {...held(piece)} className="sq-pieza" data-ayuda={piece.item.title}>
    <Cuadro image={piece.item.assets[0] ?? null} icon={FORMAT_ICON[piece.item.format]} />
    <span className="sq-pieza-datos">
      {piece.item.scheduled_at && <Hora {...piece} />}
      <span className="sq-pieza-titulo">{piece.item.title}</span>
    </span>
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
        <Cuadro image={item.assets[0] ?? null} icon={FORMAT_ICON[item.format]} />
        <Hora item={item} timezone={timezone} />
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

/** Una pieza en un renglón, como en Producción. Con `onMove` se puede cambiar su fecha ahí mismo. */
export function Renglon({ onMove, item, timezone, owned, onOpen }: Pieza & { onMove?: (item: ItemView) => void }) {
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
      {onMove && <Mover item={item} onMove={onMove} />}
    </div>
  );
}

const WIDTH = 340;
const ROW = 80;

/** Las que no caben en su celda: abre el día entero. */
export function Resto({ count, day, items, onOpen, ...row }: { count: number; day: string; items: ItemView[] } & Omit<Pieza, 'item'>): ReactNode {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" className="sq-dia-mas nota" aria-label={`${count} más el ${day}`} popoverTarget={id}>
        {count} más
      </button>
      <div
        id={id}
        popover="auto"
        role="dialog"
        aria-label={day}
        className="sq-dia-entero"
        onBeforeToggle={(event) => event.newState === 'open' && button.current && fit(event.currentTarget, button.current, { width: WIDTH, room: items.length * ROW + 44 })}
      >
        <h2 className="etiqueta">{day}</h2>
        {items.map((item) => (
          <Renglon key={item.id} {...row} item={item} onOpen={onOpen} />
        ))}
      </div>
    </>
  );
}
