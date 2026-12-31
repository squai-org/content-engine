import { type ReactNode, useId, useState } from 'react';
import type { ConversationView } from '../api.ts';
import { Boton } from './Boton.tsx';
import { Icono } from './Icono.tsx';
import type { OpenPiece } from './Tarjetas.tsx';
import './Actividad.css';
import './Registro.css';

type Record = NonNullable<ConversationView['record']>;
type Props = { record: Record; onMessage: (message: number) => void; onOpen: OpenPiece };

/** Lo decidido en un hilo largo, con dónde se dijo: es lo que recibe el coordinador cuando el hilo ya no le cabe entero. */
export function Registro({ record: { goal, decisions, pending, cited }, onMessage, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const panel = useId();

  /** Una línea del registro, con sus enlaces al mensaje y a la pieza. */
  const entry = (key: string, title: string, message: number, piece?: { id: string; title: string; version: number; current?: number } | null, note?: ReactNode) => (
    <li key={key}>
      <p>{title}</p>
      {note && <p className="nota">{note}</p>}
      <div className="sq-registro-origen">
        <Boton tone="texto" aria-label={`Ver el mensaje: ${title}`} onClick={() => onMessage(message)}>
          Ver el mensaje
        </Boton>
        {piece && (
          <button type="button" className="sq-chat-cita nota" onClick={() => onOpen(piece.id)}>
            <span>{piece.title}</span>
            {piece.version > 0 && <span className="sq-chat-version">Versión {piece.version}</span>}
            {piece.current !== undefined && piece.current !== piece.version && <span className="sq-chat-version">Vigente {piece.current}</span>}
          </button>
        )}
      </div>
    </li>
  );
  const group = (title: string, entries: ReactNode[]) =>
    entries.length > 0 && (
      <section>
        <h3 className="etiqueta">{title}</h3>
        <ul>{entries}</ul>
      </section>
    );

  return (
    <div className="sq-actividad sq-registro">
      <button type="button" className="sq-actividad-abrir" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
        Registro del hilo
        <Icono name="abajo" />
      </button>
      <div className="sq-actividad-raya" />
      <div id={panel} hidden={!open} className="sq-registro-grupos cuerpo">
        {open && (
          <>
            {group('Objetivo', goal ? [entry('objetivo', goal.text, goal.message, null, goal.confirmed ? undefined : 'Sin confirmar: es lo último que pediste, no una decisión.')] : [])}
            {group('Decidido', decisions.map(({ id, title, message, piece, outcome }) => entry(id, title, message, piece, outcome)))}
            {group('Pendiente', pending.map(({ id, title, message, piece }) => entry(id, title, message, piece)))}
            {group('Citado', cited.map(({ message, title, ref }) => entry(`${ref.kind}:${ref.id}`, title, message, ref.kind === 'pieza' ? { id: ref.id, title, version: ref.version } : null, ref.kind === 'recurso' ? `Recurso, versión ${ref.version}` : undefined)))}
          </>
        )}
      </div>
    </div>
  );
}
