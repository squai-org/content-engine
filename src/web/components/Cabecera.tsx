import type { ReactNode } from 'react';
import type { Profile } from '../api.ts';
import { Boton } from './Boton.tsx';
import { BotonIcono } from './BotonIcono.tsx';
import { GENERAL } from '../place.ts';
import './Cabecera.css';
import { Numero } from './Numero.tsx';
import { Selector } from './Selector.tsx';

export type CabeceraProps = {
  /** Con él, la cabecera es de la vista; sin él, la vista ya trae el suyo. */
  title?: string;
  /** Antes del título. */
  before?: ReactNode;
  /** El buscador de una vista que lo lleva. */
  search?: ReactNode;
  /** En la Biblioteca se elige también lo General: lo elegido, `GENERAL` o un perfil. */
  scope?: string;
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
export function Cabecera({ title, before, search, scope, profile, profiles, profilesError, onLoadProfiles, onProfile, onMenu, tasks }: CabeceraProps) {
  const names = profiles?.map(({ id, name }) => ({ value: id, label: name })) ?? null;
  const options = scope === undefined ? names : names && [{ value: GENERAL, label: 'General' }, ...names];
  const value = scope ?? profile;
  return (
    <header className="sq-cabecera">
      {onMenu && <BotonIcono icon="lateral" label="Mostrar el menú" mirrored onClick={onMenu} />}
      {before}
      {title === undefined ? <span className="sq-cabecera-hueco" /> : <h1 className="titulo-3">{title}</h1>}
      {search}
      <Selector
        label="Perfil"
        value={value}
        // La URL puede pedir un perfil que no existe: se dice cuál.
        options={options && (options.some((option) => option.value === value) ? options : [...options, { value, label: value }])}
        error={profilesError}
        onLoad={onLoadProfiles}
        onChange={onProfile}
      />
      {tasks && <BotonProduccion {...tasks} />}
    </header>
  );
}
