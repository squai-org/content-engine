import type { ReactNode } from 'react';
import type { Profile } from '../api.ts';
import { Boton } from './Boton.tsx';
import { BotonIcono } from './BotonIcono.tsx';
import './Cabecera.css';
import { Numero } from './Numero.tsx';
import { Selector } from './Selector.tsx';

export type CabeceraProps = {
  /** Con él, la cabecera es de la vista; sin él, la vista ya trae el suyo. */
  title?: string;
  /** Antes del título. */
  before?: ReactNode;
  profile: string;
  /** `null` mientras cargan. */
  profiles: Profile[] | null;
  profilesError: string;
  onLoadProfiles: () => Promise<void>;
  onProfile: (id: string) => void;
  /** Abre el menú, donde no está a la vista. */
  onMenu?: () => void;
  /** Abre Producción, si está cerrado, y cuántas cosas esperan a la persona. */
  tasks?: { waiting: number; onOpen: () => void };
};

/** Abre Producción, con cuántas cosas esperan a la persona. */
export const BotonProduccion = ({ waiting, onOpen }: NonNullable<CabeceraProps['tasks']>) => (
  <Boton onClick={onOpen}>
    Producción
    <Numero count={waiting} />
  </Boton>
);

/** Arriba del centro: dónde se está, con qué perfil, y cómo volver a lo que está cerrado. */
export function Cabecera({ title, before, profile, profiles, profilesError, onLoadProfiles, onProfile, onMenu, tasks }: CabeceraProps) {
  return (
    <header className="sq-cabecera">
      {onMenu && <BotonIcono icon="lateral" label="Mostrar el menú" mirrored onClick={onMenu} />}
      {before}
      {title === undefined ? <span className="sq-cabecera-hueco" /> : <h1 className="titulo-3">{title}</h1>}
      <Selector
        label="Perfil"
        value={profile}
        options={profiles && profiles.map(({ id, name }) => ({ value: id, label: name }))}
        error={profilesError}
        onLoad={onLoadProfiles}
        onChange={onProfile}
      />
      {tasks && <BotonProduccion {...tasks} />}
    </header>
  );
}
