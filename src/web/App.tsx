import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type AppStatus, api, appBase, type FileLink, type ItemView, type Profile, SQUAI, type Taxonomy, Unauthorized } from './api.ts';
import { Ajustes } from './components/Ajustes.tsx';
import { Cabecera, type CabeceraProps } from './components/Cabecera.tsx';
import { Disposicion, Fondo } from './components/Disposicion.tsx';
import { Cajon, Menu, type MenuProps, Pestanas } from './components/Menu.tsx';
import { Tareas, waitingIn } from './components/Tareas.tsx';
import { useDisposicion, useTamano } from './disposicion.ts';
import { parsePlace, type Place, placeHref, settled, type View } from './place.ts';
import { savedProfile, saveProfile } from './preferences.ts';
import { useBoard } from './trabajo.ts';
import { Icon } from './ui.tsx';
import { type Aim, type Shell, VIEWS } from './views.tsx';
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
    <>
    <Fondo />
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
    </>
  );
}

/** Lo que cada paso del historial recuerda: de qué vista se vino, cuántos pasos después y qué abrió. */
type Step = { from?: View; depth?: number; opened?: 'piece' | 'work' };
/** Lo que se ve en el panel cuando no se mira una tarea. */
const LIST = 'lista';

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
  /** Cuántas tareas esperan a la persona en cada perfil. */
  const [waiting, setWaiting] = useState<Record<string, number>>({});
  const [aim, setAim] = useState<Aim | null>(null);
  const [pulse, setPulse] = useState('');
  const [changes, setChanges] = useState(0);
  const [drawer, setDrawer] = useState(false);
  const [settings, setSettings] = useState(false);
  const size = useTamano();
  const layout = useDisposicion(size);
  // En Estudio y en el chat manda el perfil de la URL: un enlace o volver atrás también cambian el activo.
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
      const [pieces, counts] = await Promise.all([api<ItemView[]>('/items'), api<Record<string, number>>('/waiting')]);
      setItems(pieces);
      setWaiting(counts);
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
      // A dónde apuntaba lo último que se abrió ya no vale para lo que trae el historial.
      setAim(null);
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
  const { value: board, error: boardError, reload: reloadBoard } = useBoard(signedIn ? profile : null, pulse);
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

  const step = (): Step => window.history.state ?? {};
  const go = (to: Place) => {
    const next = settled(to);
    const href = placeHref(next, appBase);
    // Se recuerda de qué vista se viene, para que el chat ofrezca volver a ella. Abrir algo en la misma no lo cambia.
    const opened = next.view !== place.view ? undefined : next.piece && next.piece !== place.piece ? 'piece' : next.work && next.work !== place.work ? 'work' : undefined;
    const from: Step = opened ? { from: step().from, depth: (step().depth ?? 0) + 1, opened } : { from: place.view };
    if (href !== window.location.pathname + window.location.search) window.history.pushState(from, '', href);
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
  /** Cierra lo último que se abrió con un paso atrás: así el botón de volver del teléfono también lo cierra. */
  const shut = (what: 'piece' | 'work') => {
    if (step().opened === what) return window.history.back();
    adjust({ [what]: undefined });
    window.history.replaceState({ ...step(), opened: undefined }, '');
  };
  /** Elegir en el menú la vista ya abierta cierra lo que tenga encima, no lo que muestra. */
  const choose = (view: View) => {
    if (view === place.view) go({ ...place, piece: undefined, work: undefined });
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

  const chatting = place.view === 'principal' || place.view === 'chat';
  // En Estudio y en los chats está siempre a la vista, si cabe al lado y la persona no lo cerró. En lo demás, cuando se pide.
  const listed = place.work !== undefined || (size === 'amplia' && chatting && !layout.closed);
  const waitingHere = board ? waitingIn(board) : (waiting[profile] ?? 0);
  const waitingBy = { ...waiting, [profile]: waitingHere };
  /** Recordar que se abrió o se cerró solo tiene sentido donde está siempre. */
  const remember = (closed: boolean) => size === 'amplia' && chatting && layout.close(closed);
  const showTasks = (work = LIST) => {
    remember(false);
    // De una tarea a otra se sigue en el mismo paso.
    if (place.work && work !== place.work) adjust({ work });
    else if (work !== LIST || size !== 'amplia' || !chatting) go({ ...place, work });
  };
  const closeTasks = () => {
    remember(true);
    if (place.work !== undefined) shut('work');
  };
  /** Una pieza se abre donde está el chat. Desde otra vista se va a Estudio, y es lo que se ve al cerrarla. */
  const openPiece = (next: Aim) => {
    setAim(next);
    const here: Place = chatting ? place : { view: 'principal', profile };
    // Donde Tareas va encima, taparía la pieza.
    const to: Place = { ...here, piece: next.item, work: size === 'amplia' ? here.work : undefined };
    if (place.piece && chatting) adjust(to);
    else go(to);
  };
  const header = (own: Pick<CabeceraProps, 'title' | 'before'>) => (
    <Cabecera
      {...own}
      profile={profile}
      profiles={profiles}
      profilesError={profilesError}
      onLoadProfiles={loadProfiles}
      onProfile={chooseProfile}
      onMenu={size === 'telefono' ? () => setDrawer(true) : undefined}
      tasks={size === 'telefono' || listed ? undefined : { waiting: waitingHere, onOpen: () => showTasks() }}
    />
  );
  const menu: MenuProps = {
    place,
    profile,
    profiles,
    waiting: waitingBy,
    pulse: `${pulse}/${items.length}/${items[0]?.updated_at ?? ''}`,
    onView: choose,
    onThread: (owner, thread) => go({ view: 'chat', profile: owner, thread }),
    onSettings: () => setSettings(true),
  };
  /** Si se vino del Calendario a un hilo, la flecha devuelve allí. */
  const { from, depth = 0 } = step();
  const back = from === 'calendario' && (place.thread !== undefined || place.message !== undefined) ? () => window.history.go(-1 - depth) : undefined;

  const shell: Shell = {
    status,
    profile,
    items,
    place,
    go,
    header,
    back,
    changes,
    onPulse: setPulse,
    aim,
    openPiece,
    closePiece: () => shut('piece'),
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
    <>
      <Disposicion
        size={size}
        layout={layout}
        menu={<Menu {...menu} rail={layout.rail} onRail={() => (size === 'mediana' ? setDrawer(true) : layout.fold(!layout.rail))} />}
        tasks={
          listed && (
            <Tareas
              profile={profile}
              timezone={status.timezone}
              board={board}
              failure={boardError}
              items={items}
              selected={!place.work || place.work === LIST ? null : place.work}
              piece={place.piece}
              pulse={`${pulse}/${changes}`}
              onSelect={(work) => showTasks(work ?? LIST)}
              onPiece={(item, copy) => openPiece({ item, copy })}
              onThread={(thread) => go({ view: 'chat', profile, thread })}
              onEdit={open}
              onChanged={() => {
                reloadBoard();
                refresh();
                setChanges((count) => count + 1);
              }}
              onClose={closeTasks}
            />
          )
        }
        tabs={<Pestanas place={place} waiting={waitingHere} tasks={place.work !== undefined} onView={choose} onTasks={() => showTasks()} />}
      >
        {status.paused && <p className="banner error flush">{status.paused}</p>}
        {!chatting && header({})}
        {VIEWS[place.view].render(shell)}
      </Disposicion>
      {drawer && <Cajon {...menu} onClose={() => setDrawer(false)} />}
      {settings && (
        <Ajustes size={size} status={status} profiles={profiles} review={items.filter((item) => item.status === 'revision').length} onView={choose} onClose={() => setSettings(false)} />
      )}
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
    </>
  );
}
