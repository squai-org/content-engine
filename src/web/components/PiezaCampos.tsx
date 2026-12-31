import { type Format, FORMAT_LABEL, FORMATS, type ItemView, recordsVideo, STORY_MATERIALS } from '../api.ts';
import type { Guardado } from '../guardado.ts';
import { Campo } from './Campo.tsx';
import { FORMAT_ICON } from './Ficha.tsx';
import { Interruptor } from './Interruptor.tsx';
import './PiezaCampos.css';
import { Eleccion, Selector } from './Selector.tsx';

export type Forma = Pick<ItemView, 'format' | 'story_material' | 'voiceover'>;

/** Qué se va a hacer: el formato y, según cuál sea, si la story es de foto o de video y si el motion lleva voz. */
export function FormatoDePieza({ value: { format, story_material, voiceover }, disabled, onChange }: { value: Forma; disabled?: boolean; onChange: (change: Partial<Forma>) => void }) {
  return (
    <>
      <Eleccion label="Formato">
        <Selector label="Formato" value={format} disabled={disabled} options={FORMATS.map((value) => ({ value, label: FORMAT_LABEL[value], icon: FORMAT_ICON[value] }))} onChange={(value) => onChange({ format: value as Format })} />
      </Eleccion>
      {format === 'story' && (
        <Eleccion label="Story de">
          <Selector label="Story de" value={story_material} disabled={disabled} options={STORY_MATERIALS.map((value) => ({ value, label: value === 'foto' ? 'Foto' : 'Video' }))} onChange={(value) => onChange({ story_material: value as Forma['story_material'] })} />
        </Eleccion>
      )}
      {format === 'motion' && (
        <div className="sq-renglon">
          <span>
            Voz en off
            <span className="nota">{voiceover ? 'Grabas tu voz leyendo el guion.' : 'Texto en pantalla, música y efectos.'}</span>
          </span>
          <Interruptor label="Voz en off" on={voiceover === true} disabled={disabled} onChange={(on) => onChange({ voiceover: on })} />
        </div>
      )}
    </>
  );
}

type Props = { item: ItemView; guardado: Guardado; onSave: (changes: Record<string, unknown>) => Promise<unknown>; onFormat: (changes: Partial<Forma>) => void };

/** De qué trata la pieza y qué forma tiene. */
export function CamposDePieza({ item, guardado, onSave, onFormat }: Props) {
  const { allowed, duration_range: range, target_seconds: target } = item;
  const locked = !allowed.content;
  return (
    <>
      <Campo kind="corto" label="Idea" value={item.title} placeholder="De qué trata la pieza" disabled={locked} guardado={guardado} onSave={(title) => onSave({ title })} />
      <Campo kind="largo" label="Mensaje" value={item.message} placeholder="Qué se debe entender" disabled={locked} guardado={guardado} onSave={(message) => onSave({ message })} />
      <FormatoDePieza value={item} disabled={!allowed.format} onChange={onFormat} />
      {range && (
        <Campo
          label="Duración objetivo, en segundos"
          numeric
          help={`Escribe de ${range.min} a ${range.max}, o déjala vacía y la decide el productor.`}
          value={target === null || target === undefined ? '' : String(target).replace('.', ',')}
          disabled={locked}
          guardado={guardado}
          onSave={async (text) => {
            const seconds = text.trim() === '' ? null : Number(text.replace(',', '.'));
            if (Number.isNaN(seconds)) throw new Error('Escribe un número, como 22,5.');
            await onSave({ target_seconds: seconds });
          }}
        />
      )}
      {recordsVideo(item) && (
        <Campo kind="corto" label="Qué no tapar" help="Protege siempre los rostros, aunque no los escribas." placeholder="La taza, la pantalla del portátil" value={item.keep_visible} disabled={locked} guardado={guardado} onSave={(keep_visible) => onSave({ keep_visible })} />
      )}
    </>
  );
}
