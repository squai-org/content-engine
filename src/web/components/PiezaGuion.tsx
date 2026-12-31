import { guionText, type ItemView, recordsVideo, type Slide } from '../api.ts';
import type { Guardado } from '../guardado.ts';
import { Campo } from './Campo.tsx';
import './PiezaGuion.css';

type Spec = NonNullable<ItemView['spec']>;
type Line = keyof Pick<Slide, 'kicker' | 'title' | 'body'>;

const Parte = ({ title, children }: { title: string; children: string }) => (
  <section className="sq-hoja-parte" aria-label={title}>
    <h3 className="etiqueta">{title}</h3>
    <p className="cuerpo-grande">{children}</p>
  </section>
);

/** Lo que dice una lámina, en el orden en que se lee. */
const spoken = ({ kicker, title, body }: Slide) => [kicker, title, body].filter(Boolean).join('\n');

/** El guion, las tomas y la propuesta de composición con que se hace una pieza, para leerlos. */
export function Guion({ spec }: { spec: Spec }) {
  const guion = guionText(spec);
  return (
    <div className="sq-hoja">
      {spec.slides.map((slide, index) => spoken(slide) && <Parte key={index} title={spec.slides.length > 1 ? `Lámina ${index + 1}` : 'Texto de la imagen'}>{spoken(slide)}</Parte>)}
      {guion && <Parte title="Guion">{guion}</Parte>}
      {spec.tomas && <Parte title="Tomas">{spec.tomas}</Parte>}
      {spec.propuesta?.map(({ titulo, texto }, index) => <Parte key={index} title={titulo}>{texto}</Parte>)}
    </div>
  );
}

type Props = { item: ItemView; spec: Spec; guardado: Guardado; onSave: (changes: Record<string, unknown>) => Promise<unknown> };

const LINES: [Line, string][] = [['kicker', 'Antetítulo'], ['title', 'Título'], ['body', 'Texto']];

/** Lo mismo antes de producirla: cada parte se corrige ahí y la pieza se hace con lo que quede. */
export function GuionEditable({ item, spec, guardado, onSave }: Props) {
  const { slides, propuesta = [], tomas = '' } = spec;
  const script = spec.script || (spec.guion?.beats ?? []).map(({ text }) => text).join('\n\n');
  const texts = slides.map(({ kicker, title, body }) => ({ kicker, title, body }));
  return (
    <div className="sq-hoja">
      {texts.map((slide, index) => (
        <fieldset key={index} className="sq-hoja-lamina">
          <legend className="etiqueta">{slides.length > 1 ? `Lámina ${index + 1}` : 'Texto de la imagen'}</legend>
          {LINES.map(([line, name]) => (
            <Campo
              key={line}
              kind={line === 'body' ? 'largo' : 'corto'}
              label={slides.length > 1 ? `${name} de la lámina ${index + 1}` : name}
              quiet
              placeholder={name}
              value={slide[line]}
              guardado={guardado}
              onSave={(text) => onSave({ slides: texts.map((each, at) => (at === index ? { ...each, [line]: text } : each)) })}
            />
          ))}
        </fieldset>
      ))}
      {(script || !slides.length) && <Campo kind="largo" label="Guion" value={script} guardado={guardado} onSave={(text) => onSave({ script: text })} />}
      {(recordsVideo(item) || tomas) && <Campo kind="largo" label="Tomas" value={tomas} guardado={guardado} onSave={(text) => onSave({ tomas: text })} />}
      {propuesta.map(({ titulo, texto }, index) => (
        <Campo
          key={index}
          kind="largo"
          label={titulo}
          value={texto}
          guardado={guardado}
          onSave={(text) => onSave({ propuesta: propuesta.map((part, at) => (at === index ? { titulo, texto: text } : part)) })}
        />
      ))}
    </div>
  );
}
