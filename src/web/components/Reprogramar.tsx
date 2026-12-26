import { type FormEvent, useState } from 'react';
import { api, ApiError, DEFAULT_TIME, type ItemView, localClock, readSchedule, spokenDate, toZonedInput } from '../api.ts';
import { Boton } from './Boton.tsx';
import { CampoFecha } from './CampoFecha.tsx';
import { Dialogo } from './Dialogo.tsx';
import { SelectorHora } from './SelectorHora.tsx';

type Props = {
  item: ItemView;
  /** La fecha que se propone al abrir: el día donde se soltó la pieza, o la que ya tiene. */
  proposed: string | null;
  timezone: string;
  onClose: () => void;
  onMoved: () => void;
};

const spoken = (iso: string | null, timezone: string) => (iso ? spokenDate(iso, timezone) : 'Sin fecha');

/** Mover una publicación: se elige la fecha, se ve cómo queda y solo al confirmar se guarda. */
export function Reprogramar({ item, proposed, timezone, onClose, onMoved }: Props) {
  /** La fecha que la persona está viendo; si el servidor ya tiene otra, no se pisa. */
  const [saved, setSaved] = useState(item.scheduled_at);
  const [[day, time], setValue] = useState(() => toZonedInput(proposed, timezone).split('T'));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const next = readSchedule(day ?? '', time ?? '', timezone, new Date(), saved);
  const changed = !next.error && next.at !== saved;

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true);
    setError('');
    try {
      await api(`/items/${item.id}`, 'PATCH', { scheduled_at: next.at, expected_scheduled_at: saved });
      onMoved();
      onClose();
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
    <Dialogo title="Reprogramar" onClose={onClose}>
      <form onSubmit={confirm}>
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
          <p className="sq-dialogo-error nota" role="alert">
            {error}
          </p>
        )}
        <div className="sq-dialogo-acciones">
          <Boton tone="texto" onClick={onClose}>
            Cancelar
          </Boton>
          <Boton tone="principal" type="submit" disabled={!changed || saving}>
            Confirmar
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}
