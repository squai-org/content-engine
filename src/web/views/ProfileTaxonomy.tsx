import { useEffect, useRef, useState } from 'react';
import { SelectorHora } from '../components/SelectorHora.tsx';
import { api, type Planning, PLANNING_NUMBERS, type ProfileIdentity, type Taxonomy, WEEKDAYS } from '../api.ts';
import { Icon, TokenInput } from '../ui.tsx';

type Props = { profile: ProfileIdentity; timezone: string; onSaved?: () => void };

const TAXONOMY: { key: Exclude<keyof Taxonomy, 'ctasWithWord'>; label: string; hint: string; tone: string }[] = [
  { key: 'pillars', label: 'Pilares', hint: 'Temas de los que habla el perfil', tone: 'purple' },
  { key: 'services', label: 'Servicios', hint: 'Lo que se ofrece', tone: 'teal' },
  { key: 'funnel', label: 'Etapas', hint: 'Momentos del embudo', tone: 'orange' },
  { key: 'ctas', label: 'Llamadas a la acción', hint: 'Qué se le pide al lector', tone: 'pink' },
  { key: 'hooks', label: 'Ganchos', hint: 'Cómo abre la pieza', tone: 'blue' },
  { key: 'situations', label: 'Situaciones', hint: 'En qué momento está el lector', tone: 'green' },
];

/** Los números del planner y del análisis que se editan en la planificación del perfil. */
const NUMBERS: { key: (typeof PLANNING_NUMBERS)[number]; label: string; hint: string }[] = [
  { key: 'max_pieces', label: 'Máximo de piezas', hint: 'Tope por planificación, aunque la estrategia pida más' },
  { key: 'recent_titles', label: 'Títulos recientes', hint: 'Cuántos recibe el planner para no repetirlos' },
  { key: 'performance_days', label: 'Días del rendimiento', hint: 'Cuántos días mira hacia atrás el rendimiento reciente' },
  { key: 'performance_ranking', label: 'Mejores y peores', hint: 'Cuántas piezas van en cada lista del rendimiento' },
  { key: 'performance_min_sample', label: 'Muestra mínima', hint: 'Con menos piezas medidas, el rendimiento avisa que la muestra es chica' },
  { key: 'report_days', label: 'Días del informe', hint: 'Cuántos días mira hacia atrás el informe semanal' },
  { key: 'piece_slots', label: 'Huecos por pieza', hint: 'Cuántos horarios libres recibe el planner para ubicar una pieza que nace del material' },
];

/** La pestaña Taxonomía de un perfil: cuántas piezas planifica, en qué horarios y con qué listas. */
export function ProfileTaxonomy({ profile, timezone, onSaved }: Props) {
  const base = `/profiles/${profile.id}`;
  const [taxonomy, setTaxonomy] = useState<Taxonomy | null>(null);
  const [planning, setPlanning] = useState<Planning | null>(null);
  const [slot, setSlot] = useState({ weekday: 1, time: '12:00' });
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const flash = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    setError('');
    Promise.all([api<Taxonomy>(`${base}/taxonomy`), api<Planning>(`${base}/planning`)])
      .then(([nextTaxonomy, nextPlanning]) => {
        setTaxonomy(nextTaxonomy);
        setPlanning(nextPlanning);
      })
      .catch((failure: Error) => setError(failure.message));
  }, [base]);

  async function persist(action: () => Promise<unknown>, label: string) {
    setError('');
    try {
      await action();
      setSaved(label);
      clearTimeout(flash.current);
      flash.current = setTimeout(() => setSaved(''), 1800);
      onSaved?.();
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  function saveTaxonomy(next: Taxonomy) {
    setTaxonomy(next);
    persist(() => api<Taxonomy>(`${base}/taxonomy`, 'PUT', next).then(setTaxonomy), 'Taxonomía guardada');
  }

  function savePlanning(next: Planning) {
    setPlanning(next);
    persist(() => api<Planning>(`${base}/planning`, 'PUT', next).then(setPlanning), 'Planificación guardada');
  }

  if (!taxonomy || !planning) return error ? <p className="error-text note">{error}</p> : null;
  // Una persona no vende servicios: su taxonomía no los ofrece.
  const groups = TAXONOMY.filter((group) => group.key !== 'services' || profile.type === 'empresa');

  return (
    <div className="scroll">
      {(error || saved) && (
        <p className="note">
          {error && <span className="error-text">{error}</span>}
          {saved && (
            <span className="saved">
              <Icon name="check" size={14} />
              {saved}
            </span>
          )}
        </p>
      )}
      <div className="list-section">
        <h2>Planificación</h2>
        <div className="list">
          <div className="list-row static">
            <span className="list-main">
              <b>Piezas por semana</b>
              <span className="muted">Cuántas ideas propone el planner si la estrategia no dice otra cosa</span>
            </span>
            <div className="stepper">
              <button
                type="button"
                aria-label="Menos"
                disabled={planning.pieces <= 1}
                onClick={() => savePlanning({ ...planning, pieces: planning.pieces - 1 })}
              >
                −
              </button>
              <b>{planning.pieces}</b>
              <button
                type="button"
                aria-label="Más"
                disabled={planning.pieces >= planning.max_pieces}
                onClick={() => savePlanning({ ...planning, pieces: planning.pieces + 1 })}
              >
                +
              </button>
            </div>
          </div>
          {NUMBERS.map((number) => (
            <div key={number.key} className="list-row static">
              <span className="list-main">
                <b>{number.label}</b>
                <span className="muted">{number.hint}</span>
              </span>
              <input
                key={planning[number.key]}
                type="number"
                min={1}
                step={1}
                defaultValue={planning[number.key]}
                aria-label={number.label}
                onBlur={(event) => {
                  const value = Number(event.target.value);
                  // Son enteros mayores que 0: lo demás vuelve al valor guardado.
                  if (!Number.isInteger(value) || value < 1) event.target.value = String(planning[number.key]);
                  else if (value !== planning[number.key]) savePlanning({ ...planning, [number.key]: value });
                }}
              />
            </div>
          ))}
          <div className="list-row static tall">
            <span className="list-main">
              <b>Horarios de publicación</b>
              <span className="muted">El planner los prefiere y «Siguiente libre» los usa al programar una pieza</span>
              <span className="slots">
                {planning.slots.map((entry) => (
                  <span key={`${entry.weekday}-${entry.time}`} className="token">
                    {WEEKDAYS[entry.weekday]} {entry.time}
                    <button
                      type="button"
                      aria-label="Quitar horario"
                      onClick={() =>
                        savePlanning({ ...planning, slots: planning.slots.filter((other) => other !== entry) })
                      }
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </span>
                ))}
                {!planning.slots.length && <span className="muted">Sin horarios.</span>}
              </span>
            </span>
            <select
              value={slot.weekday}
              aria-label="Día"
              onChange={(event) => setSlot({ ...slot, weekday: Number(event.target.value) })}
            >
              {WEEKDAYS.map((name, index) => (
                <option key={name} value={index}>
                  {name}
                </option>
              ))}
            </select>
            <SelectorHora
              compact
              required
              label="Hora"
              zone={timezone}
              value={slot.time}
              onChange={(time) => time && setSlot({ ...slot, time })}
            />
            <button
              type="button"
              onClick={() => {
                const exists = planning.slots.some(
                  (entry) => entry.weekday === slot.weekday && entry.time === slot.time,
                );
                if (!exists) savePlanning({ ...planning, slots: [...planning.slots, slot] });
              }}
            >
              <Icon name="plus" size={14} />
              Agregar
            </button>
          </div>
        </div>
      </div>

      <div className="list-section">
        <h2>Taxonomía</h2>
        <div className="taxonomy">
          {groups.map((group) => (
            <div key={group.key} className="taxonomy-card">
              <div className="taxonomy-head">
                <b>{group.label}</b>
                <span className="count">{taxonomy[group.key].length}</span>
              </div>
              <span className="muted">{group.hint}</span>
              <TokenInput
                values={taxonomy[group.key]}
                tone={group.tone}
                placeholder="Agregar y pulsar Enter"
                onChange={(values) => saveTaxonomy({
                  ...taxonomy,
                  [group.key]: values,
                  ...(group.key === 'ctas' && { ctasWithWord: taxonomy.ctasWithWord ?? [] }),
                })}
              />
              {group.key === 'ctas' && taxonomy.ctas.length > 0 && (
                <>
                  <b>Piden palabra por mensaje directo</b>
                  {taxonomy.ctas.map((cta) => {
                    const marked = taxonomy.ctasWithWord ?? [];
                    return (
                      <label key={cta}>
                        <input
                          type="checkbox"
                          checked={marked.includes(cta)}
                          onChange={({ target }) => saveTaxonomy({
                            ...taxonomy,
                            ctasWithWord: target.checked ? [...marked, cta] : marked.filter((value) => value !== cta),
                          })}
                        /> {cta}
                      </label>
                    );
                  })}
                </>
              )}
            </div>
          ))}
        </div>
        <p className="muted note">Se guarda sola. Los agentes y el formulario de piezas usan estas listas.</p>
      </div>
    </div>
  );
}
