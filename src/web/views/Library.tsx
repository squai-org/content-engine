import { useEffect, useState } from 'react';
import { api, type Profile, type ResourceKind } from '../api.ts';
import { Icon } from '../ui.tsx';
import { Consulta, type ConsultaView } from '../components/Consulta.tsx';
import { Selector } from '../components/Selector.tsx';
import { Components } from './Components.tsx';
import { Files } from './Files.tsx';
import { Recursos } from '../components/Recursos.tsx';
import { Sounds } from './Sounds.tsx';
import { Templates } from './Templates.tsx';

/** La Biblioteca General: lo que comparten todos los perfiles. */
export const GENERAL = 'general';

/**
 * `consulta` es la Biblioteca de todos los días, en solo lectura. El resto son las pestañas del acceso anterior de
 * mantenimiento, mientras el chat no lo reemplace.
 *
 * Las pestañas de la Biblioteca. `perfil`: solo existe en cada perfil (no en General). `general`: solo en General; desde
 * un perfil se indica que es compartido y se ofrece abrirlo en General. Sin ámbito: las dos, cada archivo con el suyo.
 */
export type LibraryTab =
  | 'consulta'
  | 'bases' | 'servicios' | 'research' | 'templates' | 'skills' | 'agents' | 'manifiesto' | 'redes'
  | 'sonidos' | 'iconos' | 'ilustraciones' | 'formas' | 'fuentes' | 'imagenes' | 'componentes';
type TabSpec = { id: LibraryTab; label: string; only?: 'perfil' | 'general'; kinds?: readonly ResourceKind[] };

const TABS: TabSpec[] = [
  { id: 'bases', label: 'Documentos', only: 'perfil' },
  { id: 'servicios', label: 'Fichas', only: 'perfil' },
  { id: 'research', label: 'Research', only: 'perfil' },
  { id: 'templates', label: 'Templates', only: 'perfil' },
  { id: 'skills', label: 'Skills' },
  { id: 'agents', label: 'Agentes', only: 'general' },
  { id: 'manifiesto', label: 'Manifiesto', only: 'general' },
  { id: 'redes', label: 'Reglas de las redes', only: 'general' },
  { id: 'sonidos', label: 'Sonidos', only: 'general' },
  { id: 'iconos', label: 'Íconos', kinds: ['icono'] },
  { id: 'ilustraciones', label: 'Ilustraciones', kinds: ['ilustracion'] },
  { id: 'formas', label: 'Formas', kinds: ['svg'] },
  { id: 'fuentes', label: 'Fuentes', kinds: ['fuente'] },
  { id: 'imagenes', label: 'Logos e imágenes', kinds: ['logo', 'imagen'] },
  { id: 'componentes', label: 'Componentes' },
];

type Props = {
  /** `general` o el id de un perfil. */
  scope: string;
  onScope: (scope: string) => void;
  /** Abre el chat del perfil consultado con esta petición escrita. */
  onAsk: (text: string) => void;
  tab: LibraryTab;
  onTab: (tab: LibraryTab) => void;
  initial?: string;
  services: string[];
};

/**
 * Un solo menú para documentos, skills, sonidos y recursos visuales. Al elegir General o un perfil se ve de dónde es
 * cada cosa y solo se gestiona lo de ese ámbito.
 */
export function Library({ scope, onScope, onAsk, tab, onTab, initial, services }: Props) {
  const [loaded, setLoaded] = useState<Profile[] | null>(null);
  const profiles = loaded ?? [];
  useEffect(() => {
    api<Profile[]>('/profiles').then(setLoaded).catch(() => setLoaded([]));
  }, []);

  const general = scope === GENERAL;
  const profile = profiles.find(row => row.id === scope);
  // El ámbito llega en la URL: puede ser el de un perfil que no existe.
  const missing = !general && profiles.length > 0 && !profile;
  const owner = general ? 'General' : (profile?.name ?? scope);
  const spec = TABS.find(row => row.id === tab) ?? TABS[0];
  const consulting = tab === 'consulta';
  const [view, setView] = useState<ConsultaView>('todo');
  const fiches = profile?.type === 'persona' ? TABS.filter(row => row.id !== 'servicios') : TABS;
  const available = (row: TabSpec) => (general ? row.only !== 'perfil' : true);
  const key = `${scope}-${tab}`;

  return (
    <section className="view library">
      <header className="toolbar library-head">
        <h1 className="title">Biblioteca</h1>
        <div className="library-scope">
          <span className="muted">Ámbito</span>
          <Selector
            label="Ámbito de la Biblioteca"
            value={scope}
            options={loaded && [
              { value: GENERAL, label: 'General' },
              ...loaded.map(row => ({ value: row.id, label: row.name })),
              // Un ámbito sin perfil se sigue mostrando, para que se vea cuál pide la URL.
              ...(general || profile ? [] : [{ value: scope, label: scope }]),
            ]}
            onChange={onScope}
          />
        </div>
        <span className="muted">
          {general ? 'Lo que comparten todos los perfiles.' : `Lo propio de ${owner}, junto a lo general marcado como tal.`}
        </span>
        <div className="spacer" />
        <button type="button" onClick={() => onTab(consulting ? (general ? 'skills' : 'bases') : 'consulta')}>
          {consulting ? 'Mantenimiento' : 'Volver a la consulta'}
        </button>
      </header>
      {!consulting && (
        <nav className="library-tabs" role="tablist" aria-label="Secciones de la Biblioteca">
          {fiches.map(row => (
            <button
              key={row.id}
              type="button"
              role="tab"
              aria-selected={row.id === spec.id}
              className={row.id === spec.id ? 'active' : undefined}
              disabled={!available(row)}
              title={available(row) ? undefined : 'Es de cada perfil: elige un perfil'}
              onClick={() => onTab(row.id)}
            >
              {row.label}
            </button>
          ))}
        </nav>
      )}
      {consulting ? (
        missing ? <p className="error-text">No existe ese perfil.</p> : <Consulta key={scope} scope={scope} name={owner} view={view} onView={setView} onAsk={onAsk} />
      ) : (
        <div className="library-body" key={key}>
          {missing && <p className="error-text">No existe ese perfil.</p>}
          {(general || (loaded && !missing)) && <Section spec={spec} scope={scope} general={general} owner={owner} initial={initial} services={services} onGeneral={() => onScope(GENERAL)} onProfile={() => profiles[0] && onScope(profiles[0].id)} />}
        </div>
      )}
    </section>
  );
}

function Section({ spec, scope, general, owner, initial, services, onGeneral, onProfile }: {
  spec: TabSpec; scope: string; general: boolean; owner: string; initial?: string; services: string[];
  onGeneral: () => void; onProfile: () => void;
}) {
  if (general && spec.only === 'perfil') {
    return (
      <div className="panel scope-elsewhere">
        <p>{spec.label} es de cada perfil.</p>
        <button type="button" onClick={onProfile}>Elegir un perfil</button>
      </div>
    );
  }
  if (!general && spec.only === 'general') {
    return (
      <div className="panel scope-elsewhere">
        <Icon name="link" size={15} />
        <p>{spec.label} es general: lo comparten todos los perfiles y se gestiona desde General.</p>
        <button type="button" onClick={onGeneral}>Abrir en General</button>
      </div>
    );
  }
  if (spec.kinds) {
    const path = general ? '/resources' : `/profiles/${scope}/resources`;
    return <Recursos path={path} owner={owner} title={spec.label} kinds={spec.kinds} />;
  }
  switch (spec.id) {
    case 'templates':
      return <Templates key={scope} profile={scope} services={services} />;
    case 'sonidos':
      return <Sounds />;
    case 'skills':
      return <Files kind="skills" title="Skills" extension="" profile={scope} owner={owner} />;
    case 'componentes':
      return <Components profile={scope} owner={owner} />;
    default: {
      const titles: Record<string, string> = {
        bases: 'Documentos', servicios: 'Fichas de servicio', research: 'Research semanal', agents: 'Agentes',
        manifiesto: 'Manifiesto de contexto', redes: 'Reglas de las redes',
      };
      return <Files kind={spec.id} title={titles[spec.id]} extension=".md" initial={initial} profile={scope} owner={owner} />;
    }
  }
}
