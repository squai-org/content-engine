import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, ApiError, DEFAULT_TIME, type ItemView, localClock, readSchedule, toZonedInput } from '../api.ts';
import { Boton } from './Boton.tsx';
import { CampoFecha } from './CampoFecha.tsx';
import { SelectorHora } from './SelectorHora.tsx';
import './Reprogramar.css';

type Props = {
  item: ItemView;
  /** La fecha que se propone al abrir: el día donde se soltó la pieza, o la que ya tiene. */
  proposed: string | null;
  timezone: string;
  onClose: () => void;
  onMoved: () => void;
};

function spoken(iso: string | null, timezone: string): string {
  if (!iso) return 'Sin fecha';
  return new Intl.DateTimeFormat('es', { timeZone: timezone, dateStyle: 'full', timeStyle: 'short', hourCycle: 'h23' }).format(new Date(iso));
}

/** Mover una publicación: se elige la fecha, se ve cómo queda y solo al confirmar se guarda. */
export function Reprogramar({ item, proposed, timezone, onClose, onMoved }: Props) {
  /** La fecha que la persona está viendo; si el servidor ya tiene otra, no se pisa. */
  const [saved, setSaved] = useState(item.scheduled_at);
  const [[day, time], setValue] = useState(() => toZonedInput(proposed, timezone).split('T'));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const next = readSchedule(day ?? '', time ?? '', timezone, new Date(), saved);
  const changed = !next.error && next.at !== saved;

  // El diálogo del navegador atrapa el foco, lo devuelve al cerrar y cierra con Escape.
  useEffect(() => dialog.current?.showModal(), []);
  // Se desmonta en el acto: esperar al evento `close`, que llega después, deja un diálogo cerrado que impide reabrir.
  const close = () => {
    dialog.current?.close();
    onClose();
  };

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true);
    setError('');
    try {
      await api(`/items/${item.id}`, 'PATCH', { scheduled_at: next.at, expected_scheduled_at: saved });
      onMoved();
      close();
    } catch (failure) {
      setSaving(false);
      setError((failure as Error).message);
      if (!(failure instanceof ApiError && failure.status === 409)) return;
      // Se relee para que la persona compare con la fecha que quedó.
      const current = await api<ItemView>(`/items/${item.id}`).catch(() => null);
      if (current) setSaved(current.scheduled_at);
      onMoved();
    }
  }

  return (
    <dialog
      ref={dialog}
      className="sq-reprogramar"
      aria-label="Reprogramar"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClose={onClose}
    >
      <form onSubmit={confirm}>
        <h2 className="titulo-3">Reprogramar</h2>
        <p className="cuerpo">{item.title}</p>
        <p className="nota">Ahora: {spoken(saved, timezone)}</p>
        <CampoFecha
          label="Nueva fecha"
          value={day || null}
          today={localClock(new Date(), timezone).date}
          onChange={(picked) => setValue([picked ?? '', picked ? time || DEFAULT_TIME : ''])}
        />
        <SelectorHora
          label="Nueva hora"
          zone={timezone}
          value={time || null}
          onChange={(picked) => setValue([day ?? '', picked ?? ''])}
          warning={next.warning}
          error={next.error}
        />
        <p className="cuerpo" role="status">
          {changed ? `Quedará: ${spoken(next.at, timezone)}` : 'Elige otra fecha u hora para moverla.'}
        </p>
        {error && (
          <p className="sq-reprogramar-error nota" role="alert">
            {error}
          </p>
        )}
        <div className="sq-reprogramar-acciones">
          <Boton tone="texto" onClick={close}>
            Cancelar
          </Boton>
          <Boton tone="principal" type="submit" disabled={!changed || saving}>
            Confirmar
          </Boton>
        </div>
      </form>
    </dialog>
  );
}
