import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  BRAND_SOURCES,
  type BrandSkill,
  type BrandSource,
  type BrandValues,
  EDITORIAL_LABEL,
  type EditorialBalance,
  LIBRARY_SECTIONS,
  type LibraryEntry,
  type LibrarySection,
  type ResourceDetail,
} from '../../server/domain.ts';
import { ACTION_LABEL, api, appBase, type FileLink, type FileVersion, type Format, FORMAT_LABEL, inProfile, RESOURCE_LABEL, type RoutineView, spokenDate, spokenRhythm, STATUS_LABEL, type TemplatePreview } from '../api.ts';
import { originLabel, when } from '../historial.ts';
import { Frame, Icon, Markdown, splitFrontmatter } from '../ui.tsx';
import { Boton } from './Boton.tsx';
import { Busqueda } from './Busqueda.tsx';
import { Carga } from './Carga.tsx';
import { Enlace } from './Enlace.tsx';
import { Esqueleto } from './Esqueleto.tsx';
import { VistaComponente } from './VistaComponente.tsx';
import './Consulta.css';

export type ConsultaView = LibrarySection | 'todo';

const LABEL: Record<ConsultaView, string> = {
  todo: 'Todo', marca: 'Marca', recursos: 'Recursos', skills: 'Skills', memoria: 'Memoria', rutinas: 'Rutinas',
};

/** Lo que dice una vista vacía: el estado y el paso siguiente, con el ámbito en el que se está. */
function emptyText(view: ConsultaView, general: boolean, name: string): [string, string] {
  if (view === 'marca') {
    return general
      ? ['La marca es de cada perfil', 'Elige un perfil en «Ámbito» para consultar su identidad y sus guías.']
      : [`${name} todavía no tiene marca`, `Pide en el chat: «Completa la marca de ${name}».`];
  }
  if (view === 'recursos') return ['Todavía no hay recursos', 'Comparte en el chat las imágenes, audios o documentos que quieras usar.'];
  if (view === 'skills') return ['Todavía no hay skills', 'Pide en el chat la skill que necesites.'];
  if (view === 'memoria') return ['Todavía no hay memoria', 'Aquí aparecerán las notas que Claude tome de tus correcciones y resultados, y los aprendizajes que apruebes. Las notas se corrigen y se borran en el chat.'];
  if (view === 'rutinas') return ['Todavía no hay rutinas', 'Crea la primera rutina desde el chat.'];
  return ['La Biblioteca está vacía', 'Empieza por pedir en el chat lo que necesites.'];
}

type Props = {
  /** `general` o el id de un perfil. */
  scope: string;
  /** El nombre del ámbito, como se le muestra a la persona. */
  name: string;
  view: ConsultaView;
  onView: (view: ConsultaView) => void;
  /** Abre el chat con esta petición escrita, sin enviarla. */
  onAsk: (text: string) => void;
  /** El archivo que se vino a ver: se abre en cuanto carga la lista. */
  file?: FileLink;
};

const plain = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** La Biblioteca en solo lectura: seis vistas sobre una misma lista. Los cambios se piden en el chat; una rutina además se pausa y se reanuda aquí. */
export function Consulta({ scope, name, view, onView, onAsk, file }: Props) {
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const returned = useRef<string | null>(null);
  const general = scope === 'general';

  const load = () => {
    setError('');
    return api<LibraryEntry[]>(`/library?scope=${scope}`).then(setEntries, (failure: Error) => setError(`No se pudo cargar la Biblioteca: ${failure.message}`));
  };
  useEffect(() => {
    load();
  }, [scope]);

  const loaded = entries !== null;
  useEffect(() => {
    if (!file || !loaded) return;
    const found = entries.find(({ open }) => open?.type === 'file' && open.kind === file.kind && open.name === file.name);
    if (found) setOpen(found.id);
    else setError(`No existe ${file.name}.`);
  }, [file, loaded]);

  // Al volver de una ficha, el foco vuelve a la fila de la que se salió.
  useEffect(() => {
    if (open || !returned.current) return;
    list.current?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(returned.current)}"]`)?.focus();
    returned.current = null;
  }, [open]);

  const words = plain(query).split(/\s+/).filter(Boolean);
  const matching = (entries ?? []).filter(({ title, detail, search }) => words.every((word) => plain(`${title} ${detail} ${search ?? ''}`).includes(word)));
  const shown = matching.filter((entry) => view === 'todo' || entry.section === view);
  const count = (of: ConsultaView) => matching.filter((entry) => of === 'todo' || entry.section === of).length;
  const owner = (entry: LibraryEntry) => (entry.owner === 'perfil' ? name : 'General');
  const current = entries?.find((entry) => entry.id === open);
  const [title, hint] = emptyText(view, general, name);

  return (
    <div className="sq-consulta">
      {!current && <Busqueda aria-label="Buscar en la Biblioteca" placeholder="Buscar por nombre o descripción" value={query} onChange={setQuery} />}
      <div className="sq-consulta-filtros" role="group" aria-label="Vistas de la Biblioteca">
        {(['todo', ...LIBRARY_SECTIONS] as const).map((of) => (
          <button
            key={of}
            type="button"
            className="sq-consulta-filtro"
            aria-pressed={view === of}
            onClick={() => {
              onView(of);
              setOpen(null);
            }}
          >
            {view === of && <Icon name="check" size={16} />}
            {LABEL[of]}
            {entries && <span className="sq-consulta-conteo">{count(of)}</span>}
          </button>
        ))}
      </div>
      {view === 'rutinas' && !general && !current && (
        <div><Boton onClick={() => onAsk(`Quiero una rutina para ${name}: `)}>Nueva rutina</Boton></div>
      )}
      {view === 'recursos' && !current && (
        <div><Boton onClick={() => onAsk(`Quiero añadir un recurso en ${name}: `)}>Añadir un recurso</Boton></div>
      )}
      {entries && error && <p className="sq-consulta-error" role="alert">{error}</p>}
      {current ? (
        <Ficha
          key={current.id}
          entry={current}
          owner={owner(current)}
          scope={scope}
          research={entries?.find((entry) => entry.id === 'recursos:bases/research.md')}
          entries={entries ?? []}
          onOpen={setOpen}
          onAsk={onAsk}
          onChanged={load}
          onBack={() => {
            returned.current = current.id;
            setOpen(null);
          }}
        />
      ) : !entries ? (
        <Carga label="Cargando la Biblioteca" error={error} onRetry={load} shape="lista" rows={5} />
      ) : shown.length === 0 && words.length ? (
        <div className="sq-consulta-vacio">
          <h2 className="titulo-3">Sin resultados</h2>
          <p className="cuerpo">Prueba con otras palabras{view === 'todo' ? '' : ' o en «Todo»'}.</p>
        </div>
      ) : shown.length === 0 ? (
        <div className="sq-consulta-vacio">
          <h2 className="titulo-3">{title}</h2>
          <p className="cuerpo">{hint}</p>
        </div>
      ) : (
        <ul className="sq-consulta-lista" ref={list}>
          {shown.map((entry) => (
            <li key={entry.id}>
              <button type="button" className="sq-consulta-fila" data-entry={entry.id} onClick={() => setOpen(entry.id)}>
                <span className="sq-consulta-texto">
                  <span className="cuerpo-grande">{entry.title}</span>
                  <span className="cuerpo">
                    {[view === 'todo' && LABEL[entry.section], entry.detail].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="sq-consulta-insignia etiqueta">{owner(entry)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Ficha({ entry, owner, scope, research, entries, onOpen, onAsk, onBack, onChanged }: {
  entry: LibraryEntry;
  owner: string;
  scope: string;
  /** El research del perfil: las fuentes en las que se apoya la estrategia. */
  research?: LibraryEntry;
  /** Lo que hay en la Biblioteca: las skills de marca enlazan los documentos que las componen. */
  entries: LibraryEntry[];
  onOpen: (id: string) => void;
  onAsk: (text: string) => void;
  onBack: () => void;
  /** Algo cambió desde la ficha: la lista se vuelve a pedir. */
  onChanged: () => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  const profile = scope === 'general' ? undefined : scope;
  const open = entry.open;

  return (
    <article className="sq-consulta-ficha" onKeyDown={(event) => event.key === 'Escape' && onBack()}>
      <header className="sq-consulta-cabecera">
        <button type="button" className="sq-consulta-boton" ref={back} onClick={onBack}>Volver</button>
        <h2 className="titulo-3">{entry.title}</h2>
        <span className="sq-consulta-insignia etiqueta">{owner}</span>
        <span className="sq-consulta-nota nota">{open?.type === 'rutina' ? 'Los demás cambios se piden en el chat' : 'Solo lectura · los cambios se piden en el chat'}</span>
      </header>
      {entry.id === 'marca:bases/guia-de-marca.md' && profile && <Originales profile={profile} owner={owner} onAsk={onAsk} />}
      {open === null ? (
        <div className="sq-consulta-vacio">
          <h3 className="titulo-3">{owner} todavía no tiene estrategia</h3>
          <p className="cuerpo">Pídela en el chat: «Crea la estrategia de {owner}». Puedes seguir creando piezas sin ella.</p>
          <Boton onClick={() => onAsk(`Crea la estrategia de ${owner}`)}>Pedir en el chat</Boton>
        </div>
      ) : open.type === 'file' ? (
        <Documento kind={open.kind} name={open.name} profile={profile} about={entry.detail} onAsk={() => onAsk(`Quiero cambiar «${entry.title}» de ${owner}: `)} />
      ) : open.type === 'template' ? (
        <Template name={open.name} profile={profile}>
          <Parte title="Para qué sirve" empty={!open.context}>
            <p className="sq-consulta-hoja cuerpo">{open.context}</p>
          </Parte>
          <Boton onClick={() => onAsk(open.context ? `Quiero cambiar la plantilla «${entry.title}» de ${owner}: ` : `Propón para qué sirve la plantilla «${entry.title}» de ${owner}`)}>
            {open.context ? 'Pedir un cambio en el chat' : 'Pedir una propuesta en el chat'}
          </Boton>
        </Template>
      ) : open.type === 'resource' ? (
        <Recurso path={open.detail} own={scope === 'general' || entry.owner === 'perfil'} onAsk={() => onAsk(`Quiero cambiar el recurso «${entry.title}» de ${owner}: `)} />
      ) : open.type === 'audio' ? (
        <>
          <audio controls src={open.url} aria-label={entry.title} />
          {/* Los efectos de fábrica no llevan datos ni se cambian. */}
          {open.facts.length > 0 && (
            <>
              <dl className="sq-consulta-hoja cuerpo">
                {open.facts.map(([fact, value], index) => (
                  <div key={index}>
                    <dt>{fact}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <Boton onClick={() => onAsk(`Quiero cambiar el sonido «${entry.title}»: `)}>Pedir un cambio en el chat</Boton>
            </>
          )}
        </>
      ) : open.type === 'text' ? (
        <p className="sq-consulta-hoja cuerpo">{open.text}</p>
      ) : open.type === 'brand' ? (
        profile && <Marca skill={open.skill} profile={profile} owner={owner} entries={entries} onOpen={onOpen} onAsk={onAsk} />
      ) : open.type === 'rutina' ? (
        profile && <FichaRutina saved={open.routine} profile={profile} owner={owner} onAsk={onAsk} onChanged={onChanged} />
      ) : (
        <dl className="sq-consulta-hoja cuerpo">
          <dt>Cuándo</dt>
          <dd>
            {open.hook.trigger === 'weekly'
              ? spokenRhythm([open.hook.weekday ?? 0], open.hook.time ?? '')
              : `Cuando una pieza pasa a «${STATUS_LABEL[open.hook.status ?? 'idea']}»`}
          </dd>
          <dt>Qué hace</dt>
          <dd>{ACTION_LABEL[open.hook.action]}</dd>
          <dt>Estado</dt>
          <dd>{open.hook.enabled ? 'Activa' : 'Pausada'}</dd>
        </dl>
      )}
      {entry.id === 'recursos:bases/estrategia.md' && profile && <PorConfirmar profile={profile} owner={owner} onAsk={onAsk} />}
      {entry.id === 'recursos:bases/estrategia.md' && research && (
        <section className="sq-consulta-fuentes">
          <h3 className="etiqueta">Fuentes</h3>
          <button type="button" className="sq-consulta-boton" onClick={() => onOpen(research.id)}>
            Research y hallazgos de {owner}
          </button>
        </section>
      )}
    </article>
  );
}

/** Una rutina del perfil. Aquí se pausa y se reanuda; el objetivo, los días y la hora se cambian en el chat. */
function FichaRutina({ saved, profile, owner, onAsk, onChanged }: { saved: RoutineView; profile: string; owner: string; onAsk: (text: string) => void; onChanged: () => void }) {
  const [routine, setRoutine] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { id, name, goal, days, time, enabled, next_at, timezone } = routine;

  async function toggle() {
    setSaving(true);
    setError('');
    try {
      setRoutine(await api<RoutineView>(`/profiles/${profile}/routines/${id}/${enabled ? 'pause' : 'resume'}`, 'POST'));
      onChanged();
    } catch (failure) {
      setError((failure as Error).message);
    }
    setSaving(false);
  }

  return (
    <>
      <dl className="sq-consulta-hoja cuerpo">
        <dt>Objetivo</dt>
        <dd>{goal}</dd>
        <dt>Cuándo</dt>
        <dd>{spokenRhythm(days, time)} ({timezone})</dd>
        <dt>Estado</dt>
        <dd role="status">{next_at ? `Activa. Próxima ejecución: ${spokenDate(next_at, timezone)}` : 'En pausa'}</dd>
      </dl>
      {error && <p className="sq-consulta-error" role="alert">{error}</p>}
      <div className="sq-consulta-filtros">
        <Boton disabled={saving} onClick={toggle}>{enabled ? 'Pausar' : 'Reanudar'}</Boton>
        <Boton tone="texto" onClick={() => onAsk(`Quiero cambiar la rutina «${name}» de ${owner}: `)}>Pedir un cambio en el chat</Boton>
      </div>
    </>
  );
}

/** Las partes de cada skill de marca que se leen de un documento, como las nombra la persona. */
const BRAND_PARTS: Record<BrandSkill, [title: string, source: BrandSource][]> = {
  'voz-y-tono': [['Voz y tono', 'voz-y-tono.md'], ['Identidad', 'ficha.md']],
  'identidad-visual': [['Composición', 'sistema-de-diseno.md'], ['Composición y movimiento en video', 'DESIGN.md']],
};
const USE_LABEL = { imagen: 'Imágenes', video: 'Video' } as const;

/** Una skill de marca: los valores vigentes, leídos de los documentos que usan los agentes, y esos documentos. */
function Marca({ skill, profile, owner, entries, onOpen, onAsk }: {
  skill: BrandSkill;
  profile: string;
  owner: string;
  entries: LibraryEntry[];
  onOpen: (id: string) => void;
  onAsk: (text: string) => void;
}) {
  const [values, setValues] = useState<BrandValues | null>(null);
  const [error, setError] = useState('');
  const visual = skill === 'identidad-visual';
  const load = () => {
    setError('');
    if (visual) api<BrandValues>(`/profiles/${profile}/brand`).then(setValues, (failure: Error) => setError(failure.message));
  };
  useEffect(load, [visual, profile]);
  const sources = entries.filter(({ open }) => open?.type === 'file' && open.name in BRAND_SOURCES && BRAND_SOURCES[open.name as BrandSource].skill === skill);
  const has = (source: BrandSource) => sources.some(({ open }) => open?.type === 'file' && open.name === source);
  const subject = visual ? 'la identidad visual' : 'la voz y el tono';

  return (
    <>
      {visual && !values && <Carga label="Cargando la identidad visual" error={error} onRetry={load} shape="lista" />}
      {values && (
        <>
          <Parte title="Logo" empty={!values.logos.length}>
            <ul className="sq-consulta-valores">
              {values.logos.map(({ name, url }) => (
                <li key={url}>
                  <img className="sq-consulta-logo" src={`${appBase}api${url}`} alt="" />
                  <span className="cuerpo">{name}</span>
                </li>
              ))}
            </ul>
          </Parte>
          <Parte title="Paleta" empty={!values.colors.length}>
            <ul className="sq-consulta-valores">
              {values.colors.map(({ name, value, use }) => (
                <li key={`${use}:${name}`}>
                  <span className="sq-consulta-color" style={{ background: value }} />
                  <span className="sq-consulta-texto">
                    <span className="cuerpo">{name}</span>
                    <span className="sq-consulta-nota nota">{value} · {USE_LABEL[use]}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Parte>
          <Parte title="Tipografía" empty={!values.fonts.length}>
            <ul className="sq-consulta-valores">
              {values.fonts.map(({ value, use }) => (
                <li key={`${use}:${value}`}>
                  <span className="sq-consulta-texto">
                    <span className="cuerpo">{value}</span>
                    <span className="sq-consulta-nota nota">{USE_LABEL[use]}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Parte>
        </>
      )}
      {BRAND_PARTS[skill].map(([title, source]) => (
        <Parte key={source} title={title} empty={!has(source)}>
          <Contenido name={source} profile={profile} />
        </Parte>
      ))}
      {sources.length > 0 && (
        <section className="sq-consulta-fuentes">
          <h3 className="etiqueta">Documentos e historial</h3>
          <div className="sq-consulta-filtros">
            {sources.map(({ id, title }) => (
              <button key={id} type="button" className="sq-consulta-boton" onClick={() => onOpen(id)}>{title}</button>
            ))}
          </div>
        </section>
      )}
      <Boton onClick={() => onAsk(`Quiero cambiar ${subject} de ${owner}: `)}>Pedir un cambio en el chat</Boton>
    </>
  );
}

/** Los archivos de la guía que entregó la persona, para abrirlos tal como llegaron. */
function Originales({ profile, owner, onAsk }: { profile: string; owner: string; onAsk: (text: string) => void }) {
  const [files, setFiles] = useState<BrandValues['guide'] | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    api<BrandValues>(`/profiles/${profile}/brand`).then(({ guide }) => setFiles(guide), (failure: Error) => setError(failure.message));
  };
  useEffect(load, [profile]);
  return (
    <section className="sq-consulta-historial" aria-label="Archivos originales">
      <h3 className="etiqueta">Archivos originales</h3>
      {!files && <Carga label="Cargando los archivos originales" error={error} onRetry={load} shape="lista" rows={1} />}
      <ul className="sq-consulta-valores">
        {files?.map(({ name, url, mime }) => (
          <li key={url}>
            {mime.startsWith('image/') && <img className="sq-consulta-logo" src={`${appBase}api${url}`} alt="" />}
            <span className="cuerpo"><Enlace href={`${appBase}api${url}`}>{name}</Enlace></span>
          </li>
        ))}
      </ul>
      <Boton onClick={() => onAsk(`Quiero cambiar la guía de marca de ${owner}: `)}>Pedir un cambio en el chat</Boton>
    </section>
  );
}

function Parte({ title, empty, children }: { title: string; empty: boolean; children: ReactNode }) {
  return (
    <section className="sq-consulta-historial" aria-label={title}>
      <h3 className="etiqueta">{title}</h3>
      {empty ? <p className="sq-consulta-nota cuerpo">Sin definir. Pídelo en el chat.</p> : children}
    </section>
  );
}

/** Lo que dice ahora un documento de la marca. */
function Contenido({ name, profile }: { name: BrandSource; profile: string }) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    api<{ content: string }>(inProfile(`/files/${BRAND_SOURCES[name].kind}/${name}`, profile)).then(
      (file) => setContent(file.content),
      (failure: Error) => setError(failure.message),
    );
  };
  useEffect(load, [name, profile]);
  if (content === null) return <Carga label="Cargando el documento" error={error} onRetry={load} shape="texto" />;
  return (
    <div className="sq-consulta-hoja markdown">
      <Markdown source={splitFrontmatter(content).body} />
    </div>
  );
}

/** Lo que la migración de la configuración anterior dejó sin resolver: no rige hasta que la persona lo decide en el chat. */
function PorConfirmar({ profile, owner, onAsk }: { profile: string; owner: string; onAsk: (text: string) => void }) {
  const [balance, setBalance] = useState<EditorialBalance | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<EditorialBalance>(`/profiles/${profile}/editorial`).then(setBalance, (failure: Error) => setError(failure.message));
  }, [profile]);
  if (error) return <p className="sq-consulta-error" role="alert">{error}</p>;
  const pending = balance?.state === 'revertido' ? [] : (balance?.entries ?? []).filter(({ state }) => state === 'pendiente');
  if (!pending.length) return null;
  const names = pending.map(({ field, value }) => `${EDITORIAL_LABEL[field]}: ${value}`);
  return (
    <section className="sq-consulta-historial" aria-labelledby="por-confirmar">
      <h3 className="etiqueta" id="por-confirmar">Por confirmar</h3>
      <p className="sq-consulta-nota cuerpo">Venían de la configuración anterior de {owner} y no se usan hasta que lo decidas.</p>
      <ul className="sq-consulta-pendientes">
        {pending.map(({ field, value, reason }) => (
          <li key={`${field}:${value}`}>
            <span className="cuerpo">{EDITORIAL_LABEL[field]}: {value}</span>
            <span className="sq-consulta-nota nota">{reason}</span>
          </li>
        ))}
      </ul>
      <Boton onClick={() => onAsk(`Revisemos lo que falta confirmar de ${owner}:\n${names.map((name) => `- ${name}`).join('\n')}`)}>Resolver en el chat</Boton>
    </section>
  );
}

/** De dónde es una skill oficial, que solo cambia con las actualizaciones del workspace. */
type Official = { origin: string; version: string; revision: string; license: string };

/** Un documento del workspace: la versión vigente y, si se pide, cualquiera de las anteriores. */
function Documento({ kind, name, profile, about, onAsk }: { kind: string; name: string; profile?: string; about: string; onAsk: () => void }) {
  const [current, setCurrent] = useState<string | null>(null);
  const [official, setOfficial] = useState<Official | null>(null);
  const [versions, setVersions] = useState<FileVersion[]>([]);
  const [past, setPast] = useState<{ id: number; content: string } | null>(null);
  const [error, setError] = useState('');
  const path = `/files/${kind}/${name}`;
  // Un componente es código: se consulta por cómo se ve, su descripción y su historial.
  const code = name.endsWith('.html');

  const load = () => {
    setError('');
    const failed = (failure: Error) => setError(failure.message);
    api<{ content: string; official?: Official }>(inProfile(path, profile)).then((file) => {
      setCurrent(file.content);
      setOfficial(file.official ?? null);
    }, failed);
    api<FileVersion[]>(inProfile(`${path}/versions`, profile)).then(setVersions, failed);
  };
  useEffect(load, [path, profile]);

  const show = (version: FileVersion) => {
    if (version.id === versions[0]?.id) return setPast(null);
    api<FileVersion & { content: string }>(inProfile(`${path}/versions/${version.id}`, profile)).then(
      (found) => setPast({ id: found.id, content: found.content }),
      (failure: Error) => setError(failure.message),
    );
  };
  const content = past?.content ?? current;

  return (
    <>
      {content !== null && error && <p className="sq-consulta-error" role="alert">{error}</p>}
      {official && (
        <p className="sq-consulta-nota cuerpo">
          Skill oficial de HyperFrames {official.version} (revisión {official.revision.slice(0, 7)}, {official.license}), de{' '}
          <Enlace href={official.origin}>{official.origin.replace(/^https:\/\//, '')}</Enlace>. Solo cambia con las actualizaciones del workspace.
        </p>
      )}
      {content === null ? (
        <Carga label="Cargando el documento" error={error} onRetry={load} shape="texto" rows={6} />
      ) : code ? (
        <>
          <VistaComponente name={name.replace(/\.html$/, '')} profile={profile ?? 'general'} content={content} />
          <p className="sq-consulta-hoja cuerpo">{about}</p>
        </>
      ) : name.endsWith('.css') ? (
        <pre className="sq-consulta-hoja">{content}</pre>
      ) : (
        <div className="sq-consulta-hoja markdown">
          <Markdown source={splitFrontmatter(content).body} />
        </div>
      )}
      {!official && kind !== 'informes' && <Boton onClick={onAsk}>Pedir un cambio en el chat</Boton>}
      <Historial versions={versions} shown={past?.id} onShow={show} />
    </>
  );
}

/** Las versiones de un archivo, con el número con que se piden en el chat. Sin `shown` se ve la vigente. */
function Historial({ versions, shown, onShow }: { versions: FileVersion[]; shown?: number; onShow: (version: FileVersion) => void }) {
  return (
    <section className="sq-consulta-historial">
      <h3 className="etiqueta">Historial</h3>
      {versions.length === 0 ? (
        <p className="sq-consulta-nota cuerpo">Sin cambios desde que se creó.</p>
      ) : (
        <ul className="sq-consulta-lista">
          {versions.map((version, index) => (
            <li key={version.id}>
              <button
                type="button"
                className="sq-consulta-fila"
                aria-current={version.id === (shown ?? versions[0].id) || undefined}
                onClick={() => onShow(version)}
              >
                <span className="sq-consulta-texto">
                  <span className="cuerpo">Versión {version.id} · {when(version.at)} · {originLabel(version)}</span>
                </span>
                {index === 0 && <span className="sq-consulta-insignia etiqueta">Vigente</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Una plantilla: cómo se ve con contenido de muestra, para qué formatos es y sus versiones. */
function Template({ name, profile, children }: { name: string; profile?: string; children: ReactNode }) {
  const [versions, setVersions] = useState<FileVersion[]>([]);
  const [past, setPast] = useState<number | null>(null);
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [error, setError] = useState('');
  const path = `/files/templates/${name}`;
  useEffect(() => {
    api<FileVersion[]>(inProfile(`${path}/versions`, profile)).then(setVersions, () => {});
  }, [path, profile]);
  useEffect(() => {
    let current = true;
    setError('');
    api<{ content: string }>(inProfile(past === null ? path : `${path}/versions/${past}`, profile))
      .then(({ content }) => api<TemplatePreview>('/templates/preview', 'POST', { content, service: '', profile }))
      .then((found) => current && setPreview(found), (failure: Error) => current && setError(failure.message));
    return () => {
      current = false;
    };
  }, [path, past, profile]);

  return (
    <>
      {error ? (
        <p className="sq-consulta-error" role="alert">Sin vista previa: {error}</p>
      ) : !preview ? (
        <Esqueleto label="Cargando la vista previa" shape="pieza" />
      ) : preview.engine === 'hyperframes' ? (
        <p className="sq-consulta-nota cuerpo">Template de video anterior: ya no se usa.</p>
      ) : (
        <>
          <div className="sq-consulta-laminas">
            {preview.slides.map((html, index) => <Frame key={index} html={html} width={preview.width} height={preview.height} fit={360} />)}
          </div>
          <p className="sq-consulta-nota cuerpo">
            {[...preview.formats.map((format) => FORMAT_LABEL[format as Format] ?? format), `${preview.width} × ${preview.height}`].join(' · ')}
          </p>
        </>
      )}
      {children}
      <Historial versions={versions} shown={past ?? undefined} onShow={({ id }) => setPast(id === versions[0].id ? null : id)} />
    </>
  );
}

const FROM = { persona: 'aportada por la persona', inferida: 'inferida del archivo' } as const;

/** Un recurso visual: cómo se ve, de dónde salió, qué se sabe de él y sus versiones. */
function Recurso({ path, own, onAsk }: { path: string; own: boolean; onAsk: () => void }) {
  const [version, setVersion] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const [detail, setDetail] = useState<ResourceDetail | null>(null);
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    api<ResourceDetail>(`${path}${version === null ? '' : `?version=${version}`}`).then(setDetail, (failure: Error) => setError(failure.message));
  };
  useEffect(load, [path, version]);

  if (!detail) return <Carga label="Cargando el recurso" error={error} onRetry={load} shape="pieza" />;
  const failed = error && <p className="sq-consulta-error" role="alert">{error}</p>;
  const url = `${appBase}api${detail.preview}`;
  return (
    <>
      {failed}
      {detail.kind === 'fuente' ? (
        <>
          <style>{`@font-face { font-family: "sq-consulta-muestra"; src: url("${url}"); }`}</style>
          <p className="sq-consulta-hoja sq-consulta-fuente">Aa Ññ 123</p>
        </>
      ) : (
        <img className="sq-consulta-imagen" src={url} alt={detail.name} />
      )}
      <a className="cuerpo" href={url} download={detail.name}>Descargar el original</a>
      <dl className="sq-consulta-hoja cuerpo">
        <dt>Tipo</dt>
        <dd>{RESOURCE_LABEL[detail.kind]}</dd>
        {detail.descriptions.map(({ from, text }) => (
          <div key={from}>
            <dt>Descripción {FROM[from]}</dt>
            <dd>{text}</dd>
          </div>
        ))}
        {detail.unread && (
          <>
            <dt>No se pudo leer el contenido</dt>
            <dd>{reading ? 'Se está leyendo de nuevo.' : `${detail.unread} El archivo se conserva.`}</dd>
          </>
        )}
        <dt>Procedencia</dt>
        <dd>{detail.provenance}</dd>
      </dl>
      <div className="sq-consulta-filtros">
        <Boton onClick={onAsk}>Pedir un cambio en el chat</Boton>
        {own && detail.unread && detail.current && (
          <Boton tone="texto" disabled={reading} onClick={() => {
            setReading(true);
            setError('');
            api(path.replace(/detail$/, 'describe'), 'POST', {}).catch((failure: Error) => {
              setReading(false);
              setError(failure.message);
            });
          }}
          >
            Leer de nuevo
          </Boton>
        )}
      </div>
      <section className="sq-consulta-historial">
        <h3 className="etiqueta">Historial</h3>
        <ul className="sq-consulta-lista">
          {detail.versions.map((row) => (
            <li key={row.version}>
              <button type="button" className="sq-consulta-fila" aria-current={row.version === detail.version || undefined} onClick={() => setVersion(row.version)}>
                <span className="sq-consulta-texto">
                  <span className="cuerpo">{[`Versión ${row.version}`, row.at && when(row.at), row.provenance].filter(Boolean).join(' · ')}</span>
                </span>
                {row.current && <span className="sq-consulta-insignia etiqueta">Vigente</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
