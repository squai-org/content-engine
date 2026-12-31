import { useState } from 'react';
import type { ChangeRow, ColorChange, FilesChange } from '../../server/domain.ts';
import { Boton } from './Boton.tsx';
import { Dialogo } from './Dialogo.tsx';
import { Icono, type IconoName } from './Icono.tsx';
import { Comparacion } from './Versiones.tsx';
import './CambioDeArchivos.css';

/** Lo que cabe en la miniatura sin que un color deje de reconocerse. */
const STRIPES = 8;
const ICONS: Record<string, IconoName> = { templates: 'laminas', componentes: 'laminas', memoria: 'idea' };

/** De un vistazo: la paleta, la letra o, si es un texto, una hoja. */
function Muestrario({ row: { colors, font, kind } }: { row: ChangeRow }) {
  return (
    <span className="sq-cambio-muestra" aria-hidden="true">
      {colors.length ? (
        colors.slice(0, STRIPES).map(({ name, before, value }) => <span key={name} className="sq-cambio-color" style={{ background: value ?? before ?? undefined }} />)
      ) : font ? (
        <span className="sq-cambio-letra" style={{ fontFamily: `"${font}", var(--font-texto)` }}>Aa</span>
      ) : (
        <Icono name={ICONS[kind] ?? 'pagina'} />
      )}
    </span>
  );
}

/** Los colores que ya estaban: el de antes y el de ahora, uno al lado del otro. */
function Cambiados({ colors }: { colors: ColorChange[] }) {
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

/** Qué cambia en unos archivos, sin su código. A quién alcanza solo importa antes de confirmar. */
export function CambioDeArchivos({ change: { rows, notes }, open }: { change: FilesChange; /** Si todavía se puede confirmar. */ open: boolean }) {
  return (
    <>
      <ul className="sq-cambio">
        {rows.map((row) => (
          <li key={row.title}>
            <Muestrario row={row} />
            <div>
              {/* Con un solo archivo, el título de la tarjeta ya dice cuál es. */}
              {rows.length > 1 && <p className="sq-cambio-titulo etiqueta">{row.title}</p>}
              <p className={rows.length > 1 ? 'cuerpo' : 'sq-cambio-titulo etiqueta'}>{row.headline}</p>
              {row.line && <p className="sq-cambio-linea cuerpo">{row.line}</p>}
              <Cambiados colors={row.colors} />
            </div>
          </li>
        ))}
      </ul>
      {open && notes.map((note) => <p key={note} className="cuerpo">{note}</p>)}
    </>
  );
}

/** El texto exacto de cada archivo, línea a línea, para quien lo quiera leer. */
export function VerCambios({ title, change: { about, texts } }: { title: string; change: FilesChange }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Boton tone="texto" onClick={() => setOpen(true)}>Ver cambios</Boton>
      {open && (
        <Dialogo title={title} wide onClose={() => setOpen(false)}>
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
          <div className="sq-dialogo-acciones">
            <Boton onClick={() => setOpen(false)}>Cerrar</Boton>
          </div>
        </Dialogo>
      )}
    </>
  );
}
