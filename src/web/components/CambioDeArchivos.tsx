import type { ChangeRow, ColorChange, FilesChange } from '../../server/domain.ts';
import './CambioDeArchivos.css';
import { Icono, type IconoName } from './Icono.tsx';
import { Mosaico } from './Tarjeta.tsx';
import { Comparacion } from './Versiones.tsx';

/** Lo que cabe en la miniatura sin que un color deje de reconocerse. */
const STRIPES = 8;
const ICONS: Record<string, IconoName> = { templates: 'laminas', componentes: 'laminas', memoria: 'idea' };

/** De un vistazo: la paleta, la letra o, si es un texto, una hoja. */
function Muestrario({ row: { colors, font, kind } }: { row: ChangeRow }) {
  if (!colors.length && !font) return <Mosaico icon={ICONS[kind] ?? 'pagina'} />;
  return (
    <span className="sq-cambio-muestra" aria-hidden="true">
      {colors.length ? (
        colors.slice(0, STRIPES).map(({ name, before, value }) => <span key={name} className="sq-cambio-color" style={{ background: value ?? before ?? undefined }} />)
      ) : (
        <span className="sq-cambio-letra" style={{ fontFamily: `"${font}", var(--font-texto)` }}>Aa</span>
      )}
    </span>
  );
}

/** Los colores que ya estaban: el de antes y el de ahora, uno al lado del otro. */
export function Colores({ colors }: { colors: ColorChange[] }) {
  const changed = colors.filter(({ before, value }) => before && value);
  if (!changed.length) return null;
  return (
    <ul className="sq-cambio-colores cuerpo">
      {changed.slice(0, STRIPES).map(({ name, before, value }) => (
        <li key={name}>
          <span className="sq-cambio-punto" style={{ background: before! }} aria-hidden="true" />
          <Icono name="flecha" size={12} />
          <span className="sq-cambio-punto" style={{ background: value! }} aria-hidden="true" />
          {name}
          <span className="sq-chat-oculto">{` pasa de ${before} a ${value}`}</span>
        </li>
      ))}
    </ul>
  );
}

/** El texto exacto de cada archivo, línea a línea, para quien lo quiera leer. */
const Textos = ({ change: { about, texts } }: { change: FilesChange }) => (
  <div className="sq-cambio-textos">
    {about.length > 0 && (
      <div className="sq-cambio-alcance">
        {about.map((line) => <p key={line} className="cuerpo">{line}</p>)}
      </div>
    )}
    {texts.map(({ title: file, facts, fragments }) => (
      <section key={file} aria-label={file}>
        {(texts.length > 1 || facts.length > 0) && <h3 className="etiqueta">{file}</h3>}
        {facts.map((fact) => <p key={fact} className="cuerpo">{fact}</p>)}
        {fragments.map(([before, after], index) => <Comparacion key={index} before={before} after={after} />)}
      </section>
    ))}
  </div>
);

/** Qué cambia en unos archivos, sin su código, para la `Tarjeta`. A quién alcanza solo importa antes de confirmar. */
export function cambio(change: FilesChange, /** Si todavía se puede confirmar. */ open: boolean) {
  const { rows, notes, texts } = change;
  const [only] = rows;
  // Con un solo archivo, el título de la tarjeta ya dice cuál es.
  return {
    ...(rows.length === 1
      ? { icon: <Muestrario row={only} />, lead: only.headline, text: only.line }
      : { icon: null, items: rows.map((row) => ({ title: row.title, thumb: <Muestrario row={row} />, lead: row.headline, text: row.line, children: <Colores colors={row.colors} /> })) }),
    notes: open ? notes : [],
    more: texts.length ? { label: 'Ver cambios', content: <Textos change={change} /> } : null,
  };
}
