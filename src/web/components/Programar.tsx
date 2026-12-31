import { useEffect, useState } from 'react';
import { api, ApiError, DEFAULT_TIME, localClock, type Output, readSchedule, toZonedInput } from '../api.ts';
import { Boton } from './Boton.tsx';
import { CampoFecha } from './CampoFecha.tsx';
import { Dialogo } from './Dialogo.tsx';
import { Mensaje } from './Mensaje.tsx';
import { Eleccion, Selector } from './Selector.tsx';
import { SelectorHora } from './SelectorHora.tsx';
import { destinationName, VistaPorRed } from './VistaPorRed.tsx';
import './Programar.css';

/** Cuánto se espera la pieza antes de abrir el diálogo sin ella, para que el clic no parezca perdido. */
const PATIENCE = 1000;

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

/** La hora elegida como la dice el título: «lunes 4 de enero a las 9:00». El año, solo si la fecha está lejos. */
function said(iso: string, timeZone: string): string {
  const at = new Date(iso);
  const far = at.getTime() - Date.now() > 300 * 86_400_000;
  const day = new Intl.DateTimeFormat('es', { timeZone, weekday: 'long', day: 'numeric', month: 'long', ...(far && { year: 'numeric' }) }).format(at);
  const time = new Intl.DateTimeFormat('es', { timeZone, hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(at);
  return `${day.replace(',', '')} ${time.startsWith('1:') ? 'a la' : 'a las'} ${time}`;
}

/** Lo que conviene resolver antes de confirmar, de cualquiera de las redes, aunque se esté viendo otra. */
function warnings({ destinations }: Output): string[] {
  return destinations.flatMap((destination) => {
    const name = destinationName(destination, destinations);
    const checks = destination.review?.checks ?? [];
    return [
      ...(destination.connected ? [] : [`${name}: cuenta sin conectar. Sale cuando la conectes.`]),
      // Una cifra sin comprobar solo pide algo si hay números que mirar.
      ...checks
        .filter(({ aspect, status, action }) => aspect === 'cifras' && status !== 'superada' && action)
        .map(({ status, evidence }) =>
          status === 'aviso' ? `${name}: ${evidence}` : evidence ? `${name}: nadie declaró de dónde salen ${evidence}.` : `${name}: no se pudieron comprobar las cifras.`),
      ...(checks.some(({ aspect, status }) => aspect === 'tono' && status === 'aviso') ? [`${name}: hay observaciones de tono en la ficha de la pieza.`] : []),
    ];
  });
}

/** Aprobar lo que sale de una pieza y decidir cuándo: se ve como saldrá y nada cambia hasta confirmar. */
export function Programar({ item, scheduled, now: sooner, onClose, onScheduled }: Props) {
  const [output, setOutput] = useState<Output | null>(null);
  const [when, setWhen] = useState(sooner ? 'ahora' : 'fecha');
  /** El día y la hora elegidos; null mientras no se toca la que ya tiene la pieza. */
  const [picked, setPicked] = useState<[string, string] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), PATIENCE);
    return () => clearTimeout(timer);
  }, []);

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

  // El diálogo aparece ya con la pieza: abrirlo vacío dejaba ver una ventana de carga antes que él.
  if (!output && !error && !slow) return null;

  const title = !output ? 'Programar publicación' : now ? 'Se publica al confirmar' : next.at ? `Se publica el ${said(next.at, timezone)}` : 'Elige cuándo se publica';

  return (
    <Dialogo title={title} label={scheduled ? 'Cambiar horario' : 'Aprobar y programar'} wide onClose={onClose}>
      {/* Solo el botón confirma: Enter en la fecha la aplica, y la persona ve cómo queda antes de decidir. */}
      <form onSubmit={(event) => event.preventDefault()}>
        {output ? (
          <>
            <VistaPorRed output={output} />
            <div className="sq-programar-cuando">
              <Eleccion label="Cuándo sale">
                <Selector label="Cuándo sale" value={when} options={WHEN} onChange={setWhen} />
              </Eleccion>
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
                    value={time || null}
                    onChange={(value) => setPicked([day, value ?? ''])}
                    onInvalid={() => setPicked([day, ''])}
                    warning={next.warning}
                    error={next.error}
                  />
                </>
              )}
            </div>
            {warnings(output).map((warning) => (
              <Mensaje key={warning} tone="advertencia">
                {warning}
              </Mensaje>
            ))}
            {output.blocked && <Mensaje tone="error">{output.blocked}</Mensaje>}
          </>
        ) : (
          !error && (
            <p className="cuerpo" role="status">
              Cargando la pieza…
            </p>
          )
        )}
        {error && <Mensaje tone="error">{error}</Mensaje>}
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
