import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { ResourceDetail, ResourceHit, ResourcePage } from '../../server/domain.ts';
import { api, appBase, RESOURCE_KINDS, resourceKey, type ResourceKind, type VisualResource } from '../api.ts';
import { Icon } from '../ui.tsx';
import { when } from '../views/History.tsx';
import { Selector } from './Selector.tsx';
import './Recursos.css';

const KIND: Record<ResourceKind, string> = {
  fuente: 'Fuente', logo: 'Logo', imagen: 'Imagen', svg: 'Forma', icono: 'Ícono', ilustracion: 'Ilustración',
};
const FROM = { persona: 'Aportada por la persona', inferida: 'Inferida del archivo' } as const;
const PAGE = 20;
const TYPING_MS = 200;

type Props = {
  /** La ruta de la biblioteca en la API: la General (`/resources`) o la de un perfil. */
  path: string;
  /** El nombre del ámbito, como se le muestra a la persona. */
  owner: string;
  title?: string;
  /** Los tipos que muestra y admite esta vista; todos si no se indica. */
  kinds?: readonly ResourceKind[];
};
type Panel = { type: 'lista' } | { type: 'ficha'; id: string } | { type: 'subir'; replaces?: ResourceDetail } | { type: 'retirados' };

/**
 * Los recursos visuales de un ámbito: buscar, ver, cargar, sustituir, retirar y recuperar. Desde un perfil también se
 * ven los generales, marcados, pero se gestionan desde General. El logo de la marca se cambia en el chat.
 */
export function Recursos({ path, owner, title = 'Recursos visuales', kinds = RESOURCE_KINDS }: Props) {
  const general = path === '/resources';
  const [panel, setPanel] = useState<Panel>({ type: 'lista' });
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState('');
  const managed = general ? kinds : kinds.filter((kind) => kind !== 'logo');
  const show = (next: Panel, message = '') => {
    setPanel(next);
    setNotice(message);
  };

  return (
    <section className="sq-recursos" aria-label={title}>
      <header className="sq-recursos-cabecera">
        <h2 className="titulo-3">{title}</h2>
        {panel.type === 'lista' && (
          <>
            <button type="button" className="sq-recursos-boton" onClick={() => show({ type: 'retirados' })}>Ver retirados</button>
            {managed.length > 0 && (
              <button type="button" className="sq-recursos-boton" data-estilo="principal" onClick={() => show({ type: 'subir' })}>Añadir recursos</button>
            )}
          </>
        )}
      </header>
      <p className="sq-recursos-nota cuerpo" role="status">{notice}</p>
      {panel.type === 'lista' && (
        <Lista
          path={path} owner={owner} kinds={kinds} query={query} page={page} onPage={setPage}
          onQuery={(next) => { setQuery(next); setPage(0); }}
          onOpen={(id) => show({ type: 'ficha', id })}
        />
      )}
      {panel.type === 'ficha' && (
        <Ficha
          key={panel.id} path={path} owner={owner} general={general} id={panel.id}
          onBack={() => show({ type: 'lista' })}
          onReplace={(replaces) => show({ type: 'subir', replaces })}
          onRetired={(name) => { setPage(0); show({ type: 'lista' }, `«${name}» se retiró. Puedes recuperarlo en «Ver retirados».`); }}
        />
      )}
      {panel.type === 'subir' && (
        <Subida
          path={path} owner={owner} general={general} kinds={managed} replaces={panel.replaces}
          onCancel={() => show(panel.replaces ? { type: 'ficha', id: panel.replaces.id } : { type: 'lista' })}
          onSaved={(saved) => show(
            saved.length === 1 ? { type: 'ficha', id: saved[0].id } : { type: 'lista' },
            `${saved.length === 1 ? `«${saved[0].name}» se guardó` : `${saved.length} recursos se guardaron`} en ${owner}.`,
          )}
        />
      )}
      {panel.type === 'retirados' && (
        <Retirados
          path={path} owner={owner} kinds={managed}
          onBack={() => show({ type: 'lista' })}
          onRestored={(row) => show({ type: 'ficha', id: row.id }, `«${row.name}» volvió a ${owner}.`)}
        />
      )}
    </section>
  );
}

const previewUrl = (preview: string) => `${appBase}api${preview}`;

function Vista({ url, kind, name }: { url: string; kind: ResourceKind; name: string }) {
  const [failed, setFailed] = useState(false);
  if (kind === 'fuente') {
    const family = `sq-recursos-${url.replace(/\W/g, '')}`;
    return (
      <div className="sq-recursos-vista">
        <style>{`@font-face { font-family: "${family}"; src: url("${url}"); }`}</style>
        <span className="sq-recursos-muestra" style={{ fontFamily: `"${family}"` }}>Aa Ññ 123</span>
      </div>
    );
  }
  return (
    <div className="sq-recursos-vista">
      {failed ? <span className="cuerpo">Sin vista previa</span> : <img src={url} alt={`Vista previa de ${name}`} onError={() => setFailed(true)} />}
    </div>
  );
}

const Mini = ({ kind, url }: { kind: ResourceKind; url: string }) => (
  <span className="sq-recursos-mini" aria-hidden="true">{kind === 'fuente' ? 'Aa' : <img src={url} alt="" loading="lazy" />}</span>
);

function Lista({ path, owner, kinds, query, page, onQuery, onPage, onOpen }: {
  path: string; owner: string; kinds: readonly ResourceKind[]; query: string; page: number;
  onQuery: (query: string) => void; onPage: (page: number) => void; onOpen: (id: string) => void;
}) {
  const [found, setFound] = useState<ResourcePage | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const wanted = kinds.join(',');
  const general = path === '/resources';

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: query, kind: wanted, offset: String(page * PAGE), limit: String(PAGE) });
      api<ResourcePage>(`${path}/search?${params}`).then(
        (next) => {
          if (!current) return;
          setFound(next);
          setError('');
        },
        (failure: Error) => {
          if (current) setError(failure.message);
        },
      );
    }, query ? TYPING_MS : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [path, wanted, query, page]);

  const results = found?.results ?? [];
  const groups: [string, ResourceHit[]][] = general
    ? [[owner, results]]
    : [
      [`De ${owner}`, results.filter((row) => row.scope === 'perfil')],
      ['General · compartido con todos los perfiles', results.filter((row) => row.scope === 'general')],
    ];

  return (
    <>
      <div className="sq-recursos-busqueda">
        <Icon name="search" size={20} />
        <input
          ref={input} type="text" role="searchbox" value={query} aria-label="Buscar recursos"
          placeholder="Buscar por contenido, nombre u origen" onChange={(event) => onQuery(event.target.value)}
        />
        {query && (
          <button type="button" aria-label="Borrar la búsqueda" onClick={() => { onQuery(''); input.current?.focus(); }}>
            <Icon name="close" size={16} />
          </button>
        )}
      </div>
      {error && <p className="sq-recursos-error cuerpo" role="alert">No se pudieron cargar los recursos: {error}</p>}
      {!found && !error && <p className="sq-recursos-nota cuerpo">Cargando…</p>}
      {found && !results.length && (
        <p className="sq-recursos-nota cuerpo">{query ? `Nada coincide con «${query}».` : 'Todavía no hay recursos de este tipo.'}</p>
      )}
      {groups.filter(([, rows]) => rows.length).map(([name, rows]) => (
        <section key={name} className="sq-recursos-grupo">
          <h3 className="etiqueta">{name}</h3>
          <ul>
            {rows.map((row) => (
              <li key={row.id}>
                <button type="button" className="sq-recursos-fila" onClick={() => onOpen(row.id)}>
                  <Mini kind={row.kind} url={previewUrl(row.preview)} />
                  <span className="sq-recursos-texto">
                    <span className="cuerpo-grande">{row.name}</span>
                    <span className="cuerpo">{[KIND[row.kind], `Versión ${row.version}`, row.summary?.text].filter(Boolean).join(' · ')}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {found && found.total > PAGE && <Paginas current={page} total={Math.ceil(found.total / PAGE)} onPage={onPage} />}
    </>
  );
}

/** La primera, la última y las vecinas de la actual: siete elementos como máximo, contando los puntos. */
function pagesAround(current: number, total: number): (number | null)[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index);
  if (current < 4) return [0, 1, 2, 3, 4, null, total - 1];
  if (current > total - 5) return [0, null, total - 5, total - 4, total - 3, total - 2, total - 1];
  return [0, null, current - 1, current, current + 1, null, total - 1];
}

function Paginas({ current, total, onPage }: { current: number; total: number; onPage: (page: number) => void }) {
  return (
    <nav className="sq-recursos-paginas" aria-label="Paginación">
      <button type="button" aria-label="Página anterior" disabled={current === 0} onClick={() => onPage(current - 1)}><Icon name="left" size={16} /></button>
      {pagesAround(current, total).map((page, index) => (page === null
        ? <span key={`puntos-${index}`} aria-hidden="true">…</span>
        : (
          <button key={page} type="button" aria-label={`Página ${page + 1}`} aria-current={page === current ? 'page' : undefined} onClick={() => onPage(page)}>
            {page + 1}
          </button>
        )))}
      <button type="button" aria-label="Página siguiente" disabled={current >= total - 1} onClick={() => onPage(current + 1)}><Icon name="right" size={16} /></button>
    </nav>
  );
}

function Ficha({ path, owner, general, id, onBack, onReplace, onRetired }: {
  path: string; owner: string; general: boolean; id: string;
  onBack: () => void; onReplace: (detail: ResourceDetail) => void; onRetired: (name: string) => void;
}) {
  const [detail, setDetail] = useState<ResourceDetail | null>(null);
  const [uses, setUses] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retiring, setRetiring] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const target = `${path}/${id}`;
  const load = async (version?: number) => setDetail(await api<ResourceDetail>(`${target}/detail${version ? `?version=${version}` : ''}`));

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    back.current?.focus();
    void run(() => Promise.all([load(), api<string[]>(`${target}/references`).then(setUses)]));
  }, [target]);

  const own = general || detail?.scope === 'perfil';
  const brand = !general && own && detail?.kind === 'logo';
  const managed = own && !brand;

  return (
    <article className="sq-recursos-ficha">
      <div className="sq-recursos-acciones">
        <button type="button" className="sq-recursos-boton" ref={back} onClick={onBack}>Volver</button>
        {detail && managed && (
          <>
            <button type="button" className="sq-recursos-boton" disabled={busy} onClick={() => onReplace(detail)}>Sustituir</button>
            <button type="button" className="sq-recursos-boton" data-estilo="destructivo" disabled={busy || !uses} onClick={() => setRetiring(true)}>Retirar</button>
          </>
        )}
      </div>
      {error && <p className="sq-recursos-error cuerpo" role="alert">{error}</p>}
      {!detail && !error && <p className="sq-recursos-nota cuerpo">Cargando…</p>}
      {detail && (
        <>
          <h3 className="titulo-3">{detail.name}</h3>
          <p className="sq-recursos-nota cuerpo">
            {KIND[detail.kind]} · Versión {detail.version}{detail.current ? '' : ' (anterior)'} · {own ? owner : 'General'}
          </p>
          {!own && <p className="sq-recursos-nota cuerpo">Lo comparten todos los perfiles y se gestiona desde General.</p>}
          {brand && <p className="sq-recursos-nota cuerpo">Es el logo de la marca. Para cambiarlo, pídelo en el chat.</p>}
          <Vista key={detail.preview} url={previewUrl(detail.preview)} kind={detail.kind} name={detail.name} />
          <dl className="sq-recursos-datos cuerpo">
            {detail.descriptions.map((row) => <Dato key={row.from} name={`Descripción · ${FROM[row.from]}`}>{row.text}</Dato>)}
            {!detail.descriptions.length && !detail.unread && <Dato name="Descripción">Todavía no se ha leído su contenido.</Dato>}
            {detail.unread && (
              <Dato name="No se pudo leer el contenido">
                <p>{detail.unread} El archivo se conserva.</p>
                {managed && detail.current && (
                  <button
                    type="button" className="sq-recursos-boton" disabled={busy}
                    onClick={() => run(async () => { await api(`${target}/describe`, 'POST', {}); await load(); })}
                  >
                    Leer de nuevo
                  </button>
                )}
              </Dato>
            )}
            <Dato name="Procedencia">{detail.provenance}</Dato>
            <Dato name="Referencia para plantillas"><code>{detail.ref}</code></Dato>
            <Dato name="En uso">
              {uses?.length ? <ul>{uses.map((use) => <li key={use}>{use}</li>)}</ul> : uses ? 'Nada lo usa ahora.' : 'Consultando…'}
            </Dato>
          </dl>
          <section className="sq-recursos-grupo">
            <h3 className="etiqueta">Versiones</h3>
            <ul>
              {detail.versions.map((row) => (
                <li key={row.version} className="sq-recursos-version">
                  <button
                    type="button" className="sq-recursos-fila" aria-current={row.version === detail.version || undefined}
                    onClick={() => run(() => load(row.version))}
                  >
                    <span className="sq-recursos-texto">
                      <span className="cuerpo-grande">Versión {row.version}{row.current ? ' · Vigente' : ''}</span>
                      <span className="cuerpo">{[row.name, row.at && when(row.at), row.provenance].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                  {managed && !row.current && (
                    <button
                      type="button" className="sq-recursos-boton" disabled={busy} aria-label={`Restaurar la versión ${row.version}`}
                      onClick={() => run(async () => { await api(`${target}/restore`, 'POST', { version: row.version }); await load(); })}
                    >
                      Restaurar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
          {retiring && (
            <Dialogo
              title={`¿Retirar «${detail.name}» de ${owner}?`} confirm="Retirar" onClose={() => setRetiring(false)}
              onConfirm={() => {
                setRetiring(false);
                void run(async () => {
                  await api(`${target}?confirm=true`, 'DELETE');
                  onRetired(detail.name);
                });
              }}
            >
              <p className="cuerpo">Dejará de ofrecerse, pero lo que ya lo usa conserva su versión. Podrás recuperarlo.</p>
              {!!uses?.length && (
                <>
                  <p className="cuerpo">Sigue en uso en:</p>
                  <ul className="cuerpo">{uses.map((use) => <li key={use}>{use}</li>)}</ul>
                </>
              )}
            </Dialogo>
          )}
        </>
      )}
    </article>
  );
}

const Dato = ({ name, children }: { name: string; children: ReactNode }) => <div><dt className="etiqueta">{name}</dt><dd>{children}</dd></div>;

function Dialogo({ title, confirm, onConfirm, onClose, children }: {
  title: string; confirm: string; onConfirm: () => void; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog className="sq-recursos-dialogo" ref={dialog} aria-label={title} onClose={onClose}>
      <h2 className="titulo-3">{title}</h2>
      {children}
      <div className="sq-recursos-acciones">
        <button type="button" className="sq-recursos-boton" data-estilo="texto" onClick={() => dialog.current?.close()}>Cancelar</button>
        <button type="button" className="sq-recursos-boton" data-estilo="principal" onClick={onConfirm}>{confirm}</button>
      </div>
    </dialog>
  );
}

function Retirados({ path, owner, kinds, onBack, onRestored }: {
  path: string; owner: string; kinds: readonly ResourceKind[]; onBack: () => void; onRestored: (row: VisualResource) => void;
}) {
  const [rows, setRows] = useState<VisualResource[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<VisualResource[]>(`${path}/retired`).then(setRows, (failure: Error) => setError(failure.message));
  }, [path]);
  const shown = rows?.filter((row) => kinds.includes(row.kind));
  const restore = (row: VisualResource) => {
    setBusy(true);
    api<VisualResource>(`${path}/${row.id}/restore`, 'POST', {}).then(onRestored, (failure: Error) => {
      setError(failure.message);
      setBusy(false);
    });
  };

  return (
    <>
      <div className="sq-recursos-acciones"><button type="button" className="sq-recursos-boton" autoFocus onClick={onBack}>Volver</button></div>
      {error && <p className="sq-recursos-error cuerpo" role="alert">{error}</p>}
      {shown?.length === 0 && <p className="sq-recursos-nota cuerpo">No hay recursos retirados de {owner}.</p>}
      {!!shown?.length && (
        <section className="sq-recursos-grupo">
          <h3 className="etiqueta">Retirados de {owner}</h3>
          <ul>
            {shown.map((row) => (
              <li key={row.id} className="sq-recursos-version">
                <span className="sq-recursos-fila">
                  <Mini kind={row.kind} url={previewUrl(`${path}/${resourceKey(row)}`)} />
                  <span className="sq-recursos-texto">
                    <span className="cuerpo-grande">{row.name}</span>
                    <span className="cuerpo">{KIND[row.kind]} · Versión {row.version}</span>
                  </span>
                </span>
                <button type="button" className="sq-recursos-boton" disabled={busy} aria-label={`Recuperar ${row.name}`} onClick={() => restore(row)}>Recuperar</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Subida({ path, owner, general, kinds, replaces, onCancel, onSaved }: {
  path: string; owner: string; general: boolean; kinds: readonly ResourceKind[]; replaces?: ResourceDetail;
  onCancel: () => void; onSaved: (saved: VisualResource[]) => void;
}) {
  const [kind, setKind] = useState<ResourceKind>(replaces?.kind ?? kinds[0]);
  const [files, setFiles] = useState<{ file: File; url: string }[]>([]);
  const [common, setCommon] = useState<string[]>([]);
  const [copied, setCopied] = useState('');
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef<AbortController | null>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => {
    if (!general && !replaces) api<{ common: string[] }>(path).then((data) => setCommon(data.common), (failure: Error) => setError(failure.message));
  }, [path, general, replaces]);
  // Salir de aquí cancela la subida en curso y suelta las vistas previas.
  useEffect(() => () => {
    sending.current?.abort();
    urls.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const add = (list: FileList | null) => {
    if (!list?.length || busy) return;
    const added = [...list].slice(0, replaces ? 1 : undefined).map((file) => ({ file, url: URL.createObjectURL(file) }));
    urls.current.push(...added.map((row) => row.url));
    setFiles(replaces ? added : [...files, ...added]);
    setError('');
  };

  async function send(form: FormData) {
    const controller = new AbortController();
    sending.current = controller;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${appBase}api${path}${replaces ? `?replace=${replaces.id}` : ''}`, { method: 'POST', body: form, signal: controller.signal });
      const data = (await response.json().catch(() => ({}))) as VisualResource[] & { error?: string };
      if (!response.ok) throw new Error(data.error ?? (response.status === 413 ? 'La subida supera los 50 MB.' : `Error ${response.status}`));
      onSaved(data);
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError((failure as Error).message);
      setBusy(false);
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    form.set('kind', kind);
    for (const { file } of files) form.append('files', file);
    void send(form);
  };
  const copy = () => {
    const form = new FormData();
    form.set('common', copied || common[0]);
    void send(form);
  };

  return (
    <form className="sq-recursos-subida" onSubmit={submit}>
      <h3 className="titulo-3">{replaces ? `Sustituir «${replaces.name}»` : 'Añadir recursos'}</h3>
      <p className="sq-recursos-ambito cuerpo">
        Se guardará en <strong>{owner}</strong>{general ? ' y lo verán todos los perfiles.' : ', sin cambiar otros perfiles.'}
        {replaces && ' La versión actual se conserva y lo que ya la usa no cambia.'}
      </p>
      {!replaces && kinds.length > 1 && (
        <Selector label="Tipo de recurso" options={kinds.map((value) => ({ value, label: KIND[value] }))} value={kind} onChange={setKind} disabled={busy} />
      )}
      <div>
        <h4 className="etiqueta">{replaces ? 'Archivo nuevo' : 'Archivos del mismo tipo'}</h4>
        <p className="sq-recursos-nota nota">
          {kind === 'fuente' ? 'WOFF2' : kind === 'svg' ? 'SVG estático' : 'JPG, PNG, WebP o SVG estático'} de hasta 15 MB{replaces ? '' : ' por archivo y 50 MB en total'}.
        </p>
      </div>
      <label
        className="sq-recursos-zona cuerpo" data-encima={over || undefined}
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); add(event.dataTransfer.files); }}
      >
        <input
          type="file" aria-label="Elegir archivos" multiple={!replaces} disabled={busy}
          accept={kind === 'fuente' ? '.woff2' : kind === 'svg' ? '.svg' : '.jpg,.jpeg,.png,.webp,.svg'}
          onChange={(event) => { add(event.target.files); event.target.value = ''; }}
        />
        <Icon name="upload" size={24} />
        <span>Arrastra el archivo aquí o <b>elige uno</b></span>
      </label>
      {files.length === 1 && <Vista key={files[0].url} url={files[0].url} kind={kind} name={files[0].file.name} />}
      {files.length > 0 && (
        <ul className="sq-recursos-archivos">
          {files.map((row) => (
            <li key={row.url}>
              {files.length > 1 && <Mini kind={kind} url={row.url} />}
              <span className="cuerpo">{row.file.name}</span>
              <button type="button" aria-label={`Quitar ${row.file.name}`} disabled={busy} onClick={() => setFiles(files.filter((other) => other !== row))}>
                <Icon name="close" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Campo name="description" label="Descripción (opcional)" help="Si la dejas vacía, se describirá a partir del archivo." disabled={busy} maxLength={500} />
      {(files.length > 1 || replaces?.pack) && (
        <>
          <Campo name="pack" label="Nombre del paquete" required disabled={busy} defaultValue={replaces?.pack?.name} />
          <Campo name="source" label="Procedencia" required disabled={busy} defaultValue={replaces?.pack?.source} />
          <Campo name="terms" label="Condiciones de uso" required disabled={busy} defaultValue={replaces?.pack?.terms} />
        </>
      )}
      {error && <p className="sq-recursos-error cuerpo" role="alert">{error}</p>}
      <div className="sq-recursos-acciones">
        <button type="button" className="sq-recursos-boton" data-estilo="texto" onClick={onCancel}>Cancelar</button>
        <button type="submit" className="sq-recursos-boton" data-estilo="principal" disabled={busy || !files.length}>{busy ? 'Validando…' : `Guardar en ${owner}`}</button>
      </div>
      {common.length > 0 && (
        <div className="sq-recursos-comunes">
          <Selector label="O copia un recurso común de video" options={common.map((value) => ({ value, label: value }))} value={copied || common[0]} onChange={setCopied} disabled={busy} />
          <button type="button" className="sq-recursos-boton" disabled={busy} onClick={copy}>Copiar a {owner}</button>
        </div>
      )}
    </form>
  );
}

function Campo({ label, help, ...input }: {
  label: string; help?: string; name: string; required?: boolean; disabled?: boolean; defaultValue?: string; maxLength?: number;
}) {
  return (
    <label className="sq-recursos-campo">
      <span className="etiqueta">{label}</span>
      <input type="text" {...input} />
      {help && <span className="nota">{help}</span>}
    </label>
  );
}
