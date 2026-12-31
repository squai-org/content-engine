import { useEffect, useRef, useState } from 'react';
import type { Profile } from '../api.ts';
import type { Place, View } from '../place.ts';
import { foldedProfiles, saveFoldedProfiles } from '../preferences.ts';
import { BotonIcono } from './BotonIcono.tsx';
import { Conversaciones } from './Conversaciones.tsx';
import { Esqueleto } from './Esqueleto.tsx';
import { Icono, type IconoName } from './Icono.tsx';
import './Menu.css';
import { Numero } from './Numero.tsx';

/** Lo que está siempre a la mano. Lo demás se abre desde el pie del menú. */
export const PRIMERAS: { view: View; label: string; icon: IconoName }[] = [
  { view: 'principal', label: 'Estudio', icon: 'casa' },
  { view: 'calendario', label: 'Calendario', icon: 'calendario' },
  { view: 'biblioteca', label: 'Biblioteca', icon: 'carpeta' },
];

export type MenuProps = {
  place: Place;
  /** El perfil activo. */
  profile: string;
  profiles: Profile[] | null;
  /** Por qué no llegaron los perfiles: se reintenta desde la cabecera. */
  profilesError?: string;
  /** Cuántas cosas esperan a la persona en cada perfil. */
  waiting: Record<string, number>;
  /** Al cambiar, los chats se vuelven a pedir. */
  pulse: unknown;
  onView: (view: View) => void;
  onThread: (profile: string, thread?: string) => void;
  onSettings: () => void;
  onAnalytics: () => void;
};

/** Los chats, en una carpeta por perfil. */
function Carpetas({ place, profiles, profilesError, pulse, onThread }: Pick<MenuProps, 'place' | 'profiles' | 'profilesError' | 'pulse' | 'onThread'>) {
  const [folded, setFolded] = useState(foldedProfiles);
  const toggle = (id: string) => {
    const next = folded.includes(id) ? folded.filter((each) => each !== id) : [...folded, id];
    setFolded(next);
    saveFoldedProfiles(next);
  };
  return (
    <div className="sq-menu-carpetas">
      {!profiles && !profilesError && <Esqueleto label="Cargando los chats" shape="lista" />}
      {profiles?.map(({ id, name }) => {
        const open = !folded.includes(id);
        return (
          <section key={id} className="sq-menu-carpeta" aria-label={`Chats de ${name}`}>
            <div className="sq-menu-fila">
              <button type="button" className="sq-menu-item sq-menu-perfil" aria-expanded={open} onClick={() => toggle(id)}>
                <span className="sq-menu-texto">{name}</span>
                <Icono name="abajo" />
              </button>
              <BotonIcono icon="mas" label={`Nuevo chat en ${name}`} onClick={() => onThread(id)} />
            </div>
            {open && <Conversaciones profile={id} pulse={pulse} current={place.view === 'chat' && place.profile === id ? place.thread : undefined} onThread={(thread) => onThread(id, thread)} />}
          </section>
        );
      })}
    </div>
  );
}

/** El menú de la izquierda (`NavAdaptable` del kit). Con `rail`, solo sus íconos. */
export function Menu({ rail, onRail, ...props }: MenuProps & { rail: boolean; /** Lo recoge o lo muestra; en una ventana mediana lo abre encima. */ onRail: () => void }) {
  const { place, profile, waiting, onView, onSettings, onAnalytics } = props;
  return (
    <nav className={`sq-menu${rail ? ' sq-menu-rail' : ''}`} aria-label="Menú">
      <div className="sq-menu-marca">
        {!rail && <span className="titulo-3">Contenido</span>}
        <BotonIcono icon="lateral" label={rail ? 'Mostrar el menú' : 'Recoger el menú'} mirrored={rail} onClick={onRail} />
      </div>
      {PRIMERAS.map(({ view, label, icon }) => (
        <button key={view} type="button" className="sq-menu-item" data-ayuda={rail ? label : undefined} aria-current={place.view === view ? 'page' : undefined} onClick={() => onView(view)}>
          <Icono name={icon} size={20} />
          <span className={rail ? 'sq-chat-oculto' : 'sq-menu-texto'}>{label}</span>
          {view === 'principal' && <Numero count={waiting[profile] ?? 0} />}
        </button>
      ))}
      {rail ? <div className="sq-menu-carpetas" /> : <Carpetas {...props} />}
      <div className="sq-menu-pie">
        <BotonIcono icon="ajustes" label="Ajustes" aria-haspopup="dialog" onClick={onSettings} />
        <BotonIcono icon="barras" label="Analítica" aria-haspopup="dialog" onClick={onAnalytics} />
      </div>
    </nav>
  );
}

/** El menú encima de lo demás, donde no cabe al lado: perfiles, chats, Ajustes y Analítica. Elegir algo lo cierra. */
export function Cajon({ onClose, onView, onThread, onSettings, onAnalytics, ...props }: MenuProps & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const then = <Args extends unknown[]>(act: (...args: Args) => void) => (...args: Args) => {
    onClose();
    act(...args);
  };
  return (
    <dialog
      ref={dialog}
      className="sq-cajon"
      aria-label="Perfiles y chats"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // Tocar fuera lo cierra: el velo es parte del diálogo.
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <Menu {...props} rail={false} onRail={onClose} onView={then(onView)} onThread={then(onThread)} onSettings={then(onSettings)} onAnalytics={then(onAnalytics)} />
    </dialog>
  );
}

/** Las pestañas de abajo, en el teléfono. */
export function Pestanas({ place, waiting, tasks, onView, onTasks }: Pick<MenuProps, 'place' | 'onView'> & { waiting: number; tasks: boolean; onTasks: () => void }) {
  const tab = (key: string, label: string, icon: IconoName, on: boolean, act: () => void, count = 0) => (
    <button key={key} type="button" className="sq-pestana" aria-current={on ? 'page' : undefined} onClick={act}>
      <Icono name={icon} size={20} />
      {label}
      <Numero count={count} />
    </button>
  );
  const [first, ...rest] = PRIMERAS.map(({ view, label, icon }) =>
    tab(view, label, icon, !tasks && (place.view === view || (view === 'principal' && place.view === 'chat')), () => onView(view)));
  return (
    <nav className="sq-pestanas" aria-label="Menú">
      {first}
      {tab('tareas', 'Producción', 'hecho', tasks, onTasks, waiting)}
      {rest}
    </nav>
  );
}
