import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { type AppStatus, api, type FileLink, type ItemView, type Notice, SQUAI, type Taxonomy, Unauthorized } from './api.ts';
import { Icon, Modal, Toasts } from './ui.tsx';
import { Analytics } from './views/Analytics.tsx';
import { Automation } from './views/Automation.tsx';
import { Calendar } from './views/Calendar.tsx';
import { Files } from './views/Files.tsx';
import { Learnings } from './views/Learnings.tsx';
import { ProfilePicker } from './views/ProfilePicker.tsx';
import { Profiles } from './views/Profiles.tsx';
import { ItemModal } from './views/ItemModal.tsx';
import { Queue } from './views/Queue.tsx';
import { Review } from './views/Review.tsx';
import type { LogsScope } from './views/Logs.tsx';
import { Server } from './views/Server.tsx';
import { Settings } from './views/Settings.tsx';
import { SkillCatalog } from './views/SkillCatalog.tsx';
import { Sounds } from './views/Sounds.tsx';
import { Templates } from './views/Templates.tsx';

type View =
  | 'calendario'
  | 'revision'
  | 'aprendizajes'
  | 'analitica'
  | 'perfiles'
  | 'bases'
  | 'servicios'
  | 'research'
  | 'templates'
  | 'skills'
  | 'catalogo'
  | 'agents'
  | 'manifiesto'
  | 'redes'
  | 'sonidos'
  | 'cola'
  | 'automatizacion'
  | 'ajustes'
  | 'servidor';
export type Draft = { scheduled_at: string | null };

type Entry = { id: View; label: string; icon: string; tone: string };

const NAV: { group: string; entries: Entry[] }[] = [
  {
    group: 'Contenido',
    entries: [
      { id: 'calendario', label: 'Calendario', icon: 'calendar', tone: 'red' },
      { id: 'revision', label: 'Revisión', icon: 'check', tone: 'blue' },
      { id: 'aprendizajes', label: 'Aprendizajes', icon: 'sparkle', tone: 'yellow' },
      { id: 'analitica', label: 'Analítica', icon: 'chart', tone: 'pink' },
    ],
  },
  {
    group: 'Biblioteca',
    entries: [
      { id: 'perfiles', label: 'Perfiles', icon: 'users', tone: 'teal' },
      { id: 'bases', label: 'Documentos', icon: 'doc', tone: 'orange' },
      { id: 'servicios', label: 'Fichas de servicio', icon: 'doc', tone: 'green' },
      { id: 'research', label: 'Research semanal', icon: 'doc', tone: 'blue' },
      { id: 'templates', label: 'Templates', icon: 'layout', tone: 'purple' },
      { id: 'skills', label: 'Skills', icon: 'sparkle', tone: 'yellow' },
      { id: 'catalogo', label: 'Catálogo de skills', icon: 'layout', tone: 'green' },
      { id: 'agents', label: 'Agentes', icon: 'agent', tone: 'teal' },
      { id: 'manifiesto', label: 'Manifiesto de contexto', icon: 'doc', tone: 'indigo' },
      { id: 'redes', label: 'Reglas de las redes', icon: 'doc', tone: 'pink' },
      { id: 'sonidos', label: 'Sonidos', icon: 'play', tone: 'orange' },
    ],
  },
  {
    group: 'Sistema',
    entries: [
      { id: 'cola', label: 'Cola', icon: 'activity', tone: 'green' },
      { id: 'automatizacion', label: 'Automatización', icon: 'bolt', tone: 'indigo' },
      { id: 'ajustes', label: 'Ajustes', icon: 'link', tone: 'blue' },
      { id: 'servidor', label: 'Servidor', icon: 'server', tone: 'gray' },
    ],
  },
];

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
  const [view, setView] = useState<View>(returned.has('conexion') ? 'perfiles' : 'calendario');
  // De vuelta de conectar una cuenta: se abre la pestaña Canales del perfil que la conectó.
  const [connection] = useState(
    returned.has('conexion')
      ? {
          profile: returned.get('profile') ?? SQUAI.id,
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
  // De qué perfil se ven las bases, fichas, research, templates y skills de la biblioteca, y los servicios de ese perfil.
  const [library, setLibrary] = useState(SQUAI.id);
  const [libraryServices, setLibraryServices] = useState<string[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [watching, setWatching] = useState<string | null>(null);

  const dismiss = useCallback((id: number) => {
    setNotices((current) => current.filter((notice) => notice.id !== id));
  }, []);

  const renderSample = useCallback(
    async (name: string, content: string, service: string, profile?: string) => {
      const id = Date.now();
      const put = (notice: Omit<Notice, 'id'>) =>
        setNotices((current) => [...current.filter((entry) => entry.id !== id), { id, ...notice }]);
      put({ text: `Renderizando la muestra de ${name}. Puede tardar un minuto.`, busy: true });
      try {
        const { url } = await api<{ url: string }>('/templates/sample', 'POST', { content, service, profile });
        put({ text: `La muestra de ${name} está lista.`, video: url });
      } catch (failure) {
        put({ text: (failure as Error).message, error: true });
      }
    },
    [],
  );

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
    if (window.location.search) window.history.replaceState(null, '', '/');
  }, [boot]);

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
  useEffect(() => {
    if (!signedIn) return;
    api<Taxonomy>(`/profiles/${library}/taxonomy`)
      .then((taxonomy) => setLibraryServices(taxonomy.services))
      .catch(() => setLibraryServices([]));
  }, [library, signedIn]);

  if (locked) return <Login onDone={boot} />;
  if (!status) return null;

  const pending = items.filter((item) => item.status === 'revision').length;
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
    setLogs(scope);
    setView('servidor');
  };

  const showFile = ({ kind, name, profile = SQUAI.id }: FileLink) => {
    close();
    setLibrary(profile);
    setFile(name);
    setView(kind);
  };

  const picker = <ProfilePicker value={library} onChange={setLibrary} />;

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
            {section.entries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`nav-item${view === entry.id ? ' active' : ''}`}
                onClick={() => {
                  setLogs(undefined);
                  setFile(undefined);
                  setView(entry.id);
                }}
              >
                <span className="nav-icon" style={{ '--tone': `var(--${entry.tone})` } as React.CSSProperties}>
                  <Icon name={entry.icon} size={14} />
                </span>
                <span className="nav-label">{entry.label}</span>
                {entry.id === 'revision' && pending > 0 && <span className="badge">{pending}</span>}
              </button>
            ))}
          </div>
        ))}
        <button type="button" className="sidebar-foot" onClick={() => setView('perfiles')}>
          <span className={`dot ${status.instagram ? 'ok' : 'off'}`} />
          {status.instagram ? 'Instagram conectado' : 'Instagram sin conectar'}
        </button>
      </nav>
      <main className="content glass">
        {status.paused && <p className="banner error flush">{status.paused}</p>}
        {view === 'calendario' && (
          <Calendar
            items={items}
            timezone={status.timezone}
            onOpen={open}
            onCreate={(scheduled_at) => {
              setSelected(null);
              setDraft({ scheduled_at });
            }}
            onChanged={refresh}
          />
        )}
        {view === 'revision' && <Review items={items} timezone={status.timezone} onOpen={open} />}
        {view === 'aprendizajes' && <Learnings taxonomy={status.taxonomy} onOpen={open} />}
        {view === 'analitica' && <Analytics connected={status.instagram} />}
        {view === 'perfiles' && (
          <Profiles
            taxonomy={status.taxonomy}
            sampling={notices.some((notice) => notice.busy)}
            onSample={renderSample}
            onOpenItem={open}
            onTaxonomySaved={boot}
            onChannelsChanged={boot}
            returned={connection}
          />
        )}
        {view === 'bases' && (
          <Files kind="bases" title="Documentos" extension=".md" initial={file} profile={library} picker={picker} />
        )}
        {view === 'servicios' && (
          <Files kind="servicios" title="Fichas de servicio" extension=".md" initial={file} profile={library} picker={picker} />
        )}
        {view === 'research' && (
          <Files kind="research" title="Research semanal" extension=".md" initial={file} profile={library} picker={picker} />
        )}
        {view === 'templates' && (
          <Templates
            key={library}
            profile={library}
            profilePicker={picker}
            services={libraryServices}
            sampling={notices.some((notice) => notice.busy)}
            onSample={renderSample}
          />
        )}
        {view === 'skills' && <Files kind="skills" title="Skills" extension="" profile={library} picker={picker} />}
        {view === 'catalogo' && <SkillCatalog />}
        {view === 'agents' && <Files kind="agents" title="Agentes" extension=".md" />}
        {view === 'manifiesto' && <Files kind="manifiesto" title="Manifiesto de contexto" extension=".md" />}
        {view === 'redes' && <Files kind="redes" title="Reglas de las redes" extension=".md" initial={file} />}
        {view === 'sonidos' && <Sounds />}
        {view === 'cola' && <Queue onOpenRun={openRun} onChanged={refresh} onShowLogs={showLogs} />}
        {view === 'automatizacion' && <Automation status={status} onSaved={boot} />}
        {view === 'ajustes' && <Settings />}
        {view === 'servidor' && <Server logs={logs} />}
      </main>
      <Toasts notices={notices} onDismiss={dismiss} onOpen={(notice) => setWatching(notice.video ?? null)} />
      {watching && (
        <Modal onClose={() => setWatching(null)}>
          <header className="sheet-head">
            <b>Video de muestra</b>
            <div className="spacer" />
            <button type="button" className="round" aria-label="Cerrar" onClick={() => setWatching(null)}>
              <Icon name="close" size={14} />
            </button>
          </header>
          <div className="sheet-video">
            <video src={watching} controls autoPlay playsInline />
          </div>
        </Modal>
      )}
      {(selected !== null || draft !== null) && (
        <ItemModal
          key={selected ?? 'nuevo'}
          itemId={selected}
          runId={run}
          draft={draft}
          taxonomy={status.taxonomy}
          timezone={status.timezone}
          onClose={close}
          onChanged={refresh}
          onShowLogs={showLogs}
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
