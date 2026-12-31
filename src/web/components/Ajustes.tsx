import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { AppStatus, Profile } from '../api.ts';
import type { Tamano } from '../disposicion.ts';
import type { View } from '../place.ts';
import { savedTheme, saveTheme, type Theme } from '../preferences.ts';
import './Ajustes.css';
import { Boton } from './Boton.tsx';
import { BotonIcono } from './BotonIcono.tsx';
import { Esqueleto } from './Esqueleto.tsx';
import { Icono } from './Icono.tsx';

const THEMES: [Theme, string][] = [
  ['system', 'Sistema'],
  ['light', 'Claro'],
  ['dark', 'Oscuro'],
];

type Props = {
  size: Tamano;
  status: AppStatus;
  profiles: Profile[] | null;
  /** Cuántas piezas están en revisión. */
  review: number;
  /** Abre una vista en el centro. */
  onView: (view: View) => void;
  onClose: () => void;
};

const Dato = ({ name, children }: { name: string; children: ReactNode }) => (
  <p className="sq-ajustes-fila cuerpo">
    <span>{name}</span>
    <span>{children}</span>
  </p>
);

function Apariencia() {
  const [theme, setTheme] = useState(savedTheme);
  return (
    <>
      <div className="sq-ajustes-temas" role="radiogroup" aria-label="Tema">
        {THEMES.map(([value, label]) => (
          <label key={value} className="sq-ajustes-fila cuerpo">
            <input
              type="radio"
              name="tema"
              checked={theme === value}
              onChange={() => {
                saveTheme(value);
                setTheme(value);
              }}
            />
            {label}
            {theme === value && <Icono name="check" />}
          </label>
        ))}
      </div>
      <p className="nota">Sistema sigue el modo claro u oscuro del dispositivo.</p>
    </>
  );
}

/** Los ajustes de la app (`VentanaAjustes` del kit): se elige a la izquierda y se ve a la derecha. Lo que necesita más sitio se abre en el centro. */
export function Ajustes({ size, status, profiles, review, onView, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const phone = size === 'telefono';
  /** En el teléfono se ve primero la lista. */
  const [chosen, setChosen] = useState<string | null>(phone ? null : 'Apariencia');
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const sections: { name: string; view?: View; body: ReactNode }[] = [
    { name: 'Apariencia', body: <Apariencia /> },
    {
      name: 'Perfiles',
      view: 'perfiles',
      body: (
        <>
          {!profiles && <Esqueleto label="Cargando los perfiles" shape="lista" rows={2} />}
          {profiles?.map(({ id, name, active }) => <Dato key={id} name={name}>{active ? 'Con cuentas' : 'Sin cuentas'}</Dato>)}
          <Dato name="Cuentas conectadas">{status.accounts}</Dato>
        </>
      ),
    },
    { name: 'Revisión', view: 'revision', body: <Dato name="Piezas en revisión">{review}</Dato> },
    { name: 'Aprendizajes', view: 'aprendizajes', body: <p className="cuerpo">Lo que se aprendió de tus correcciones y de los resultados, para aceptarlo o quitarlo.</p> },
    { name: 'Analítica', view: 'analitica', body: <p className="cuerpo">Las cifras de lo publicado en cada cuenta.</p> },
    { name: 'Automatización', view: 'automatizacion', body: <p className="cuerpo">Lo que se hace solo cuando cambia una pieza o llega un día de la semana.</p> },
    { name: 'Credenciales', view: 'ajustes', body: <p className="cuerpo">Las claves de las aplicaciones de Meta y de LinkedIn.</p> },
    {
      name: 'Servidor',
      view: 'servidor',
      body: (
        <>
          <Dato name="Producción">{status.paused ? 'En pausa' : 'Activa'}</Dato>
          <p className="cuerpo">Las ejecuciones, los registros y el estado de la máquina.</p>
        </>
      ),
    },
  ];
  const section = sections.find(({ name }) => name === chosen);
  return (
    <dialog
      ref={dialog}
      className="sq-ajustes"
      aria-label="Ajustes"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // Tocar fuera la cierra: el velo es parte del diálogo.
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <div className="sq-ajustes-marco">
        {!(phone && section) && (
          <nav className="sq-ajustes-lista" aria-label="Secciones">
            <h2 className="titulo-3">Ajustes</h2>
            {sections.map(({ name }) => (
              <button key={name} type="button" className="sq-ajustes-seccion" aria-current={name === chosen || undefined} onClick={() => setChosen(name)}>
                {name}
              </button>
            ))}
          </nav>
        )}
        {section && (
          <section className="sq-ajustes-detalle" aria-label={section.name}>
            <div className="sq-ajustes-titulo">
              {phone && <BotonIcono icon="volver" label="Volver a Ajustes" onClick={() => setChosen(null)} />}
              <h3 className="subtitulo">{section.name}</h3>
            </div>
            {section.body}
            {section.view && (
              <Boton
                onClick={() => {
                  onClose();
                  onView(section.view as View);
                }}
              >
                Abrir {section.name}
              </Boton>
            )}
          </section>
        )}
        <span className="sq-ajustes-cierra">
          <BotonIcono icon="cerrar" label="Cerrar Ajustes" onClick={onClose} />
        </span>
      </div>
    </dialog>
  );
}
