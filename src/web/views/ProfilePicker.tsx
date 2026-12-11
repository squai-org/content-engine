import { useEffect, useState } from 'react';
import { api, type Profile } from '../api.ts';

/** De qué perfil se ven y se editan los archivos de la biblioteca; con un solo perfil no se muestra. */
export function ProfilePicker({ value, onChange }: { value: string; onChange: (profile: string) => void }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);

  useEffect(() => {
    api<Profile[]>('/profiles')
      .then(setProfiles)
      .catch(() => setProfiles([]));
  }, []);

  if (profiles.length < 2) return null;
  return (
    <select aria-label="Perfil" value={value} onChange={(event) => onChange(event.target.value)}>
      {profiles.map((profile) => (
        <option key={profile.id} value={profile.id}>
          {profile.name}
        </option>
      ))}
    </select>
  );
}
