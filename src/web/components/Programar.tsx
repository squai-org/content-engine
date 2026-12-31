import { useEffect, useState } from 'react';
import { api, ApiError, DEFAULT_TIME, localClock, type Output, readSchedule, spokenDate, toZonedInput } from '../api.ts';
import { Boton } from './Boton.tsx';
import { CampoFecha } from './CampoFecha.tsx';
import { Dialogo } from './Dialogo.tsx';
import { Salida } from './Salida.tsx';
import { Selector } from './Selector.tsx';
import { SelectorHora } from './SelectorHora.tsx';

type Props = {
  item: string;
  /** Todo lo que falta por salir ya está confirmado: solo se mueve. */
  scheduled: boolean;
  /** Empieza en «Ahora». */
  now?: boolean;
  onClose: () => void;
  onScheduled: () => void;
};

const WHEN = [
  { value: 'fecha', label: 'En una fecha' },
  { value: 'ahora', label: 'Ahora' },
];

/** Aprobar lo que sale de una pieza y decidir cuándo: se ve todo antes y nada cambia hasta confirmar. */
export function Programar({ item, scheduled, now: sooner, onClose, onScheduled }: Props) {
  const [output, setOutput] = useState<Output | null>(null);
  const [when, setWhen] = useState(sooner ? 'ahora' : 'fecha');
  /** El día y la hora elegidos; null mientras no se toca la que ya tiene la pieza. */
  const [picked, setPicked] = useState<[string, string] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = () => api<Output>(`/items/${item}/output`).then(setOutput);
  useEffect(() => {
    load().catch((failure: Error) => setError(failure.message));
  }, [item]);

  const timezone = output?.timezone ?? 'UTC';
  const [day = '', time = ''] = picked ?? toZonedInput(output?.scheduled_at ?? null, timezone).split('T');
  const now = when === 'ahora';
  const next = readSchedule(day, time, timezone, new Date(), null);
  const ready = output !== null && !output.blocked && (now || next.at !== null);

  async function confirm() {
    if (!ready || saving) return;
    setSaving(true);
    setError('');
    try {
      await api(`/items/${item}/schedule`, 'POST', { at: now ? 'ahora' : next.at, seen: output.seen });
      onScheduled();
      onClose();
    } catch (failure) {
      setSaving(false);
      setError((failure as Error).message);
      // Se relee para que la persona decida sobre lo que hay ahora.
      if (failure instanceof ApiError && failure.status === 409) await load().catch(() => {});
    }
  }

  return (
    <Dialogo title={scheduled ? 'Cambiar horario' : 'Aprobar y programar'} onClose={onClose}>
      {/* Solo el botón confirma: Enter en la fecha la aplica, y la persona ve cómo queda antes de decidir. */}
      <form onSubmit={(event) => event.preventDefault()}>
        {output ? (
          <>
            <p className="cuerpo">{output.title}</p>
            <Salida output={output} />
            <div>
              <Selector label="Cuándo sale" value={when} options={WHEN} onChange={setWhen} />
            </div>
            {!now && (
              <>
                <CampoFecha
                  label="Fecha"
                  value={day || null}
                  today={localClock(new Date(), timezone).date}
                  onChange={(value) => setPicked([value ?? '', value ? time || DEFAULT_TIME : ''])}
                  // Con algo inválido escrito no se confirma la fecha de antes.
                  onInvalid={() => setPicked(['', ''])}
                />
                <SelectorHora
                  label="Hora"
                  zone={timezone}
                  value={time || null}
                  onChange={(value) => setPicked([day, value ?? ''])}
                  onInvalid={() => setPicked([day, ''])}
                  warning={next.warning}
                  error={next.error}
                />
              </>
            )}
            {output.blocked ? (
              <p className="sq-dialogo-error cuerpo" role="alert">
                {output.blocked}
              </p>
            ) : (
              <p className="cuerpo" role="status">
                {now ? 'Se publicará al confirmar.' : next.at ? `Saldrá el ${spokenDate(next.at, timezone)}.` : 'Elige la fecha y la hora.'}
              </p>
            )}
          </>
        ) : (
          !error && (
            <p className="cuerpo" role="status">
              Cargando la pieza…
            </p>
          )
        )}
        {error && (
          <p className="sq-dialogo-error cuerpo" role="alert">
            {error}
          </p>
        )}
        <div className="sq-dialogo-acciones">
          <Boton tone="texto" onClick={onClose}>
            Cancelar
          </Boton>
          <Boton tone="principal" disabled={!ready || saving} onClick={confirm}>
            {now ? 'Publicar ahora' : 'Programar'}
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}
