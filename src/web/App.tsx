import { appBase } from './api.ts';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type AppStatus, api, type FileLink, type ItemView, type Profile, SQUAI, type Taxonomy, Unauthorized } from './api.ts';
import { Cabecera } from './components/Cabecera.tsx';
import { savedProfile, saveProfile } from './preferences.ts';
import { Icon } from './ui.tsx';
import { Conversaciones, useConversations } from './components/Conversaciones.tsx';
import { parsePlace, type Place, placeHref, settled, type View } from './place.ts';
import { NAV, type Shell, VIEWS } from './views.tsx';
import { ItemModal } from './views/ItemModal.tsx';
import { GENERAL, type LibraryTab } from './views/Library.tsx';
import type { LogsScope } from './views/Logs.tsx';

export type Draft = { scheduled_at: string | null; profile?: string };

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await api('/login', 'POST', { password });
      onDone();
    } catch (failure) {
      setError((failure as Error).message);
    }
  }
  return (
    <form className="login glass" onSubmit={submit}>
      <span className="app-mark">
        <Icon name="sparkle" size={26} />
      </span>
      <h1>Contenido</h1>
      <input
        type="password"
        placeholder="Contraseña"
        value={password}
        autoFocus
        onChange={(event) => setPassword(event.target.value)}
      />
      <button className="primary" type="submit">
        Entrar
      </button>
      {error && <p className="error-text">{error}</p>}
    </form>
  );
}

export function App() {
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [locked, setLocked] = useState(false);
  const returned = new URLSearchParams(window.location.search);
  const [place, setPlace] = useState(() => parsePlace(window.location.search));
  // De vuelta de conectar una cuenta: se abre la pestaña Canales del perfil que la conectó.
  const [connection] = useState(
    returned.has('conexion')
      ? {
          profile: place.profile ?? SQUAI.id,
          notice: returned.get('conexion') === 'error' ? (returned.get('motivo') ?? '') : '',
        }
      : undefined,
  );
  const [items, setItems] = useState<ItemView[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [run, setRun] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogsScope | undefined>(undefined);
  const [file, setFile] = useState<string | undefined>(undefined);
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [profilesError, setProfilesError] = useState('');
  const [storedProfile, setStoredProfile] = useState(savedProfile);
  // En Principal y en el chat manda el perfil de la URL: un enlace o volver atrás también cambian el activo.
  const linked = place.view === 'principal' || place.view === 'chat' ? place.profile : undefined;
  const wanted = linked && profiles?.some(({ id }) => id === linked) ? linked : storedProfile;
  useEffect(() => {
    if (wanted === storedProfile) return;
    saveProfile(wanted);
    setStoredProfile(wanted);
  }, [wanted, storedProfile]);
  // El guardado puede ser de un perfil que ya no existe.
  const profile = profiles && !profiles.some(({ id }) => id === wanted) ? SQUAI.id : wanted;
  // De qué perfil se ven las bases, fichas, research, templates y skills de la biblioteca, y los servicios de ese perfil.
  // Fuera de la Biblioteca se recuerda el último ámbito elegido, para volver a él; si no hay, es el perfil activo.
  const [lastLibrary, setLastLibrary] = useState<string>();
  const chosenLibrary = place.view === 'biblioteca' ? place.profile : undefined;
  const library = chosenLibrary ?? lastLibrary ?? profile;
  useEffect(() => {
    if (chosenLibrary) setLastLibrary(chosenLibrary);
  }, [chosenLibrary]);
  const [libraryTab, setLibraryTab] = useState<LibraryTab>('consulta');
  const [libraryServices, setLibraryServices] = useState<string[]>([]);
  const refresh = useCallback(async () => {
    try {
      setItems(await api<ItemView[]>('/items'));
      setLocked(false);
    } catch (failure) {
      if (failure instanceof Unauthorized) setLocked(true);
    }
  }, []);

  const boot = useCallback(async () => {
    try {
      setStatus(await api<AppStatus>('/status'));
      setLocked(false);
      await refresh();
    } catch (failure) {
      if (failure instanceof Unauthorized) setLocked(true);
    }
  }, [refresh]);

  useEffect(() => {
    boot();
    // Lo que trae la vuelta de conectar una cuenta no se queda en la URL.
    if (window.location.search) window.history.replaceState(null, '', placeHref(parsePlace(window.location.search), appBase));
  }, [boot]);

  useEffect(() => {
    const back = () => {
      setLogs(undefined);
      setFile(undefined);
      setPlace(parsePlace(window.location.search));
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);

  useEffect(() => {
    if (locked || !status) return;
    const timer = setInterval(refresh, 8000);
    return () => clearInterval(timer);
  }, [locked, status, refresh]);

  const close = useCallback(() => {
    setSelected(null);
    setRun(null);
    setDraft(null);
  }, []);

  const signedIn = status !== null;
  // Se vuelven a pedir con las piezas y al cambiar de hilo.
  const threads = useConversations(signedIn ? profile : null, items, place.thread);
  const loadProfiles = useCallback(async () => {
    try {
      setProfiles(await api<Profile[]>('/profiles'));
      setProfilesError('');
    } catch (failure) {
      if (failure instanceof Unauthorized) setLocked(true);
      else setProfilesError('No se pudieron cargar los perfiles.');
    }
  }, []);
  useEffect(() => {
    if (signedIn) loadProfiles();
  }, [signedIn, loadProfiles]);

  useEffect(() => {
    if (!signedIn || library === GENERAL) return;
    api<Taxonomy>(`/profiles/${library}/taxonomy`)
      .then((taxonomy) => setLibraryServices(taxonomy.services))
      .catch(() => setLibraryServices([]));
  }, [library, signedIn]);

  if (locked) return <Login onDone={boot} />;
  if (!status) return null;

  const go = (to: Place) => {
    const next = settled(to);
    const href = placeHref(next, appBase);
    // Se recuerda de qué vista se viene, para que el chat ofrezca volver a ella.
    // Abrir algo al lado no cambia de dónde se vino.
    const beside = next.view === place.view && !!(next.piece || next.work);
    const from = beside ? window.history.state?.from : place.view;
    if (href !== window.location.pathname + window.location.search) window.history.pushState({ from, beside }, '', href);
    setLogs(undefined);
    setFile(undefined);
    setPlace(next);
  };
  /** Cambia lo que se consulta dentro de la vista: queda en la URL sin sumar un paso al historial. */
  const adjust = (change: Partial<Place>) => {
    const next = { ...place, ...change };
    window.history.replaceState(window.history.state, '', placeHref(next, appBase));
    setPlace(next);
  };
  /** Elegir en el menú la vista ya abierta no cierra lo que muestra. */
  const choose = (view: View) => {
    if (view === place.view) go(place);
    else go({ view, profile: view === 'biblioteca' ? library : view === 'principal' ? profile : undefined });
  };
  const chooseProfile = (id: string) => {
    saveProfile(id);
    setStoredProfile(id);
    setLastLibrary(undefined);
    if (place.view === 'biblioteca') go({ view: 'biblioteca', profile: id });
    if (place.view === 'principal' || place.view === 'chat') go({ view: 'principal', profile: id });
  };
  const open = (id: string) => {
    setDraft(null);
    setSelected(id);
  };
  const openRun = (id: string, runId: string) => {
    open(id);
    setRun(runId);
  };
  const showLogs = (scope: LogsScope) => {
    close();
    go({ view: 'servidor' });
    setLogs(scope);
  };

  const showFile = ({ kind, name, profile = SQUAI.id }: FileLink) => {
    close();
    go({ view: 'biblioteca', profile: kind === 'redes' ? GENERAL : profile });
    setFile(name);
    setLibraryTab(kind);
  };

  const shell: Shell = {
    status,
    profile,
    items,
    place,
    go,
    threads,
    refresh,
    boot,
    openItem: open,
    openRun,
    adjust,
    createItem: (scheduled_at, owner) => {
      setSelected(null);
      setDraft({ scheduled_at, profile: owner });
    },
    showLogs,
    connection,
    logs,
    library: {
      scope: library,
      tab: libraryTab,
      onTab: (next) => {
        setFile(undefined);
        setLibraryTab(next);
      },
      file,
      services: libraryServices,
    },
  };

  return (
    <div className="shell">
      <nav className="sidebar glass">
        <div className="brand">
          <span className="app-mark small">
            <Icon name="sparkle" size={15} />
          </span>
          Contenido
        </div>
        {NAV.map((section) => (
          <div key={section.group} className="nav-group">
            <div className="nav-title">{section.group}</div>
            {section.views.map((id) => {
              const { label, icon, tone, badge } = VIEWS[id];
              const count = badge?.(items) ?? 0;
              return (
                <button
                  key={id}
                  type="button"
                  className={`nav-item${place.view === id ? ' active' : ''}`}
                  onClick={() => choose(id)}
                >
                  <span className="nav-icon" style={{ '--tone': `var(--${tone})` } as React.CSSProperties}>
                    <Icon name={icon} size={14} />
                  </span>
                  <span className="nav-label">{label}</span>
                  {count > 0 && <span className="badge">{count}</span>}
                </button>
              );
            })}
          </div>
        ))}
        <div className="nav-group nav-threads">
          <div className="nav-title">Conversaciones</div>
          <Conversaciones
            threads={threads}
            current={place.view === 'chat' ? place.thread : undefined}
            onThread={(thread) => go({ view: 'chat', profile, thread })}
            onNew={() => go({ view: 'chat', profile })}
          />
        </div>
        <button type="button" className="sidebar-foot" onClick={() => choose('perfiles')}>
          <span className={`dot ${status.accounts ? 'ok' : 'off'}`} />
          {status.accounts ? `${status.accounts} ${status.accounts === 1 ? 'cuenta conectada' : 'cuentas conectadas'}` : 'Sin cuentas conectadas'}
        </button>
      </nav>
      <div className="sq-columna">
        <Cabecera
          profile={profile}
          profiles={profiles}
          profilesError={profilesError}
          onLoadProfiles={loadProfiles}
          onProfile={chooseProfile}
        />
        <main className="content glass">
          {status.paused && <p className="banner error flush">{status.paused}</p>}
          {VIEWS[place.view].render(shell)}
        </main>
      </div>
      {(selected !== null || draft !== null) && (
        <ItemModal
          key={selected ?? 'nuevo'}
          itemId={selected}
          runId={run}
          draft={draft}
          profile={draft?.profile ?? profile}
          timezone={status.timezone}
          onClose={close}
          onChanged={refresh}
          onShowLogs={showLogs}
          onOpenThread={(owner, thread, message) => {
            close();
            go({ view: 'chat', profile: owner, thread, message });
          }}
          onShowFile={showFile}
          onCreated={(id) => {
            setDraft(null);
            setSelected(id);
            refresh();
          }}
        />
      )}
    </div>
  );
}
