import { lazy, Suspense, useEffect, useState } from 'react';
import {
  api,
  FORMAT_LABEL,
  inProfile,
  type Format,
  type MissingTemplate,
  type TemplatePreview,
  type VisualTemplateState,
  type VisualTemplateSummary,
} from '../api.ts';
import { Frame, Icon, Modal, Segmented } from '../ui.tsx';
import { useFiles } from './Files.tsx';
import { History } from './History.tsx';
import { scanTemplate } from '../import-scan.ts';
import { BrandEditor } from './BrandEditor.tsx';
import { usePreview, VisualTemplateEditor } from './VisualTemplate.tsx';

const CarouselEditor = lazy(() => import('./CarouselEditor.tsx'));

type Props = {
  /** De quién son los templates; sin él, de squai. */
  profile?: string;
  /** El selector de perfil, en la barra. */
  profilePicker?: React.ReactNode;
  services: string[];
};

const formats = (preview: TemplatePreview) =>
  preview.formats.map((format) => FORMAT_LABEL[format as Format] ?? format).join(', ');

function Card({ name, profile, service, onOpen }: { name: string; profile?: string; service: string; onOpen: (content: string) => void }) {
  const [content, setContent] = useState('');
  useEffect(() => {
    api<{ content: string }>(inProfile(`/files/templates/${name}`, profile)).then((file) => setContent(file.content));
  }, [name, profile]);
  const { preview, error } = usePreview(content, service, 0, profile);
  return (
    <button type="button" className="template-card" disabled={!content} onClick={() => onOpen(content)}>
      <span className="template-stage">
        {preview ? (
          <Frame html={preview.slides[0]} width={preview.width} height={preview.height} fit={260} />
        ) : (
          <span className="muted">{error ? 'Sin vista previa' : 'Cargando…'}</span>
        )}
      </span>
      <b>{name.replace(/\.html$/, '')}</b>
      <span className="muted">{preview ? `${formats(preview)} · ${preview.width}×${preview.height}` : error}</span>
    </button>
  );
}

/** Una plantilla visual en la lista: su borrador, con la versión activa si la hay. */
function VisualCard({ summary, profile, service, onOpen }: { summary: VisualTemplateSummary; profile?: string; service: string; onOpen: () => void }) {
  const [html, setHtml] = useState('');
  useEffect(() => {
    api<VisualTemplateState>(inProfile(`/visual-templates/${summary.name}`, profile)).then((state) => setHtml(state.html));
  }, [summary.name, summary.revision, profile]);
  const { preview, error } = usePreview(html, service, 0, profile);
  return (
    <button type="button" className="template-card" onClick={onOpen}>
      <span className="template-stage">
        {preview ? (
          <Frame html={preview.slides[0]} width={preview.width} height={preview.height} fit={260} />
        ) : (
          <span className="muted">{error ? 'Sin vista previa' : 'Cargando…'}</span>
        )}
      </span>
      <b>
        {summary.source?.replace(/\.html$/, '') ?? summary.name}
        <span className="tag">Visual</span>
      </b>
      <span className="muted">{summary.active === null ? 'Borrador sin publicar' : `Versión ${summary.active} activa`}</span>
    </button>
  );
}

export function Templates({ profile, profilePicker, services }: Props) {
  const files = useFiles('templates', profile);
  const [service, setService] = useState(services[0] ?? '');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [designs, setDesigns] = useState<string[]>([]);
  const [carousels, setCarousels] = useState<string[]>([]);
  const [carousel, setCarousel] = useState<string | null>(null);
  const [history, setHistory] = useState(false);
  const { loadList } = files;
  const [missing, setMissing] = useState<MissingTemplate[]>([]);
  const [visual, setVisual] = useState<VisualTemplateSummary[]>([]);
  const [brand, setBrand] = useState(false);
  /** La plantilla visual abierta en el editor. */
  const [editing, setEditing] = useState<string | null>(null);
  const [visualError, setVisualError] = useState('');

  useEffect(() => {
    if (editing || carousel || files.current) return;
    let active = true;
    void loadList();
    Promise.all([
      api<VisualTemplateSummary[]>(inProfile('/visual-templates', profile)),
      api<{ missing: MissingTemplate[]; designs: string[]; carousels: string[] }>(inProfile('/templates', profile)),
    ]).then(([entries, catalog]) => {
      if (!active) return;
      setVisual(entries);
      setMissing(catalog.missing);
      setCarousels(catalog.carousels);
      const covered = new Set(entries.flatMap(entry => [
        entry.name + '.html', entry.source && !catalog.carousels.includes(entry.source) ? entry.source : undefined,
      ]));
      setDesigns(catalog.designs.filter(name => !covered.has(name)));
    }).catch((failure) => { if (active) setVisualError((failure as Error).message); });
    return () => { active = false; };
  }, [editing, carousel, files.current, profile, loadList]);

  const openVisual = async (path: string, body: () => Promise<object>) => {
    setBusy(true);
    setVisualError('');
    try {
      const created = await api<VisualTemplateState>(inProfile(path, profile), 'POST', await body());
      setCreating(false);
      setEditing(created.name);
    } catch (failure) {
      setVisualError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const others = files.names.filter((name) => !name.endsWith('.html'));
  const copies = visual.filter(entry => entry.source && carousels.includes(entry.source));
  const picker = services.length > 0 && (
    <Segmented
      value={service}
      options={services.map((entry) => ({ value: entry, label: entry }))}
      onChange={setService}
    />
  );

  if (brand) return <BrandEditor profile={profile} onClose={() => setBrand(false)} />;
  if (carousel) return (
    <Suspense fallback={<p role="status">Abriendo carrusel…</p>}>
      <CarouselEditor name={carousel} profile={profile} services={services} initialService={service} onClose={() => setCarousel(null)} />
    </Suspense>
  );
  if (editing) {
    return <VisualTemplateEditor name={editing} profile={profile} service={service} onClose={() => setEditing(null)} />;
  }

  if (!files.current) {
    return (
      <section className="view">
        <header className="toolbar">
          <h1 className="title">Templates</h1>
          {profilePicker}
          <div className="spacer" />
          {files.error && <span className="error-text">{files.error}</span>}
          {visualError && !creating && <span className="error-text">{visualError}</span>}
          {picker}
          <button type="button" onClick={() => setBrand(true)}>
            Marca
          </button>
          <button type="button" className="primary" disabled={busy} onClick={() => { setVisualError(''); setCreating(true); }}>
            <Icon name="plus" size={14} />
            Nuevo
          </button>
        </header>
        {creating && (
          <Modal onClose={() => { if (!busy) setCreating(false); }}>
            <form onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              void openVisual('/visual-templates', async () => ({
                name: String(data.get('name')).trim().toLowerCase(), format: data.get('format'),
              }));
            }}>
              <header className="sheet-head"><h2>Nueva plantilla</h2></header>
              <div className="sheet-body template-create">
                <label className="field">
                  <span>Nombre</span>
                  <input autoFocus name="name" required maxLength={60} placeholder="Ej. lanzamiento" />
                </label>
                <label className="field">
                  <span>Formato</span>
                  <select name="format">
                    <option value="post">Post</option>
                    <option value="carrusel">Carrusel</option>
                  </select>
                </label>
                {visualError && <p role="alert" className="error-text">{visualError}</p>}
              </div>
              <footer className="sheet-foot">
                <button type="button" disabled={busy} onClick={() => setCreating(false)}>Cancelar</button>
                <button type="submit" className="primary" disabled={busy}>Crear plantilla</button>
              </footer>
            </form>
          </Modal>
        )}
        <div className="scroll">
          {busy && !creating && <p role="status">Preparando el lienzo…</p>}
          {missing.length > 0 && (
            <p className="banner working">
              Formato sin plantilla:{' '}
              {missing.map((need) => `${FORMAT_LABEL[need.format]}${need.footage ? ' con video grabado' : ''}`).join(', ')}.
              Sus piezas se crean como idea y no se producen hasta que haya una plantilla.
            </p>
          )}
          <div className="template-grid" inert={busy}>
            {visual.filter(entry => !copies.includes(entry)).map((entry) => (
              <VisualCard key={entry.name} summary={entry} profile={profile} service={service} onOpen={() => setEditing(entry.name)} />
            ))}
            {designs.map((name) => (
              <Card key={name} name={name} profile={profile} service={service} onOpen={(content) => {
                if (carousels.includes(name)) setCarousel(name);
                else void openVisual('/visual-templates/import', async () => ({ template: name, scan: await scanTemplate(content, service, profile) }));
              }} />
            ))}
          </div>
          {copies.length > 0 && (
            <div className="list-section">
              <h2>Copias visuales de carruseles</h2>
              <p className="muted">Estas conversiones pueden omitir gráficos y ajustes automáticos. Abre el original arriba para conservarlos.</p>
              {copies.map(entry => (
                <button type="button" key={entry.name} className="list-row" onClick={() => setEditing(entry.name)}>
                  {entry.name} · {entry.active === null ? 'Borrador sin publicar' : 'Versión ' + entry.active}
                </button>
              ))}
            </div>
          )}
          {others.length > 0 && (
            <div className="list-section">
              <h2>Estilos compartidos</h2>
              <div className="list">
                {others.map((name) => (
                  <button
                    key={name}
                    type="button"
                    className="list-row"
                    onClick={() => files.open(name)}
                  >
                    <Icon name="doc" size={16} />
                    <span className="list-main">
                      <b>{name}</b>
                      <span className="muted">Colores y tipografía que los templates insertan con {'{{tokens}}'}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }


  return (
    <section className="view">
      <header className="toolbar">
        <button
          type="button"
          className="round"
          aria-label="Volver"
          onClick={() => {
            if (files.dirty && !window.confirm('Hay cambios sin guardar. ¿Salir?')) return;
            files.close();
          }}
        >
          <Icon name="left" size={14} />
        </button>
        <h1 className="title file">{files.current}</h1>
        <div className="spacer" />
        {files.error && <span className="error-text">{files.error}</span>}
        <button type="button" onClick={() => setHistory(true)}>
          <Icon name="clock" size={14} />
          Historial
        </button>
        <button type="button" className="destructive" onClick={files.remove}>
          <Icon name="trash" size={14} />
          Eliminar
        </button>
        <button type="button" className="primary" disabled={!files.dirty} onClick={files.save}>
          Guardar
        </button>
      </header>
      <div className="template-work">
        <textarea
          className="editor"
          spellCheck={false}
          value={files.content}
          onChange={(event) => files.setContent(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 's') {
              event.preventDefault();
              if (files.dirty) files.save();
            }
          }}
        />
      </div>
      {history && files.current && (
        <History
          kind="templates"
          name={files.current}
          profile={profile}
          dirty={files.dirty}
          onClose={() => setHistory(false)}
          onRestored={files.reload}
        />
      )}
    </section>
  );
}
