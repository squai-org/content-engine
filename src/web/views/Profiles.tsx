import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, api, inProfile, type Profile, type ProfileType, type Taxonomy } from '../api.ts';
import { Icon, Modal, Segmented } from '../ui.tsx';
import { Channels } from './Channels.tsx';
import { History } from './History.tsx';
import { Learnings } from './Learnings.tsx';
import { ProfileTaxonomy } from './ProfileTaxonomy.tsx';
import { ProfileSkills } from './SkillModes.tsx';
import { Templates } from './Templates.tsx';
import { Resources } from './Resources.tsx';

type Props = {
  taxonomy: Taxonomy;
  sampling: boolean;
  onSample: (name: string, content: string, service: string, profile?: string) => void;
  onOpenItem: (itemId: string) => void;
  /** Al guardar la taxonomía o la planificación de un perfil (la de squai es la que usa el resto de la app). */
  onTaxonomySaved?: () => void;
  /** Al conectar o desconectar un canal (el Instagram de squai es el que publica y da la analítica). */
  onChannelsChanged?: () => void;
  /** De vuelta de conectar una cuenta: el perfil que se abre en su pestaña Canales y el error, si lo hubo. */
  returned?: { profile: string; notice: string };
};
type Tab = 'ficha' | 'estrategia' | 'canales' | 'taxonomia' | 'templates' | 'recursos' | 'skills' | 'aprendizajes';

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

/** Un documento del perfil (su ficha o su estrategia), editable y con historial; `optional` si puede no existir. */
function ProfileDoc({ profile, name, title, optional }: { profile: string; name: string; title: string; optional?: boolean }) {
  const path = inProfile(`/files/bases/${name}`, profile);
  const [content, setContent] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [history, setHistory] = useState(false);

  const load = useCallback(() => {
    setError('');
    api<{ content: string }>(path)
      .then((file) => {
        setContent(file.content);
        setSaved(file.content);
      })
      .catch((failure) => {
        if (failure instanceof ApiError && failure.status === 404) {
          setContent(null);
          setSaved(null);
        } else setError((failure as Error).message);
      });
  }, [path]);

  useEffect(load, [load]);

  async function save() {
    setError('');
    try {
      await api(path, 'PUT', { content: content ?? '' });
      setSaved(content);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  const dirty = content !== saved;
  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">{title}</h1>
        <div className="spacer" />
        {error && <span className="error-text">{error}</span>}
        {saved !== null && (
          <button type="button" onClick={() => setHistory(true)}>
            <Icon name="clock" size={14} />
            Historial
          </button>
        )}
        {content !== null && (
          <button type="button" className="primary" disabled={!dirty} onClick={save}>
            {dirty ? 'Guardar' : 'Guardado'}
          </button>
        )}
      </header>
      {content === null ? (
        <div className="empty">
          <p>{optional ? `Este perfil no tiene ${title.toLowerCase()}: es opcional.` : `Falta ${name}.`}</p>
          <button type="button" onClick={() => setContent(`# ${title}\n\n`)}>
            <Icon name="plus" size={14} />
            Escribir {title.toLowerCase()}
          </button>
        </div>
      ) : (
        <textarea className="editor" spellCheck value={content} onChange={(event) => setContent(event.target.value)} />
      )}
      {history && (
        <History kind="bases" name={name} profile={profile} dirty={dirty} onClose={() => setHistory(false)} onRestored={load} />
      )}
    </section>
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
          <label className="field">
            <span>Copiar configuración de</span>
            <select value={copyFrom} onChange={(event) => setCopyFrom(event.target.value)}>
              <option value="">Nada: empezar con los archivos mínimos</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}: templates, sistema de diseño y skills
                </option>
              ))}
            </select>
          </label>
          <p className="muted">Lo copiado queda independiente: editarlo no cambia el perfil original.</p>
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

/**
 * Perfiles: una tarjeta por perfil y la página de cada uno con su ficha, estrategia, canales, taxonomía,
 * templates y aprendizajes.
 */
export function Profiles({ taxonomy, sampling, onSample, onOpenItem, onTaxonomySaved, onChannelsChanged, returned }: Props) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [current, setCurrent] = useState<Profile | null>(null);
  const [tab, setTab] = useState<Tab>(returned ? 'canales' : 'ficha');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  /** Los servicios de la taxonomía del perfil abierto: los templates de muestra se hacen con ellos. */
  const [services, setServices] = useState<string[]>([]);

  const load = useCallback(() => {
    api<Profile[]>('/profiles')
      .then((list) => {
        setProfiles(list);
        // La tarjeta y la página muestran el estado al día del perfil abierto (activo, foto).
        setCurrent((open) => (open ? (list.find((profile) => profile.id === open.id) ?? open) : open));
      })
      .catch((failure: Error) => setError(failure.message));
  }, []);

  useEffect(load, [load]);

  const returnedProfile = returned?.profile;
  useEffect(() => {
    if (!returnedProfile) return;
    api<Profile>(`/profiles/${returnedProfile}`)
      .then(setCurrent)
      .catch((failure: Error) => setError(failure.message));
  }, [returnedProfile]);

  const loadServices = useCallback(() => {
    if (!current) return;
    api<Taxonomy>(`/profiles/${current.id}/taxonomy`)
      .then((profileTaxonomy) => setServices(current.type === 'empresa' ? profileTaxonomy.services : []))
      .catch(() => setServices([]));
  }, [current]);

  useEffect(loadServices, [loadServices]);

  if (current) {
    return (
      <section className="view">
        <header className="toolbar">
          <button type="button" className="round" onClick={() => setCurrent(null)} aria-label="Volver a Perfiles">
            <Icon name="left" size={14} />
          </button>
          <h1 className="title">{current.name}</h1>
          <span className="muted">{TYPE_LABEL[current.type]}</span>
          <div className="spacer" />
          <Segmented
            value={tab}
            options={[
              { value: 'ficha', label: 'Ficha' },
              { value: 'estrategia', label: 'Estrategia' },
              { value: 'canales', label: 'Canales' },
              { value: 'taxonomia', label: 'Taxonomía' },
              { value: 'templates', label: 'Templates' },
              { value: 'recursos', label: 'Recursos' },
              { value: 'skills', label: 'Skills de video' },
              { value: 'aprendizajes', label: 'Aprendizajes' },
            ]}
            onChange={setTab}
          />
        </header>
        {tab === 'ficha' && <ProfileDoc key={`${current.id}-ficha`} profile={current.id} name="ficha.md" title="Ficha" />}
        {tab === 'estrategia' && (
          <ProfileDoc key={`${current.id}-estrategia`} profile={current.id} name="estrategia.md" title="Estrategia" optional />
        )}
        {tab === 'canales' && (
          <Channels
            key={current.id}
            profile={current}
            notice={current.id === returnedProfile ? (returned?.notice ?? '') : ''}
            onChanged={() => {
              load();
              onChannelsChanged?.();
            }}
          />
        )}
        {tab === 'taxonomia' && (
          <ProfileTaxonomy
            key={current.id}
            profile={current}
            onSaved={() => {
              loadServices();
              onTaxonomySaved?.();
            }}
          />
        )}
        {tab === 'recursos' && <Resources key={current.id} path={`/profiles/${current.id}/resources`} owner={current.name} />}
        {tab === 'templates' && (
          <Templates
            key={current.id}
            profile={current.id}
            services={services}
            sampling={sampling}
            onSample={onSample}
          />
        )}
        {tab === 'skills' && <ProfileSkills key={current.id} profile={current.id} />}
        {tab === 'aprendizajes' && <Learnings key={current.id} taxonomy={taxonomy} onOpen={onOpenItem} profile={current.id} />}
      </section>
    );
  }

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Perfiles</h1>
        <div className="spacer" />
        {error && <span className="error-text">{error}</span>}
        <button type="button" onClick={() => setCreating(true)}>
          <Icon name="plus" size={14} />
          Nuevo perfil
        </button>
      </header>
      <div className="scroll">
        <div className="cards">
          {profiles.map((profile) => (
            <button
              key={profile.id}
              type="button"
              className="card"
              onClick={() => {
                setTab('ficha');
                setCurrent(profile);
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
          profiles={profiles}
          onClose={() => setCreating(false)}
          onCreated={(profile) => {
            setCreating(false);
            load();
            setTab('ficha');
            setCurrent(profile);
          }}
        />
      )}
    </section>
  );
}
