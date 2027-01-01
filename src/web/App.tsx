import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { type AppStatus, api, appBase, type FileLink, type ItemView, principalOf, type Profile, SQUAI, Unauthorized } from './api.ts';
import { Ajustes } from './components/Ajustes.tsx';
import { Analitica } from './components/Analitica.tsx';
import { Ayuda } from './components/Ayuda.tsx';
import { Cabecera, type CabeceraProps } from './components/Cabecera.tsx';
import { Carga } from './components/Carga.tsx';
import { Disposicion } from './components/Disposicion.tsx';
import { Esqueleto } from './components/Esqueleto.tsx';
import { Fondo } from './components/Fondo.tsx';
import { Cajon, Menu, type MenuProps, Pestanas } from './components/Menu.tsx';
import { type Cita, Tareas, waitingIn } from './components/Tareas.tsx';
import { useDisposicion, useTamano } from './disposicion.ts';
import { asksAnalytics, GENERAL, LIST, NEW_PIECE, parsePlace, type Place, placeHref, sameUnder, settled, type View } from './place.ts';
import { savedProfile, saveProfile } from './preferences.ts';
import { useBoard } from './trabajo.ts';
import { Icon } from './ui.tsx';
import { type Aim, type Shell, VIEWS } from './views.tsx';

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
type Step = { from?: View; depth?: number; opened?: 'piece' | 'work' | 'helper' | 'settings'; /** El trabajo se abrió donde Producción no estaba a la vista. */ direct?: boolean };

export function App() {
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [locked, setLocked] = useState(false);
  const returned = new URLSearchParams(window.location.search);
  const [place, setPlace] = useState(() => parsePlace(window.location.search));
  const current = useRef(place);
  current.current = place;
  // De vuelta de conectar una cuenta: Ajustes se abre en el perfil que la conectó y dice por qué no se pudo.
  const [connection, setConnection] = useState(
    returned.has('conexion')
      ? {
          profile: place.settingsProfile ?? SQUAI.id,
          notice: returned.get('conexion') === 'error' ? (returned.get('motivo') ?? '') : '',
        }
      : undefined,
  );
  /** null hasta que llegan: un vacío no se dice antes. */
  const [loaded, setItems] = useState<ItemView[] | null>(null);
  const items = loaded ?? [];
  const [itemsError, setItemsError] = useState('');
  /** Por qué la app no pudo arrancar. */
  const [bootError, setBootError] = useState('');
  const [file, setFile] = useState<FileLink | undefined>(undefined);
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [profilesError, setProfilesError] = useState('');
  const [storedProfile, setStoredProfile] = useState(savedProfile);
  /** Cuántas cosas esperan a la persona en cada perfil. */
  const [waiting, setWaiting] = useState<Record<string, number>>({});
  const [aim, setAim] = useState<Aim | null>(null);
  const [cited, setCited] = useState<Cita | null>(null);
  const [pulse, setPulse] = useState('');
  const [changes, setChanges] = useState(0);
  const [drawer, setDrawer] = useState(false);
  /** La ventana de Analítica y el perfil que filtra; `behind` mientras se mira una pieza que se abrió desde ella. */
  const [analytics, setAnalytics] = useState<{ profile: string | null; behind?: boolean } | null>(asksAnalytics(window.location.search) ? { profile: null } : null);
  const size = useTamano();
  const layout = useDisposicion(size, place.piece !== undefined);
  // En Estudio, en el chat, en el Calendario y en la Biblioteca manda el perfil de la URL: un enlace o volver atrás también cambian el activo.
  const linked = ['principal', 'chat', 'calendario', 'biblioteca'].includes(place.view) ? place.profile : undefined;
  const wanted = linked && profiles?.some(({ id }) => id === linked) ? linked : storedProfile;
  useEffect(() => {
    if (wanted === storedProfile) return;
    saveProfile(wanted);
    setStoredProfile(wanted);
  }, [wanted, storedProfile]);
  // El guardado puede ser de un perfil que ya no existe.
  const profile = profiles && !profiles.some(({ id }) => id === wanted) ? SQUAI.id : wanted;
  // La Biblioteca se abre en el perfil activo, o en la General si es la última que se vio.
  const [lastGeneral, setLastGeneral] = useState(false);
  const chosenLibrary = place.view === 'biblioteca' ? place.profile : undefined;
  const library = chosenLibrary ?? (lastGeneral ? GENERAL : profile);
  useEffect(() => {
    if (chosenLibrary) setLastGeneral(chosenLibrary === GENERAL);
  }, [chosenLibrary]);
  const refresh = useCallback(async () => {
    try {
      const [pieces, counts] = await Promise.all([api<ItemView[]>('/items'), api<Record<string, number>>('/waiting')]);
      setItems(pieces);
      setItemsError('');
      setWaiting(counts);
      setLocked(false);
    } catch (failure) {
      if (failure instanceof Unauthorized) setLocked(true);
      else setItemsError((failure as Error).message);
    }
  }, []);

  const boot = useCallback(async () => {
    setBootError('');
    try {
      setStatus(await api<AppStatus>('/status'));
      setLocked(false);
      await refresh();
    } catch (failure) {
      if (failure instanceof Unauthorized) setLocked(true);
      else setBootError((failure as Error).message);
    }
  }, [refresh]);

  useEffect(() => {
    boot();
    // Lo que trae la vuelta de conectar una cuenta no se queda en la URL. De dónde se vino se conserva: recargar no lo cambia.
    if (window.location.search) window.history.replaceState(window.history.state, '', placeHref(parsePlace(window.location.search), appBase));
  }, [boot]);

  useEffect(() => {
    const back = () => {
      const next = parsePlace(window.location.search);
      // Abrir o cerrar Ajustes no toca lo que hay debajo. Si cambió, a dónde apuntaba lo último que se abrió ya no vale.
      if (!sameUnder(current.current, next)) {
        setFile(undefined);
        setAim(null);
      }
      // Si lo que trae el historial es una pieza, Analítica sigue detrás.
      setAnalytics((now) => now && { profile: now.profile, behind: next.piece !== undefined });
      setPlace(next);
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);

  useEffect(() => {
    if (locked || !status) return;
    const timer = setInterval(refresh, 8000);
    return () => clearInterval(timer);
  }, [locked, status, refresh]);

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

  if (locked) return <Login onDone={boot} />;
  // El marco de la app, ya en su sitio, con esqueleto mientras responde el servidor.
  if (!status)
    return (
      <Disposicion
        size={size}
        layout={layout}
        menu={
          <div className={`sq-menu${layout.rail ? ' sq-menu-rail' : ''}`}>
            <Esqueleto label="Cargando el menú" shape="lista" rows={5} />
          </div>
        }
        tasks={false}
        tabs={null}
      >
        <div className="scroll">
          <Carga label="Cargando la app" error={bootError} onRetry={boot} rows={4} />
        </div>
      </Disposicion>
    );

  const step = (): Step => window.history.state ?? {};
  const go = (to: Place) => {
    const next = settled(to);
    const href = placeHref(next, appBase);
    // Se recuerda de qué vista se viene, para que el chat ofrezca volver a ella. Abrir algo en la misma no lo cambia, y una
    // pieza abierta desde otra vista tampoco: al cerrarla se vuelve a esa vista, y lo que se abra desde ella viene de allí.
    const now = step();
    const opened = next.settings && !place.settings ? 'settings' : next.piece && next.piece !== place.piece ? 'piece' : next.view === place.view && next.work && next.work !== place.work ? 'work' : next.helper && next.helper !== place.helper ? 'helper' : undefined;
    const kept = (next.view === place.view && opened) || (now.opened === 'piece' && now.from !== place.view);
    const direct = next.work !== undefined && (next.work === place.work ? now.direct : next.work !== LIST && !listed);
    const from: Step = kept ? { from: now.from, depth: (now.depth ?? 0) + 1, opened, direct } : { from: place.view, opened, direct };
    if (href !== window.location.pathname + window.location.search) window.history.pushState(from, '', href);
    if (!sameUnder(place, next)) setFile(undefined);
    // Solo sigue detrás de la pieza que se abrió desde ella.
    setAnalytics((now) => (now?.behind && next.piece ? now : null));
    setPlace(next);
  };
  /** Cambia lo que se consulta dentro de la vista: queda en la URL sin sumar un paso al historial. */
  const adjust = (change: Partial<Place>) => {
    const next = { ...place, ...change };
    window.history.replaceState(window.history.state, '', placeHref(next, appBase));
    setPlace(next);
  };
  /** Cierra lo último que se abrió con un paso atrás: así el botón de volver del teléfono también lo cierra. */
  const shut = (what: 'piece' | 'work' | 'helper' | 'settings') => {
    if (step().opened === what) return window.history.back();
    adjust({ [what]: undefined, ...(what === 'settings' && { settingsProfile: undefined }) });
    window.history.replaceState({ ...step(), opened: undefined }, '');
  };
  /** Elegir en el menú la vista ya abierta cierra lo que tenga encima, no lo que muestra. */
  const choose = (view: View) => {
    if (view === place.view) go({ ...place, piece: undefined, work: undefined });
    else go({ view, profile: view === 'biblioteca' ? library : view === 'principal' ? profile : undefined });
  };
  const chooseProfile = (id: string) => {
    if (place.view === 'biblioteca') go({ view: 'biblioteca', profile: id, section: place.section });
    // Lo General no es un perfil: el activo sigue siendo el que era.
    if (id === GENERAL) return;
    saveProfile(id);
    setStoredProfile(id);
    setLastGeneral(false);
    if (place.view === 'principal' || place.view === 'chat') go({ view: 'principal', profile: id });
  };
  const showFile = (link: FileLink) => {
    go({ view: 'biblioteca', profile: link.kind === 'redes' ? GENERAL : (link.profile ?? SQUAI.id) });
    setFile(link);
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
    if (work === LIST) window.history.replaceState({ ...step(), direct: false }, '');
    // De un trabajo a otro se sigue en el mismo paso.
    if (place.work && work !== place.work) adjust({ work, helper: undefined });
    else if (work !== LIST || size !== 'amplia' || !chatting) go({ ...place, work, helper: undefined });
  };
  const closeTasks = () => {
    remember(true);
    if (place.work !== undefined) shut('work');
  };
  /** Una pieza se abre donde está el chat, con el perfil que la tiene. Desde otra vista se va a Estudio, y al cerrarla se vuelve. */
  const openPiece = (next: Aim) => {
    setAim(next);
    setAnalytics(null);
    const owner = next.profile ?? items.find(({ id }) => id === next.item)?.profile_id ?? profile;
    const same = chatting && owner === profile;
    const here: Place = same ? place : { view: 'principal', profile: owner };
    // Donde Producción va encima, taparía la pieza.
    const to: Place = { ...here, piece: next.item, work: size === 'amplia' ? here.work : undefined };
    if (place.piece && same) adjust(to);
    else go(to);
  };
  const pieceCreated = ({ id, profile_id }: ItemView) => {
    refresh();
    setAim(null);
    adjust(profile_id === profile ? { piece: id } : { view: 'principal', profile: profile_id, thread: undefined, message: undefined, work: undefined, piece: id });
  };
  const changed = () => {
    reloadBoard();
    refresh();
    setChanges((count) => count + 1);
  };
  const onMenu = size === 'telefono' ? () => setDrawer(true) : undefined;
  const tasks = size === 'telefono' || listed ? undefined : { waiting: waitingHere, onOpen: () => showTasks() };
  const header = (own: Pick<CabeceraProps, 'title' | 'before' | 'search' | 'scope'>) => (
    <Cabecera
      {...own}
      profile={profile}
      profiles={profiles}
      profilesError={profilesError}
      onLoadProfiles={loadProfiles}
      onProfile={chooseProfile}
      onMenu={onMenu}
      tasks={tasks}
    />
  );
  const menu: MenuProps = {
    place,
    profile,
    profiles,
    profilesError,
    waiting: waitingBy,
    pulse: `${pulse}/${items.length}/${items[0]?.updated_at ?? ''}`,
    onView: choose,
    onThread: (owner, thread) => go({ view: 'chat', profile: owner, thread }),
    onSettings: () => go({ ...place, settings: 'inicio' }),
    onAnalytics: () => setAnalytics({ profile: null }),
  };
  /** Si se vino del Calendario a un hilo, la flecha devuelve allí. */
  const { from, depth = 0 } = step();
  const back = from === 'calendario' && (place.thread !== undefined || place.message !== undefined) ? () => window.history.go(-1 - depth) : undefined;

  const shell: Shell = {
    status,
    profile,
    items,
    itemsLoaded: loaded !== null,
    itemsError,
    place,
    go,
    profiles,
    profilesError,
    loadProfiles,
    onMenu,
    tasks,
    header,
    back,
    changes,
    onPulse: setPulse,
    aim,
    openPiece,
    closePiece: () => {
      // Lo que se abrió desde Analítica vuelve a ella.
      setAnalytics((now) => now && { profile: now.profile });
      shut('piece');
    },
    pieceCreated,
    pieceChanged: changed,
    askChange: (item, about) => {
      if (about) setCited(about);
      showTasks(`pieza-${item}`);
    },
    showFile,
    refresh,
    adjust,
    library: { scope: library, file },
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
              direct={step().direct}
              helper={place.helper}
              onHelper={(helper) => (helper ? go({ ...place, helper }) : shut('helper'))}
              pulse={`${pulse}/${changes}`}
              onSelect={(work) => showTasks(work ?? LIST)}
              onPiece={(item, copy, slide, moment) => openPiece({ item, copy, slide, moment })}
              onThread={(thread, message) => go({ view: 'chat', profile, thread, message, work: size === 'amplia' ? place.work : undefined })}
              onNew={() => openPiece({ item: NEW_PIECE })}
              cited={cited}
              onCited={() => setCited(null)}
              thread={(place.view === 'chat' && place.thread) || principalOf(profile)}
              onChanged={changed}
              onClose={closeTasks}
            />
          )
        }
        tabs={<Pestanas place={place} waiting={waitingHere} tasks={place.work !== undefined} onView={choose} onTasks={() => showTasks()} />}
      >
        {status.paused && <p className="banner error flush">{status.paused}</p>}
        {VIEWS[place.view].render(shell)}
      </Disposicion>
      {drawer && <Cajon {...menu} onClose={() => setDrawer(false)} />}
      {place.settings && (
        <Ajustes
          size={size}
          status={status}
          profile={profile}
          section={place.settings}
          open={place.settingsProfile}
          onPlace={(settings, settingsProfile) => adjust({ settings, settingsProfile })}
          returned={connection}
          onChanged={() => {
            boot();
            loadProfiles();
          }}
          onClose={() => {
            setConnection(undefined);
            shut('settings');
          }}
        />
      )}
      {analytics && !analytics.behind && (
        <Analitica
          profiles={profiles}
          profile={analytics.profile}
          timezone={status.timezone}
          onProfile={(id) => setAnalytics({ profile: id })}
          onPiece={(item, owner) => {
            openPiece({ item, profile: owner });
            setAnalytics({ profile: analytics.profile, behind: true });
          }}
          onAccounts={(id) => go({ ...place, settings: 'perfiles', settingsProfile: id })}
          onClose={() => setAnalytics(null)}
        />
      )}
      <Ayuda />
    </>
  );
}
