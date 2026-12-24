import { useEffect, useRef, useState } from 'react';
import { EDITORIAL_LABEL, type EditorialBalance, LIBRARY_SECTIONS, type LibraryEntry, type LibrarySection } from '../../server/domain.ts';
import { ACTION_LABEL, api, appBase, type FileVersion, inProfile, STATUS_LABEL, WEEKDAYS } from '../api.ts';
import { Frame, Icon, Markdown, splitFrontmatter } from '../ui.tsx';
import { originLabel, when } from '../views/History.tsx';
import { usePreview } from '../views/Templates.tsx';
import { Boton } from './Boton.tsx';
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
  if (view === 'memoria') return ['Todavía no hay memoria', 'Los aprendizajes que apruebes desde el chat aparecerán aquí.'];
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
  /** Abre el chat del perfil con esta petición escrita, sin enviarla. */
  onAsk: (text: string) => void;
};

/** La Biblioteca en solo lectura: seis vistas sobre una misma lista. Los cambios se piden en el chat. */
export function Consulta({ scope, name, view, onView, onAsk }: Props) {
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const returned = useRef<string | null>(null);
  const general = scope === 'general';

  useEffect(() => {
    api<LibraryEntry[]>(`/library?scope=${scope}`).then(setEntries, (failure: Error) => setError(failure.message));
  }, [scope]);

  // Al volver de una ficha, el foco vuelve a la fila de la que se salió.
  useEffect(() => {
    if (open || !returned.current) return;
    list.current?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(returned.current)}"]`)?.focus();
    returned.current = null;
  }, [open]);

  const shown = (entries ?? []).filter((entry) => view === 'todo' || entry.section === view);
  const count = (of: ConsultaView) => (entries ?? []).filter((entry) => of === 'todo' || entry.section === of).length;
  const owner = (entry: LibraryEntry) => (entry.owner === 'perfil' ? name : 'General');
  const current = entries?.find((entry) => entry.id === open);
  const [title, hint] = emptyText(view, general, name);

  return (
    <div className="sq-consulta">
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
      {error && <p className="sq-consulta-error" role="alert">No se pudo cargar la Biblioteca: {error}</p>}
      {current ? (
        <Ficha
          key={current.id}
          entry={current}
          owner={owner(current)}
          scope={scope}
          research={entries?.find((entry) => entry.id === 'recursos:bases/research.md')}
          onOpen={setOpen}
          onAsk={onAsk}
          onBack={() => {
            returned.current = current.id;
            setOpen(null);
          }}
        />
      ) : !entries ? (
        !error && <p className="sq-consulta-nota cuerpo" role="status">Cargando…</p>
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

function Ficha({ entry, owner, scope, research, onOpen, onAsk, onBack }: {
  entry: LibraryEntry;
  owner: string;
  scope: string;
  /** El research del perfil: las fuentes en las que se apoya la estrategia. */
  research?: LibraryEntry;
  onOpen: (id: string) => void;
  onAsk: (text: string) => void;
  onBack: () => void;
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
        <span className="sq-consulta-nota nota">Solo lectura · los cambios se piden en el chat</span>
      </header>
      {open === null ? (
        <div className="sq-consulta-vacio">
          <h3 className="titulo-3">{owner} todavía no tiene estrategia</h3>
          <p className="cuerpo">Pídela en el chat: «Crea la estrategia de {owner}». Puedes seguir creando piezas sin ella.</p>
          <Boton onClick={() => onAsk(`Crea la estrategia de ${owner}`)}>Pedir en el chat</Boton>
        </div>
      ) : open.type === 'file' ? (
        <Documento kind={open.kind} name={open.name} profile={profile} about={entry.detail} />
      ) : open.type === 'template' ? (
        <Template name={open.name} profile={profile} />
      ) : open.type === 'resource' ? (
        <Recurso url={`${appBase}api${open.url}`} name={entry.title} kind={entry.detail} />
      ) : open.type === 'audio' ? (
        <audio controls src={open.url} aria-label={entry.title} />
      ) : open.type === 'text' ? (
        <p className="sq-consulta-hoja cuerpo">{open.text}</p>
      ) : (
        <dl className="sq-consulta-hoja cuerpo">
          <dt>Cuándo</dt>
          <dd>
            {open.hook.trigger === 'weekly'
              ? `Cada ${WEEKDAYS[open.hook.weekday ?? 0].toLowerCase()} a las ${open.hook.time}`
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

/** Un documento del workspace: la versión vigente y, si se pide, cualquiera de las anteriores. */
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

function Documento({ kind, name, profile, about }: { kind: string; name: string; profile?: string; about: string }) {
  const [current, setCurrent] = useState<string | null>(null);
  const [versions, setVersions] = useState<FileVersion[]>([]);
  const [past, setPast] = useState<{ id: number; content: string } | null>(null);
  const [error, setError] = useState('');
  const path = `/files/${kind}/${name}`;
  // Un componente es código: se consulta por su descripción y su historial.
  const code = name.endsWith('.html');

  useEffect(() => {
    const failed = (failure: Error) => setError(failure.message);
    if (!code) api<{ content: string }>(inProfile(path, profile)).then((file) => setCurrent(file.content), failed);
    api<FileVersion[]>(inProfile(`${path}/versions`, profile)).then(setVersions, failed);
  }, [path, profile, code]);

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
      {error && <p className="sq-consulta-error" role="alert">{error}</p>}
      {code ? (
        <p className="sq-consulta-hoja cuerpo">{about}</p>
      ) : content === null ? (
        !error && <p className="sq-consulta-nota cuerpo" role="status">Cargando…</p>
      ) : (
        <div className="sq-consulta-hoja markdown">
          <Markdown source={splitFrontmatter(content).body} />
        </div>
      )}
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
                  aria-current={version.id === (past?.id ?? versions[0].id) || undefined}
                  disabled={code}
                  onClick={() => show(version)}
                >
                  <span className="sq-consulta-texto">
                    <span className="cuerpo">{when(version.at)} · {originLabel(version)}</span>
                  </span>
                  {index === 0 && <span className="sq-consulta-insignia etiqueta">Vigente</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Template({ name, profile }: { name: string; profile?: string }) {
  const [content, setContent] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api<{ content: string }>(inProfile(`/files/templates/${name}`, profile)).then(
      (file) => setContent(file.content),
      (failure: Error) => setError(failure.message),
    );
  }, [name, profile]);
  const { preview, error: previewError } = usePreview(content, '', 0, profile);

  if (error || previewError) return <p className="sq-consulta-error" role="alert">Sin vista previa: {error || previewError}</p>;
  if (!preview) return <p className="sq-consulta-nota cuerpo" role="status">Cargando…</p>;
  if (preview.engine === 'hyperframes') return <p className="sq-consulta-nota cuerpo">Template de video anterior: ya no se usa.</p>;
  return (
    <div className="sq-consulta-laminas">
      {preview.slides.map((html, index) => <Frame key={index} html={html} width={preview.width} height={preview.height} fit={360} />)}
    </div>
  );
}

function Recurso({ url, name, kind }: { url: string; name: string; kind: string }) {
  return (
    <>
      {kind === 'fuente' ? (
        <>
          <style>{`@font-face { font-family: "sq-consulta-muestra"; src: url("${url}"); }`}</style>
          <p className="sq-consulta-hoja sq-consulta-fuente">Aa Ññ 123</p>
        </>
      ) : (
        <img className="sq-consulta-imagen" src={url} alt={name} />
      )}
      <a className="cuerpo" href={url} download={name}>Descargar el original</a>
    </>
  );
}
