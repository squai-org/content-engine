import { useState } from 'react';
import type { Profile } from '../api.ts';
import { savedTheme, saveTheme, type Theme } from '../preferences.ts';
import './Cabecera.css';
import { type Option, Selector } from './Selector.tsx';

const THEMES: Option[] = [
  { value: 'system', label: 'Sistema', icon: 'pantalla' },
  { value: 'light', label: 'Claro', icon: 'sol' },
  { value: 'dark', label: 'Oscuro', icon: 'luna' },
];

type Props = {
  profile: string;
  /** `null` mientras cargan. */
  profiles: Profile[] | null;
  profilesError: string;
  onLoadProfiles: () => Promise<void>;
  onProfile: (id: string) => void;
};

/** Lo que vale para toda la app: el tema y el perfil activo. */
export function Cabecera({ profile, profiles, profilesError, onLoadProfiles, onProfile }: Props) {
  const [theme, setTheme] = useState(savedTheme);
  return (
    <div className="sq-cabecera">
      <Selector
        label="Tema"
        compact
        value={theme}
        options={THEMES}
        onChange={(next) => {
          saveTheme(next as Theme);
          setTheme(next as Theme);
        }}
      />
      <Selector
        label="Perfil"
        value={profile}
        options={profiles && profiles.map(({ id, name }) => ({ value: id, label: name }))}
        error={profilesError}
        onLoad={onLoadProfiles}
        onChange={onProfile}
      />
    </div>
  );
}
