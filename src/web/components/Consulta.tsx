import { type ReactNode, useEffect, useRef } from 'react';
import type { LibraryEntry, LibrarySection } from '../../server/domain.ts';
import { appBase, type ItemView } from '../api.ts';
import { GENERAL } from '../place.ts';
import './Consulta.css';
import { Detalle } from './Detalle.tsx';
import { Icono, type IconoName } from './Icono.tsx';
import { Insignia } from './Insignia.tsx';

/** Con qué ícono se ve cada cosa cuando no tiene imagen. */
function iconOf({ section, open }: LibraryEntry): IconoName {
  if (open?.type === 'audio') return 'sonido';
  if (open?.type === 'template') return 'laminas';
  if (open?.type === 'brand') return open.skill === 'identidad-visual' ? 'paleta' : 'microfono';
  const icons: Partial<Record<LibrarySection, IconoName>> = { skills: 'rayo', memoria: 'idea', rutinas: 'repetir' };
  return icons[section] ?? 'pagina';
}

/** Un recurso que se ve en pequeño; de una fuente no hay imagen. */
const pictureOf = ({ open, detail }: LibraryEntry) => (open?.type === 'resource' && detail !== 'fuente' ? `${appBase}api${open.url}` : null);

type Props = {
  entries: LibraryEntry[];
  groups: { title: string; entries: LibraryEntry[] }[];
  /** Cuántas filas se ven, entre todos los grupos, y el enlace para ver las demás. */
  shown: number;
  more: ReactNode;
  /** Los grupos llevan su título a la vista. */
  titled: boolean;
  /** Lo que está abierto al lado. */
  open: LibraryEntry | undefined;
  onOpen: (id: string | null) => void;
  /** El nombre del ámbito y su id: `general` o el de un perfil. */
  name: string;
  scope: string;
  items: ItemView[];
  timezone: string;
  onPiece: (item: string) => void;
  onAsk: (text: string) => void;
  onChanged: () => void;
  /** Lo que va encima de la lista. */
  children?: ReactNode;
};

/** Lo que se consulta en la Biblioteca: una lista y, al elegir algo, su detalle al lado. Donde no caben los dos, el detalle la tapa. */
export function Consulta({ entries, groups, shown, more, titled, open, onOpen, name, scope, children, ...detail }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const closed = useRef<string | null>(null);
  const owner = (entry: LibraryEntry) => (entry.owner === 'perfil' ? name : 'General');
  const close = () => {
    closed.current = open?.id ?? null;
    onOpen(null);
  };

  // Al cerrar el detalle, el foco vuelve a la fila de la que se salió.
  useEffect(() => {
    if (open || !closed.current) return;
    list.current?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(closed.current)}"]`)?.focus();
    closed.current = null;
  }, [open]);

  let left = Math.max(0, shown);
  const visible = groups.flatMap((group) => {
    const rows = group.entries.slice(0, left);
    left -= rows.length;
    return rows.length ? [{ ...group, rows }] : [];
  });

  return (
    <div
      className={`sq-consulta${open ? ' sq-consulta-abierta' : ''}`}
      onKeyDown={(event) => {
        // Escape cierra primero el menú que haya abierto.
        if (event.key === 'Escape' && open && !event.currentTarget.querySelector(':popover-open')) close();
      }}
    >
      <div className="sq-consulta-lado" ref={list}>
        {children}
        {visible.map(({ title, entries: all, rows }) => (
          <section key={title} className="sq-consulta-grupo" aria-label={title}>
            {titled && (
              <h2 className="etiqueta">
                {title} <span className="sq-consulta-conteo">{all.length}</span>
              </h2>
            )}
            <ul className="sq-consulta-lista">
              {rows.map((entry) => {
                const picture = pictureOf(entry);
                return (
                  <li key={entry.id}>
                    <button type="button" className="sq-consulta-fila" data-entry={entry.id} aria-current={entry.id === open?.id || undefined} onClick={() => onOpen(entry.id)}>
                      <span className="sq-consulta-icono">{picture ? <img src={picture} alt="" loading="lazy" /> : <Icono name={iconOf(entry)} size={20} />}</span>
                      <span className="sq-consulta-texto">
                        <span className="etiqueta">{entry.title}</span>
                        <span className="nota">{entry.detail}</span>
                      </span>
                      {scope !== GENERAL && entry.owner === 'general' && <Insignia>General</Insignia>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {more}
      </div>
      {open && <Detalle key={open.id} entry={open} owner={owner(open)} scope={scope} entries={entries} onOpen={onOpen} onClose={close} {...detail} />}
    </div>
  );
}
