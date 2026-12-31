import { FORMAT_LABEL, type ItemView, STATUS_LABEL, type Status } from '../api.ts';
import { Carga } from '../components/Carga.tsx';
import { Thumb } from '../ui.tsx';

type Props = {
  items: ItemView[];
  /** Las piezas ya llegaron: hasta entonces no se dice que no hay. */
  loaded: boolean;
  /** Por qué no llegaron. */
  error: string;
  onRetry: () => void;
  timezone: string;
  onOpen: (id: string) => void;
};

const SECTIONS: { title: string; statuses: Status[] }[] = [
  { title: 'Esperan tu aprobación', statuses: ['preproduccion'] },
  { title: 'Esperando material', statuses: ['esperando-material'] },
  { title: 'Esperan tu revisión', statuses: ['revision'] },
  { title: 'Con error', statuses: ['error'] },
  { title: 'En proceso', statuses: ['idea', 'produciendo', 'ajustes', 'publicando'] },
  { title: 'Programadas', statuses: ['aprobada'] },
];

function when(iso: string | null, timezone: string): string {
  if (!iso) return 'Sin fecha';
  return new Date(iso).toLocaleString('es', {
    timeZone: timezone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function Review({ items, loaded, error, onRetry, timezone, onOpen }: Props) {
  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Revisión</h1>
      </header>
      <div className="scroll">
        <p className="muted">Ninguna pieza se publica sin tu aprobación: solo las aprobadas salen en su fecha.</p>
        {!loaded && <Carga label="Cargando las piezas" error={error} onRetry={onRetry} shape="tarjetas" rows={4} />}
        {SECTIONS.map((section) => {
          const rows = items.filter((item) => section.statuses.includes(item.status));
          if (!rows.length) return null;
          return (
            <div key={section.title} className="list-section">
              <h2>
                {section.title} <span className="count">{rows.length}</span>
              </h2>
              <div className="cards">
                {rows.map((item) => (
                  <button key={item.id} type="button" className="card" onClick={() => onOpen(item.id)}>
                    <Thumb item={item} className="card-media" />
                    <span className="card-body">
                      <span className={`pill s-${item.status}`}>{STATUS_LABEL[item.status]}</span>
                      <b>{item.title}</b>
                      <span className="muted">
                        {FORMAT_LABEL[item.format]}
                      </span>
                      <span className="muted">{when(item.scheduled_at, timezone)}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        {loaded && !items.length && <p className="empty">Aún no hay piezas.</p>}
      </div>
    </section>
  );
}
