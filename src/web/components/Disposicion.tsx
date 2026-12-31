import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useState } from 'react';
import { NARROWEST, type Tamano, type useDisposicion } from '../disposicion.ts';
import './Disposicion.css';

type Layout = ReturnType<typeof useDisposicion>;

const STEP = 24;

/** El borde de Producción: se arrastra o se mueve con las flechas, y con doble clic vuelve a su ancho normal. */
function Borde({ layout: { width, most, resize } }: { layout: Layout }) {
  const [from, setFrom] = useState<{ x: number; width: number } | null>(null);
  const drag = (event: PointerEvent, keep: boolean) => from && resize(from.width + from.x - event.clientX, keep);
  const release = (event: PointerEvent) => {
    drag(event, true);
    setFrom(null);
  };
  const keys = (event: KeyboardEvent) => {
    const { key } = event;
    const next = key === 'ArrowLeft' ? width + STEP : key === 'ArrowRight' ? width - STEP : key === 'Home' ? NARROWEST : key === 'End' ? most : null;
    if (next === null) return;
    event.preventDefault();
    resize(next);
  };
  return (
    <div
      className={`sq-borde${from ? ' sq-borde-mueve' : ''}`}
      role="separator"
      aria-label="Ancho de Producción"
      aria-orientation="vertical"
      aria-valuemin={NARROWEST}
      aria-valuemax={most}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        setFrom({ x: event.clientX, width });
      }}
      onPointerMove={(event) => drag(event, false)}
      onPointerUp={release}
      onPointerCancel={release}
      onDoubleClick={() => resize(null)}
      onKeyDown={keys}
    />
  );
}

/** El fondo del kit, detrás de los paneles. */
export const Fondo = () => (
  <div className="sq-fondo" aria-hidden="true">
    <i />
    <i />
    <i />
    <i />
  </div>
);

type Props = {
  size: Tamano;
  layout: Layout;
  menu: ReactNode;
  /** Lo que se mira. */
  children: ReactNode;
  /** El panel de la derecha, si está abierto. */
  tasks: ReactNode;
  /** Las pestañas de abajo, en el teléfono. */
  tabs: ReactNode;
};

/** Los tres paneles: el menú, el centro y Producción. */
export function Disposicion({ size, layout, menu, children, tasks, tabs }: Props) {
  const beside = size === 'amplia' && tasks;
  return (
    <div className={`sq-app sq-app-${size}${layout.rail ? ' sq-app-iconos' : ''}${beside ? ' sq-app-tareas' : ''}`} style={{ '--sq-tareas': `${layout.width}px` } as CSSProperties}>
      <Fondo />
      {size !== 'telefono' && menu}
      {/* En el teléfono Producción ocupa la pantalla: lo que queda debajo no se alcanza. */}
      <main className="content sq-centro" inert={size === 'telefono' && !!tasks}>
        {children}
      </main>
      {tasks}
      {beside && <Borde layout={layout} />}
      {size === 'telefono' && tabs}
    </div>
  );
}
