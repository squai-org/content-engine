import { useEffect, useState, type FormEvent } from 'react';
import { api, RESOURCE_KINDS, resourceKey, type ResourceKind, type VisualResource } from '../api.ts';
import { FileList } from './Files.tsx';

const labels: Record<ResourceKind, string> = {
  fuente: 'Fuente', logo: 'Logo', imagen: 'Imagen', svg: 'SVG', icono: 'Icono', ilustracion: 'Ilustración',
};
type Library = { resources: VisualResource[]; common: string[] };

function Preview({ resource, path }: { resource: VisualResource; path: string }) {
  const key = resourceKey(resource);
  const url = `/api${path}/${key}`;
  const font = resource.kind === 'fuente';
  const snippet = font ? `@font-face { font-family: "Marca"; src: url("recurso:${key}"); }` : `<img src="recurso:${key}" alt="">`;
  const graphic = resource.mime === 'image/svg+xml' && ['icono', 'ilustracion'].includes(resource.kind);
  return (
    <>
      <div className="resource-preview">
        {font ? (
          <>
            <style>{`@font-face { font-family: "${key}"; src: url("${url}"); }`}</style>
            <span style={{ fontFamily: `"${key}"` }}>Aa Ññ 123</span>
          </>
        ) : <img src={url} alt={resource.name} />}
      </div>
      {resource.pack && (
        <div className="panel">
          <strong>{resource.pack.name}</strong>
          <p>Procedencia · {resource.pack.source}</p>
          <p>Condiciones de uso · {resource.pack.terms}</p>
        </div>
      )}
      <label className="field">
        <span>Copia este código en tu plantilla {font ? 'CSS' : 'HTML'}</span>
        <input readOnly value={snippet} onFocus={e => e.target.select()} />
      </label>
      {(font || graphic) && <label className="field">
        <span>{font ? 'Archivo de fuente' : labels[resource.kind]} en la biblioteca de video</span>
        <input readOnly value={font ? `${key}.woff2` : key} onFocus={e => e.target.select()} />
      </label>}
    </>
  );
}

export function Resources({ profile }: { profile: string }) {
  const path = `/profiles/${profile}/resources`;
  const [library, setLibrary] = useState<Library>({ resources: [], common: [] });
  const [id, setId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [pack, setPack] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = library.resources.find(row => row.id === id);

  useEffect(() => {
    api<Library>(path).then(data => {
      setLibrary(data);
      setId(data.resources[0]?.id ?? null);
    }).catch(reason => setError(reason.message));
  }, [path]);

  function open(next: string | null, replace = false) {
    setError('');
    setId(next);
    setEditing(replace);
    setPack(false);
  }

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setError('');
    try {
      const next = await action();
      const data = await api<Library>(path);
      setLibrary(data);
      open(next ?? data.resources[0]?.id ?? null);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(async () => {
      const [saved] = await api<VisualResource[]>(path + (current ? `?replace=${current.id}` : ''), 'POST', form);
      return saved.id;
    });
  }

  function retire(resource: VisualResource) {
    run(async () => {
      const target = `${path}/${resource.id}`;
      const refs = await api<string[]>(target + '/references');
      const uses = refs.length ? `Referencias:\n${refs.join('\n')}\n\n` : '';
      if (!confirm(`${uses}¿Retirar «${resource.name}»? Las versiones utilizadas seguirán disponibles.`)) return resource.id;
      await api(target + '?confirm=true', 'DELETE');
      return null;
    });
  }

  return (
    <section className="view">
      <header className="toolbar">
        <h2>Recursos visuales</h2>
        <div className="spacer" />
        {current && !editing && <>
          <button disabled={busy} className="destructive" onClick={() => retire(current)}>Retirar</button>
          <button disabled={busy} onClick={() => open(current.id, true)}>Sustituir</button>
        </>}
        <button className="primary" disabled={busy} onClick={() => open(null)}>Añadir recursos</button>
      </header>
      <div className="split">
        <FileList entries={library.resources} current={id} onOpen={next => { if (!busy) open(next); }} />
        <div className="reader">
          <article className="resource-detail">
            {error && <p className="error-text" role="alert">{error}</p>}
            {current && <h2>{current.name} · {labels[current.kind]} · v{current.version}</h2>}
            {current && !editing ? <Preview resource={current} path={path} /> : (
              <>
                <form className="panel" key={id} onSubmit={upload}>
                  <h2>{current ? 'Sustituir archivo' : 'Subir un recurso o paquete'}</h2>
                  {current ? <input type="hidden" name="kind" value={current.kind} /> : (
                    <label className="field"><span>Tipo de recurso</span>
                      <select name="kind" defaultValue="imagen">
                        {RESOURCE_KINDS.map(kind => <option key={kind} value={kind}>{labels[kind]}</option>)}
                      </select>
                    </label>
                  )}
                  <label className="field">
                    <span>{current ? 'Nuevo archivo' : 'Archivos del mismo tipo'}</span>
                    <input type="file" name="files" accept=".jpg,.jpeg,.png,.webp,.svg,.woff2" multiple={!current} required
                      onChange={event => setPack((event.target.files?.length ?? 0) > 1)} />
                  </label>
                  <span className="muted">JPG, PNG, WebP, SVG estático o WOFF2. Hasta 15 MB por archivo y 50 MB por subida.</span>
                  {(pack || current?.pack) && <>
                    <label className="field"><span>Nombre del paquete</span><input name="pack" required defaultValue={current?.pack?.name} /></label>
                    <label className="field"><span>Procedencia</span><input name="source" required defaultValue={current?.pack?.source} /></label>
                    <label className="field"><span>Condiciones de uso</span><input name="terms" required defaultValue={current?.pack?.terms} /></label>
                  </>}
                  <button className="primary" disabled={busy}>{busy ? 'Validando…' : 'Guardar recursos'}</button>
                  {current && <button type="button" disabled={busy} onClick={() => open(current.id)}>Cancelar</button>}
                </form>
                {!current && library.common.length > 0 && (
                  <form className="panel" onSubmit={upload}>
                    <label className="field"><span>Recursos comunes de video</span>
                      <select name="common">{library.common.map(name => <option key={name}>{name}</option>)}</select>
                    </label>
                    <button disabled={busy}>Copiar al perfil</button>
                  </form>
                )}
              </>
            )}
          </article>
        </div>
      </div>
    </section>
  );
}
