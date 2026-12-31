import { useEffect, useState } from 'react';
import { api, type ModelChoice, type ModelOptions, type TurnChoice, type TurnModel } from '../api.ts';
import { Selector } from './Selector.tsx';
import './Modelo.css';

const EFFORT: Record<string, string> = { low: 'bajo', medium: 'medio', high: 'alto', xhigh: 'muy alto', max: 'máximo' };
const effortOf = (effort: string) => EFFORT[effort] ?? effort;
const effortLabel = (effort: string) => `Esfuerzo ${effortOf(effort)}`;
/** El valor de la opción que deja el modelo del coordinador. */
const DEFAULT = '';

type Props = { choice?: ModelChoice; onChange: (choice: ModelChoice | undefined) => void; disabled?: boolean };

/** Con qué modelo se responde el mensaje que se escribe. Sin nada que elegir en esta instalación, no aparece. */
export function ModeloDelMensaje({ choice, onChange, disabled }: Props) {
  const [options, setOptions] = useState<ModelOptions | null>(null);
  useEffect(() => {
    let live = true;
    api<ModelOptions>('/coordinator/models').then((found) => live && setOptions(found), () => {});
    return () => {
      live = false;
    };
  }, []);
  // Sin la lista, porque carga o porque no llegó, lo que ya lleva el borrador se ve y se puede quitar.
  const models = options?.models ?? (choice ? [{ id: choice.model, name: choice.model, efforts: [choice.effort] }] : []);
  const chosen = models.find(({ id }) => id === choice?.model);
  // Un borrador guardado puede llevar uno que ya no se ofrece.
  const gone = options !== null && choice !== undefined && !chosen?.efforts.includes(choice.effort);
  useEffect(() => {
    if (gone) onChange(undefined);
  }, [gone]);
  if (!models.length) return null;

  const pick = (id: string) => {
    const model = models.find((offered) => offered.id === id);
    if (!model) return onChange(undefined);
    const effort = [choice?.effort, options?.default.effort].find((level) => level && model.efforts.includes(level)) ?? model.efforts[0];
    onChange({ model: id, effort });
  };
  return (
    <div className="sq-modelo">
      <Selector
        label="Modelo"
        value={chosen?.id ?? DEFAULT}
        options={[{ value: DEFAULT, label: 'Predeterminado' }, ...models.map(({ id, name }) => ({ value: id, label: name }))]}
        onChange={pick}
        disabled={disabled}
      />
      {chosen && choice && (
        <>
          <Selector
            label="Esfuerzo"
            value={choice.effort}
            options={chosen.efforts.map((effort) => ({ value: effort, label: effortLabel(effort) }))}
            onChange={(effort) => onChange({ ...choice, effort })}
            disabled={disabled}
          />
          <p className="sq-modelo-alcance nota" role="status">
            Solo para este mensaje. El siguiente vuelve al predeterminado.
          </p>
        </>
      )}
    </div>
  );
}

/** Con qué se respondió un mensaje: lo que se eligió y el modelo que informó Claude. */
export function ModeloUsado({ choice, ran, waiting }: { choice: TurnChoice | null; ran: TurnModel | null; waiting: boolean }) {
  if (waiting ? !choice : !ran) return null;
  const asked = choice ? `${choice.name}, esfuerzo ${effortOf(choice.effort)}` : 'Modelo predeterminado';
  const effective = waiting || !ran ? null : `${ran.effective ?? 'sin confirmar'}${ran.substituted ? ` en lugar de ${choice?.name ?? ran.requested}` : ''}`;
  return <p className="sq-modelo-usado nota">{[asked, effective].filter(Boolean).join(' · ')}</p>;
}
