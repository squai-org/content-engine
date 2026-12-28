import { useEffect, useState } from 'react';
import {
  api,
  canActivate,
  channelId,
  type ChannelInfo,
  type ChannelKey,
  NETWORK_LABEL,
  type Profile,
  SQUAI,
  type Taxonomy,
} from '../api.ts';

/** Lo elegido al crear una pieza a mano: su perfil dueño, sus canales y las sugerencias de ese perfil; `null` si no han cargado. */
export type OwnerChoice = { profile_id: string; channels: ChannelKey[]; taxonomy: Taxonomy | null };

/**
 * Perfil dueño y canales de una pieza nueva. Empieza en `profile`, si está activo.
 * Solo ofrece perfiles activos; los canales son los conectados del dueño y, si es una empresa, los de personas para amplificarla.
 */
export function OwnerFields({ profile: initial, onChange }: { profile: string; onChange: (choice: OwnerChoice | null) => void }) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [connected, setConnected] = useState<Record<string, ChannelKey[]>>({});
  const [ownerId, setOwnerId] = useState('');
  const [taxonomy, setTaxonomy] = useState<Taxonomy | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      const active = (await api<Profile[]>('/profiles')).filter((profile) => profile.active);
      const infos = await Promise.all(active.map((profile) => api<ChannelInfo[]>(`/profiles/${profile.id}/channels`)));
      const channels = Object.fromEntries(
        active.map((profile, index) => [
          profile.id,
          infos[index].filter((info) => info.connected).map(({ network }) => ({ profile_id: profile.id, network })),
        ]),
      );
      setConnected(channels);
      setProfiles(active);
      const owner = [initial, SQUAI.id].map((id) => active.find((profile) => profile.id === id)).find(Boolean) ?? active[0];
      if (owner) {
        setOwnerId(owner.id);
        setSelected(channels[owner.id].map(channelId));
      }
    })().catch((failure) => setError((failure as Error).message));
  }, []);

  useEffect(() => {
    if (!ownerId) return;
    let current = true;
    setTaxonomy(null);
    // Solo son sugerencias: si no cargan, la pieza se crea igual.
    api<Taxonomy>(`/profiles/${ownerId}/taxonomy`)
      .then((loaded) => current && setTaxonomy(loaded))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [ownerId]);

  useEffect(() => {
    const options = Object.values(connected).flat();
    onChange(
      ownerId
        ? { profile_id: ownerId, taxonomy, channels: options.filter((channel) => selected.includes(channelId(channel))) }
        : null,
    );
  }, [ownerId, taxonomy, selected, connected, onChange]);

  if (error) return <p className="error">{error}</p>;
  if (!profiles) return null;
  if (profiles.length === 0) {
    return <p className="muted note">Ningún perfil está activo: conecta un canal desde Perfiles para crear piezas.</p>;
  }
  const owner = profiles.find((profile) => profile.id === ownerId) as Profile;
  const options = profiles
    .filter((profile) => canActivate(owner, profile))
    .flatMap((profile) => connected[profile.id].map((channel) => ({ ...channel, label: `${profile.name} · ${NETWORK_LABEL[channel.network]}` })));

  return (
    <div className="group">
      <label className="row">
        <span>Perfil dueño</span>
        <select
          value={ownerId}
          onChange={(event) => {
            setOwnerId(event.target.value);
            setSelected(connected[event.target.value].map(channelId));
          }}
        >
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <span>Canales</span>
        <div>
          {options.map((channel) => {
            const key = channelId(channel);
            return (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={selected.includes(key)}
                  onChange={(event) =>
                    setSelected((current) => (event.target.checked ? [...current, key] : current.filter((other) => other !== key)))
                  }
                />{' '}
                {channel.label}
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}
