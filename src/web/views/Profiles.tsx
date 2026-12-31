import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api, type Profile, type ProfileType } from '../api.ts';
import { Icon, Modal, Segmented } from '../ui.tsx';
import { Channels } from './Channels.tsx';
import { Boton } from '../components/Boton.tsx';
import { Carga } from '../components/Carga.tsx';
import { Planificacion } from '../components/Planificacion.tsx';
import { Eleccion, Selector } from '../components/Selector.tsx';

type Props = {
  /** El perfil abierto; sin él se ven las tarjetas. */
  open?: string;
  onOpen: (profile?: string) => void;
  timezone: string;
  /** Abre la Biblioteca del perfil, donde se consultan su ficha, su estrategia y todo lo demás. */
  onLibrary: (profile: string) => void;
  /** Al guardar la planificación de un perfil. */
  onPlanningSaved?: () => void;
  /** Al conectar o desconectar un canal (el Instagram de squai es el que publica y da la analítica). */
  onChannelsChanged?: () => void;
  /** De vuelta de conectar una cuenta: el perfil que la conectó (se abre en Canales) y el error, si lo hubo. */
  returned?: { profile: string; notice: string };
};
type Tab = 'canales' | 'planificacion';

const TYPE_LABEL: Record<ProfileType, string> = { empresa: 'Empresa', persona: 'Persona' };

/** La foto del perfil: el avatar de su primer canal conectado o un ícono genérico. */
function Avatar({ profile }: { profile: Profile }) {
  return profile.avatar ? (
    <img className="profile-avatar" src={profile.avatar} alt="" />
  ) : (
    <span className="profile-avatar">
      <Icon name={profile.type === 'persona' ? 'users' : 'globe'} size={28} />
    </span>
  );
}

/** Asistente corto: nombre, tipo y, si se quiere, de qué perfil copiar templates, sistema de diseño y skills. */
function Wizard({ profiles, onClose, onCreated }: { profiles: Profile[]; onClose: () => void; onCreated: (profile: Profile) => void }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<ProfileType>('persona');
  const [copyFrom, setCopyFrom] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      onCreated(await api<Profile>('/profiles', 'POST', { name, type, copyFrom: copyFrom || undefined }));
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  return (
    <Modal onClose={onClose}>
      <form onSubmit={submit}>
        <header className="sheet-head">
          <b>Nuevo perfil</b>
          <div className="spacer" />
          <button type="button" className="round" onClick={onClose} aria-label="Cerrar">
            <Icon name="close" size={14} />
          </button>
        </header>
        <div className="sheet-form">
          <label className="field">
            <span>Nombre</span>
            <input autoFocus required value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <div className="field">
            <span>Tipo</span>
            <Segmented
              value={type}
              options={[
                { value: 'persona', label: TYPE_LABEL.persona },
                { value: 'empresa', label: TYPE_LABEL.empresa },
              ]}
              onChange={setType}
            />
          </div>
          <Eleccion label="Copiar configuración de">
            <Selector
              label="Copiar configuración de"
              value={copyFrom}
              options={[{ value: '', label: 'Ninguno' }, ...profiles.map(({ id, name }) => ({ value: id, label: name }))]}
              onChange={setCopyFrom}
            />
          </Eleccion>
          <p className="muted">Copia sus plantillas, su sistema de diseño y sus skills. Editar la copia no cambia el perfil original.</p>
          {error && <span className="error-text">{error}</span>}
        </div>
        <footer className="sheet-foot">
          <div className="spacer" />
          <button type="submit" className="primary" disabled={!name.trim()}>
            Crear perfil
          </button>
        </footer>
      </form>
    </Modal>
  );
}

/** Perfiles: una tarjeta por perfil y la página de cada uno con sus canales y su planificación. */
export function Profiles({ open, onOpen, timezone, onLibrary, onPlanningSaved, onChannelsChanged, returned }: Props) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  // La tarjeta y la página muestran el estado al día del perfil abierto (activo, foto).
  const current = profiles?.find((profile) => profile.id === open);
  const [tab, setTab] = useState<Tab>('canales');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    api<Profile[]>('/profiles')
      .then(setProfiles)
      .catch((failure: Error) => setError(failure.message));
  }, []);

  useEffect(load, [load]);

  const missing = open !== undefined && !!profiles?.length && !current;

  if (current) {
    return (
      <section className="view">
        <header className="toolbar">
          <button type="button" className="round" onClick={() => onOpen()} aria-label="Volver a Perfiles">
            <Icon name="left" size={14} />
          </button>
          <h1 className="title">{current.name}</h1>
          <span className="muted">{TYPE_LABEL[current.type]}</span>
          <div className="spacer" />
          <Boton onClick={() => onLibrary(current.id)}>Biblioteca</Boton>
          <Segmented
            value={tab}
            options={[
              { value: 'canales', label: 'Canales' },
              { value: 'planificacion', label: 'Planificación' },
            ]}
            onChange={setTab}
          />
        </header>
        {tab === 'canales' && (
          <Channels
            key={current.id}
            profile={current}
            notice={current.id === returned?.profile ? (returned?.notice ?? '') : ''}
            onChanged={() => {
              load();
              onChannelsChanged?.();
            }}
          />
        )}
        {tab === 'planificacion' && (
          <div className="scroll">
            <Planificacion key={current.id} profile={current} timezone={timezone} onSaved={onPlanningSaved} />
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Perfiles</h1>
        <div className="spacer" />
        {((profiles && error) || missing) && <span className="error-text">{error || 'No existe ese perfil.'}</span>}
        <button type="button" onClick={() => setCreating(true)}>
          <Icon name="plus" size={14} />
          Nuevo perfil
        </button>
      </header>
      <div className="scroll">
        {!profiles && <Carga label="Cargando los perfiles" error={error} onRetry={load} shape="tarjetas" />}
        <div className="cards">
          {profiles?.map((profile) => (
            <button
              key={profile.id}
              type="button"
              className="card"
              onClick={() => {
                setTab('canales');
                onOpen(profile.id);
              }}
            >
              <Avatar profile={profile} />
              <span className="card-body">
                <b>{profile.name}</b>
                <span className="muted">{TYPE_LABEL[profile.type]}</span>
                <span className={`pill ${profile.active ? 'active' : ''}`}>
                  {profile.active ? 'Activo' : 'Inactivo: sin canales conectados'}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
      {creating && (
        <Wizard
          profiles={profiles ?? []}
          onClose={() => setCreating(false)}
          onCreated={(profile) => {
            setCreating(false);
            setProfiles((list) => [...(list ?? []), profile]);
            load();
            setTab('canales');
            onOpen(profile.id);
          }}
        />
      )}
    </section>
  );
}
