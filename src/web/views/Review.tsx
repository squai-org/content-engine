import { FORMAT_LABEL, type ItemView, STATUS_LABEL, type Status } from '../api.ts';
import { Thumb } from '../ui.tsx';

type Props = { items: ItemView[]; timezone: string; onOpen: (id: string) => void };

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

export function Review({ items, timezone, onOpen }: Props) {
  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Revisión</h1>
      </header>
      <div className="scroll">
        <p className="muted">Ninguna pieza se publica sin tu aprobación: solo las aprobadas salen en su fecha.</p>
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
                        {[FORMAT_LABEL[item.format], item.pillar].filter(Boolean).join(' · ')}
                      </span>
                      <span className="muted">{when(item.scheduled_at, timezone)}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        {!items.length && <p className="empty">Aún no hay piezas.</p>}
      </div>
    </section>
  );
}
