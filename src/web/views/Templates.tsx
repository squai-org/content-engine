import { useCallback, useEffect, useRef, useState } from 'react';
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
import { Frame, Icon, Player, Segmented } from '../ui.tsx';
import { useFiles } from './Files.tsx';
import { History } from './History.tsx';
import { scanTemplate } from '../import-scan.ts';
import { BrandEditor } from './BrandEditor.tsx';
import { usePreview, VisualTemplateEditor } from './VisualTemplate.tsx';

type Props = {
  /** De quién son los templates; sin él, de squai. */
  profile?: string;
  /** El selector de perfil, en la barra. */
  profilePicker?: React.ReactNode;
  services: string[];
  sampling: boolean;
  onSample: (name: string, content: string, service: string, profile?: string) => void;
};
type Mode = 'vista' | 'codigo';

const STARTER = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="size" content="1080x1350">
<meta name="formats" content="post">
<style>
{{tokens}}
* { box-sizing: border-box; margin: 0; }
body { width: 1080px; height: 1350px; padding: 96px; background: var(--fondo); color: var(--texto); font-family: var(--fuente); display: flex; flex-direction: column; justify-content: center; gap: 40px; }
h1 { font-size: 88px; line-height: 1.08; }
p { font-size: 38px; line-height: 1.4; }
</style>
</head>
<body>
<h1>{{title}}</h1>
<p>{{body}}</p>
</body>
</html>
`;

const formats = (preview: TemplatePreview) =>
  preview.formats.map((format) => FORMAT_LABEL[format as Format] ?? format).join(', ');

function Card({ name, profile, service, onOpen }: { name: string; profile?: string; service: string; onOpen: () => void }) {
  const [content, setContent] = useState('');
  useEffect(() => {
    api<{ content: string }>(inProfile(`/files/templates/${name}`, profile)).then((file) => setContent(file.content));
  }, [name, profile]);
  const { preview, error } = usePreview(content, service, 0, profile);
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
        {name.replace(/\.html$/, '')}
        {preview?.engine === 'hyperframes' && (
          <span className={`tag engine${preview.footage ? ' footage' : ''}`}>
            {preview.footage ? 'Video grabado' : 'Motion'}
          </span>
        )}
      </b>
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
        {summary.name}
        <span className="tag">Visual</span>
      </b>
      <span className="muted">{summary.active === null ? 'Borrador sin publicar' : `Versión ${summary.active} activa`}</span>
    </button>
  );
}

export function Templates({ profile, profilePicker, services, sampling, onSample }: Props) {
  const files = useFiles('templates', profile);
  const [mode, setMode] = useState<Mode>('vista');
  const [service, setService] = useState(services[0] ?? '');
  const stage = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(520);
  const [history, setHistory] = useState(false);
  const { loadList } = files;
  const [missing, setMissing] = useState<MissingTemplate[]>([]);
  const [visual, setVisual] = useState<VisualTemplateSummary[]>([]);
  const [brand, setBrand] = useState(false);
  /** La plantilla visual abierta en el editor. */
  const [editing, setEditing] = useState<string | null>(null);
  const [visualError, setVisualError] = useState('');

  const loadVisual = useCallback(() => {
    api<VisualTemplateSummary[]>(inProfile('/visual-templates', profile))
      .then(setVisual)
      .catch((failure) => setVisualError((failure as Error).message));
  }, [profile]);

  useEffect(() => {
    if (!editing) loadVisual();
  }, [editing, loadVisual]);

  const createVisual = async (format: 'post' | 'carrusel') => {
    const typed = window.prompt(`Nombre de la plantilla visual de ${format}, en minúsculas y con guiones`);
    if (!typed) return;
    try {
      const created = await api<VisualTemplateState>(inProfile('/visual-templates', profile), 'POST', { name: typed.trim().toLowerCase(), format });
      setVisualError('');
      setEditing(created.name);
    } catch (failure) {
      setVisualError((failure as Error).message);
    }
  };

  /**
   * Importa la plantilla HTML abierta a una plantilla visual nueva: el navegador la lee como se pinta y el
   * servidor arma la copia con su informe. El archivo no cambia.
   */
  const [importing, setImporting] = useState(false);
  const importVisual = async () => {
    const template = files.current;
    if (!template) return;
    const typed = window.prompt('Nombre de la copia visual, en minúsculas y con guiones', `${template.replace(/\.html$/, '')}-visual`);
    if (!typed) return;
    setImporting(true);
    try {
      const scan = await scanTemplate(files.content, service, profile);
      const created = await api<VisualTemplateState>(inProfile('/visual-templates/import', profile), 'POST', { name: typed.trim().toLowerCase(), template, scan });
      setVisualError('');
      files.close();
      setMode('vista');
      setEditing(created.name);
    } catch (failure) {
      window.alert((failure as Error).message);
    } finally {
      setImporting(false);
    }
  };

  useEffect(() => {
    if (files.current) return;
    api<{ missing: MissingTemplate[] }>(inProfile('/templates', profile))
      .then((result) => setMissing(result.missing))
      .catch(() => setMissing([]));
  }, [files.current, files.names, profile]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const measure = useCallback(() => {
    if (stage.current) setFit(Math.max(240, Math.min(640, stage.current.clientHeight - 110)));
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, mode, files.current]);

  const isHtml = files.current?.endsWith('.html') ?? false;
  const { preview, error } = usePreview(isHtml ? files.content : '', service, 350, profile);
  const usesService = /\{\{(service|data)\}\}/.test(files.content);
  // El HTML que compila una plantilla visual se ve en su tarjeta, no como otra plantilla HTML.
  const compiled = new Set(visual.map((entry) => `${entry.name}.html`));
  const templates = files.names.filter((name) => name.endsWith('.html') && !compiled.has(name));
  const others = files.names.filter((name) => !name.endsWith('.html'));
  const motion = preview?.engine === 'hyperframes';
  const picker = services.length > 0 && (
    <Segmented
      value={service}
      options={services.map((entry) => ({ value: entry, label: entry }))}
      onChange={setService}
    />
  );

  if (brand) return <BrandEditor profile={profile} onClose={() => setBrand(false)} />;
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
          {visualError && <span className="error-text">{visualError}</span>}
          {picker}
          <button type="button" onClick={() => setBrand(true)}>
            Marca
          </button>
          <button type="button" onClick={() => void createVisual('post')}>
            <Icon name="plus" size={14} />
            Nueva plantilla visual
          </button>
          <button type="button" onClick={() => void createVisual('carrusel')}>
            <Icon name="plus" size={14} />
            Nuevo carrusel visual
          </button>
          <button type="button" className="primary" onClick={() => files.create('.html', STARTER)}>
            <Icon name="plus" size={14} />
            Nuevo
          </button>
        </header>
        <div className="scroll">
          {missing.length > 0 && (
            <p className="banner working">
              Formato sin plantilla:{' '}
              {missing.map((need) => `${FORMAT_LABEL[need.format]}${need.footage ? ' con video grabado' : ''}`).join(', ')}.
              Sus piezas se crean como idea y no se producen hasta que haya una plantilla.
            </p>
          )}
          <div className="template-grid">
            {visual.map((entry) => (
              <VisualCard key={entry.name} summary={entry} profile={profile} service={service} onOpen={() => setEditing(entry.name)} />
            ))}
            {templates.map((name) => (
              <Card key={name} name={name} profile={profile} service={service} onOpen={() => files.open(name)} />
            ))}
          </div>
          {others.length > 0 && (
            <div className="list-section">
              <h2>Estilos compartidos</h2>
              <div className="list">
                {others.map((name) => (
                  <button
                    key={name}
                    type="button"
                    className="list-row"
                    onClick={() => {
                      setMode('codigo');
                      files.open(name);
                    }}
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

  const showCode = mode === 'codigo' || !isHtml;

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
            setMode('vista');
            loadList();
          }}
        >
          <Icon name="left" size={14} />
        </button>
        <h1 className="title file">{files.current}</h1>
        <div className="spacer" />
        {files.error && <span className="error-text">{files.error}</span>}
        {isHtml && usesService && picker}
        {isHtml && (
          <Segmented
            value={mode}
            options={[
              { value: 'vista', label: 'Diseño' },
              { value: 'codigo', label: 'Código' },
            ]}
            onChange={setMode}
          />
        )}
        {preview && !motion && preview.formats.some((format) => format === 'post' || format === 'carrusel') && (
          <button
            type="button"
            disabled={files.dirty || importing}
            title={files.dirty ? 'Guarda los cambios antes de importar' : 'Crea una plantilla visual a partir de esta, sin cambiarla'}
            onClick={() => void importVisual()}
          >
            {importing ? 'Importando…' : 'Importar como plantilla visual'}
          </button>
        )}
        {motion && (
          <button
            type="button"
            disabled={sampling}
            title="Exporta un MP4 de prueba con contenido de muestra"
            onClick={() => onSample(files.current as string, files.content, service, profile)}
          >
            <Icon name="video" size={14} />
            Exportar muestra
          </button>
        )}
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
      <div className={`template-work${showCode && isHtml ? ' with-code' : ''}`}>
        {showCode && (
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
        )}
        {isHtml && (
          <div className="template-preview" ref={stage}>
            {error && <p className="banner error">{error}</p>}
            {preview && motion && (
              <Player
                html={preview.slides[0]}
                width={preview.width}
                height={preview.height}
                fit={fit}
                duration={preview.duration ?? 0}
              />
            )}
            {preview && !motion && (
              <div className="strip">
                {preview.slides.map((html, index) => (
                  <Frame key={index} html={html} width={preview.width} height={preview.height} fit={fit} />
                ))}
              </div>
            )}
            {preview && (
              <p className="muted note">
                {motion
                  ? preview.footage
                    ? 'Animaciones de muestra sobre un fondo neutro. En la pieza van encima del video grabado.'
                    : 'Composición de muestra.'
                  : preview.slides.length > 1
                    ? `${preview.slides.length} láminas de muestra, contiguas como en la publicación.`
                    : 'Lámina de muestra.'}{' '}
                El texto real lo escribe el agente. {preview.width}×{preview.height} · {formats(preview)}
              </p>
            )}
          </div>
        )}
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
