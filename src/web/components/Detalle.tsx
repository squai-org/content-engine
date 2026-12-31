import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  BRAND_SOURCES,
  type BrandSkill,
  type BrandSource,
  type BrandValues,
  EDITORIAL_LABEL,
  type EditorialBalance,
  type LibraryEntry,
  type ResourceDetail,
} from '../../server/domain.ts';
import { ACTION_LABEL, api, appBase, type FileVersion, type Format, FORMAT_LABEL, inProfile, type ItemView, RESOURCE_LABEL, type RoutineView, spokenDate, spokenRhythm, STATUS_LABEL, type TemplatePreview } from '../api.ts';
import { useCarga } from '../carga.ts';
import { originLabel, when } from '../historial.ts';
import { GENERAL } from '../place.ts';
import { Frame, Markdown, splitFrontmatter } from '../ui.tsx';
import { Boton } from './Boton.tsx';
import { BotonIcono } from './BotonIcono.tsx';
import { Carga } from './Carga.tsx';
import './Detalle.css';
import { Enlace } from './Enlace.tsx';
import { Cuadro, FORMAT_ICON, MetaDePieza } from './Ficha.tsx';
import { Interruptor } from './Interruptor.tsx';
import { Mensaje } from './Mensaje.tsx';
import { Selector } from './Selector.tsx';
import { Vacio } from './Vacio.tsx';
import { VistaComponente } from './VistaComponente.tsx';

/** El botón con que se pide en el chat lo que aquí solo se lee. */
const ASK = 'Pedir un cambio en el chat';

/** Lo que comparten todos los detalles. */
type Comun = {
  title: string;
  /** De quién es, como se le muestra a la persona. */
  owner: string;
  /** El perfil que se consulta; sin él, General. */
  profile?: string;
  /** Abre el chat con esta petición escrita, sin enviarla. */
  onAsk: (text: string) => void;
  onClose: () => void;
};

/** El marco de un detalle: su nombre, sus versiones, lo que dice y lo que se puede hacer con ello. */
function Marco({ title, onClose, versions, action, children }: Pick<Comun, 'title' | 'onClose'> & { versions?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const back = useRef<HTMLSpanElement>(null);
  // Donde tapa la lista, el foco entra en él; al lado, se queda en la fila para seguir con la siguiente, si sigue ahí.
  useEffect(() => {
    if (back.current?.offsetParent) back.current.querySelector('button')?.focus();
    else if (document.activeElement === document.body) box.current?.focus();
  }, []);
  return (
    <article ref={box} tabIndex={-1} className="sq-detalle" aria-label={title}>
      <header className="sq-detalle-cabecera">
        <span ref={back} className="sq-detalle-volver">
          <BotonIcono icon="izquierda" label="Volver" onClick={onClose} />
        </span>
        <h2 className="subtitulo">{title}</h2>
        {versions}
        <span className="sq-detalle-cerrar">
          <BotonIcono icon="cerrar" label="Cerrar el detalle" onClick={onClose} />
        </span>
      </header>
      <div className="sq-detalle-hoja">
        <div>{children}</div>
      </div>
      {action && <footer className="sq-detalle-acciones">{action}</footer>}
    </article>
  );
}

type Version = { id: number; text: string; current: boolean };

/** Las versiones: cuándo y de dónde salió cada una, con el número con que se pide en el chat, y cuál se mira. */
function Versiones({ versions, shown, onShow }: { versions: Version[]; shown: number | null; onShow: (id: number | null) => void }) {
  if (!versions.length) return null;
  const current = versions.find((version) => version.current) ?? versions[0];
  return (
    <Selector
      label="Ver"
      value={String(shown ?? current.id)}
      options={versions.map((version) => ({ value: String(version.id), short: `Versión ${version.id}`, label: [version === current ? `Versión ${version.id}, en uso` : `Versión ${version.id}`, version.text].filter(Boolean).join(' · ') }))}
      onChange={(id) => onShow(Number(id) === current.id ? null : Number(id))}
    />
  );
}

/** Lo que se dice al mirar una versión que ya no se usa. */
const Anterior = ({ id }: { id: number }) => <Mensaje tone="info">La versión {id} no está en uso.</Mensaje>;

/** Pedir en el chat que vuelva la versión que se mira. */
const Recuperar = ({ id, title, owner, onAsk }: { id: number } & Pick<Comun, 'title' | 'owner' | 'onAsk'>) => (
  <Boton onClick={() => onAsk(`Quiero que «${title}» de ${owner} vuelva a la versión ${id}.`)}>Volver a esta versión</Boton>
);

/** El historial de un archivo y la versión que se mira; null: la que está en uso. */
function useVersiones(path: string, profile?: string) {
  const [shown, setShown] = useState<number | null>(null);
  const load = useCallback(() => api<FileVersion[]>(inProfile(`${path}/versions`, profile)), [path, profile]);
  const { value, error, retry } = useCarga(load);
  const versions = (value ?? []).map((version, index) => ({ id: version.id, text: `${when(version.at)} · ${originLabel(version)}`, current: index === 0 }));
  return {
    shown,
    picker: <Versiones versions={versions} shown={shown} onShow={setShown} />,
    notice: error ? <Carga label="Cargando el historial" error={`No se pudo cargar el historial: ${error}`} onRetry={retry} /> : shown !== null && <Anterior id={shown} />,
  };
}

/** De dónde es una skill oficial, que solo cambia con las actualizaciones del workspace. */
type Official = { origin: string; version: string; revision: string; license: string };

/** Un documento del workspace: la versión en uso y, si se elige, cualquiera de las anteriores. */
function Documento({ kind, name, about, title, owner, profile, onAsk, onClose, children }: Comun & { kind: string; name: string; about: string; children?: ReactNode }) {
  const path = `/files/${kind}/${name}`;
  const { shown, picker, notice } = useVersiones(path, profile);
  const [official, setOfficial] = useState<Official | null>(null);
  const load = useCallback(
    () =>
      api<{ content: string; official?: Official }>(inProfile(shown === null ? path : `${path}/versions/${shown}`, profile)).then((file) => {
        // Una versión anterior no dice si la skill es oficial: vale lo que dijo la que está en uso.
        if (file.official) setOfficial(file.official);
        return file;
      }),
    [path, shown, profile],
  );
  const { value, error, retry } = useCarga(load);
  return (
    <Marco
      title={title}
      onClose={onClose}
      versions={picker}
      action={
        value && !official && kind !== 'informes' && (shown === null ? <Boton onClick={() => onAsk(`Quiero cambiar «${title}» de ${owner}: `)}>{ASK}</Boton> : <Recuperar id={shown} title={title} owner={owner} onAsk={onAsk} />)
      }
    >
      {notice}
      {official && (
        <p className="sq-detalle-apunte cuerpo">
          Skill oficial de HyperFrames {official.version} (revisión {official.revision.slice(0, 7)}, {official.license}), de <Enlace href={official.origin}>{official.origin.replace(/^https:\/\//, '')}</Enlace>. Solo cambia con las actualizaciones del
          workspace.
        </p>
      )}
      {!value ? (
        <Carga label="Cargando el documento" error={error} onRetry={retry} shape="texto" rows={6} />
      ) : name.endsWith('.html') ? (
        // Un componente es código: se consulta por cómo se ve y para qué sirve.
        <>
          <VistaComponente name={name.replace(/\.html$/, '')} profile={profile ?? 'general'} content={value.content} />
          <p className="cuerpo">{about}</p>
        </>
      ) : name.endsWith('.css') ? (
        <pre>{value.content}</pre>
      ) : (
        <Escrito text={value.content} title={title} />
      )}
      {children}
    </Marco>
  );
}

/** Una plantilla: cómo se ve con contenido de muestra, para qué sirve y para qué formatos es. */
function Plantilla({ name, context, title, owner, profile, onAsk, onClose }: Comun & { name: string; context: string }) {
  const path = `/files/templates/${name}`;
  const { shown, picker, notice } = useVersiones(path, profile);
  const load = useCallback(
    () =>
      api<{ content: string }>(inProfile(shown === null ? path : `${path}/versions/${shown}`, profile)).then(({ content }) => api<TemplatePreview>('/templates/preview', 'POST', { content, service: '', profile })),
    [path, shown, profile],
  );
  const { value, error, retry } = useCarga(load);
  return (
    <Marco
      title={title}
      onClose={onClose}
      versions={picker}
      action={
        shown !== null ? (
          <Recuperar id={shown} title={title} owner={owner} onAsk={onAsk} />
        ) : (
          <Boton onClick={() => onAsk(context ? `Quiero cambiar la plantilla «${title}» de ${owner}: ` : `Propón para qué sirve la plantilla «${title}» de ${owner}`)}>{context ? ASK : 'Pedir una propuesta en el chat'}</Boton>
        )
      }
    >
      {notice}
      {!value ? (
        <Carga label="Cargando la vista previa" error={error && `Sin vista previa: ${error}`} onRetry={retry} shape="pieza" />
      ) : value.engine === 'hyperframes' ? (
        <p className="sq-detalle-apunte cuerpo">Template de video anterior: ya no se usa.</p>
      ) : (
        <>
          <div className="sq-detalle-laminas">
            {value.slides.map((html, index) => (
              <Frame key={index} html={html} width={value.width} height={value.height} fit={360} />
            ))}
          </div>
          <p className="sq-detalle-apunte nota">{[...value.formats.map((format) => FORMAT_LABEL[format as Format] ?? format), `${value.width} × ${value.height}`].join(' · ')}</p>
        </>
      )}
      <Parte title="Para qué sirve" empty={!context}>
        <p className="cuerpo">{context}</p>
      </Parte>
    </Marco>
  );
}

const FROM = { persona: 'aportada por la persona', inferida: 'inferida del archivo' } as const;

/** Un recurso visual: cómo se ve, de dónde salió, qué se sabe de él y sus versiones. */
function Recurso({ path, own, title, owner, onAsk, onClose }: Comun & { path: string; own: boolean }) {
  const [shown, setShown] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const [failure, setFailure] = useState('');
  const load = useCallback(() => api<ResourceDetail>(`${path}${shown === null ? '' : `?version=${shown}`}`), [path, shown]);
  const { value: detail, error, retry } = useCarga(load);
  const url = detail && `${appBase}api${detail.preview}`;
  const read = () => {
    setReading(true);
    setFailure('');
    api(path.replace(/detail$/, 'describe'), 'POST', {}).catch(({ message }: Error) => {
      setReading(false);
      setFailure(message);
    });
  };
  return (
    <Marco
      title={title}
      onClose={onClose}
      versions={
        detail && <Versiones versions={detail.versions.map(({ version, at, provenance, current }) => ({ id: version, text: [at && when(at), provenance].filter(Boolean).join(' · '), current }))} shown={shown} onShow={setShown} />
      }
      action={
        detail &&
        (shown !== null ? (
          <Recuperar id={shown} title={title} owner={owner} onAsk={onAsk} />
        ) : (
          <>
            {own && detail.unread && (
              <Boton tone="texto" disabled={reading} onClick={read}>
                Leer de nuevo
              </Boton>
            )}
            <Boton onClick={() => onAsk(`Quiero cambiar el recurso «${title}» de ${owner}: `)}>{ASK}</Boton>
          </>
        ))
      }
    >
      {shown !== null && <Anterior id={shown} />}
      {failure && <Mensaje tone="error">{failure}</Mensaje>}
      {!detail || !url ? (
        <Carga label="Cargando el recurso" error={error} onRetry={retry} shape="pieza" />
      ) : (
        <>
          {detail.kind === 'fuente' ? (
            <>
              <style>{`@font-face { font-family: "sq-detalle-muestra"; src: url("${url}"); }`}</style>
              <p className="sq-detalle-fuente">Aa Ññ 123</p>
            </>
          ) : (
            <img className="sq-detalle-imagen" src={url} alt={detail.name} />
          )}
          <a className="cuerpo" href={url} download={detail.name}>
            Descargar el original
          </a>
          <dl className="sq-detalle-datos cuerpo">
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
        </>
      )}
    </Marco>
  );
}

/** Una rutina del perfil. Aquí se pausa y se reanuda; el objetivo, los días y la hora se cambian en el chat. */
function Rutina({ saved, title, owner, profile, onAsk, onClose, onChanged }: Comun & { saved: RoutineView; onChanged: () => void }) {
  const [routine, setRoutine] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { id, goal, days, time, enabled, next_at, timezone } = routine;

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
    <Marco title={title} onClose={onClose} action={<Boton onClick={() => onAsk(`Quiero cambiar la rutina «${title}» de ${owner}: `)}>{ASK}</Boton>}>
      {error && <Mensaje tone="error">{error}</Mensaje>}
      <div className="sq-detalle-activa">
        <span className="cuerpo" role="status">
          {next_at ? `Activa. Próxima ejecución: ${spokenDate(next_at, timezone)}` : 'En pausa'}
        </span>
        <Interruptor label="Rutina activa" on={enabled} disabled={saving} onChange={toggle} />
      </div>
      <dl className="sq-detalle-datos cuerpo">
        <dt>Objetivo</dt>
        <dd>{goal}</dd>
        <dt>Cuándo</dt>
        <dd>
          {spokenRhythm(days, time)} ({timezone})
        </dd>
      </dl>
    </Marco>
  );
}

/** Las partes de cada skill de marca que se leen de un documento, como las nombra la persona. */
const BRAND_PARTS: Record<BrandSkill, [title: string, source: BrandSource][]> = {
  'voz-y-tono': [
    ['Voz y tono', 'voz-y-tono.md'],
    ['Identidad', 'ficha.md'],
  ],
  'identidad-visual': [
    ['Composición', 'sistema-de-diseno.md'],
    ['Composición y movimiento en video', 'DESIGN.md'],
  ],
};
const USE_LABEL = { imagen: 'Imágenes', video: 'Video' } as const;

/** Una skill de marca: los valores en uso, leídos de los documentos que usan los agentes, y esos documentos. */
function Marca({ skill, entries, title, owner, profile, onOpen, onAsk, onClose }: Comun & { skill: BrandSkill; profile: string; entries: LibraryEntry[]; onOpen: (id: string) => void }) {
  const sources = entries.filter(({ open }) => open?.type === 'file' && open.name in BRAND_SOURCES && BRAND_SOURCES[open.name as BrandSource].skill === skill);
  const has = (source: BrandSource) => sources.some(({ open }) => open?.type === 'file' && open.name === source);
  const visual = skill === 'identidad-visual';
  return (
    <Marco title={title} onClose={onClose} action={<Boton onClick={() => onAsk(`Quiero cambiar ${visual ? 'la identidad visual' : 'la voz y el tono'} de ${owner}: `)}>{ASK}</Boton>}>
      {visual && <Valores profile={profile} />}
      {BRAND_PARTS[skill].map(([part, source]) => (
        <Parte key={source} title={part} empty={!has(source)}>
          <Contenido name={source} title={part} profile={profile} />
        </Parte>
      ))}
      {sources.length > 0 && (
        <Parte title="Documentos">
          <div className="sq-detalle-enlaces">
            {sources.map(({ id, title: name }) => (
              <Boton key={id} size="pequeno" onClick={() => onOpen(id)}>
                {name}
              </Boton>
            ))}
          </div>
        </Parte>
      )}
    </Marco>
  );
}

/** El logo, los colores y la letra que se usan ahora. */
function Valores({ profile }: { profile: string }) {
  const load = useCallback(() => api<BrandValues>(`/profiles/${profile}/brand`), [profile]);
  const { value, error, retry } = useCarga(load);
  if (!value) return <Carga label="Cargando la identidad visual" error={error} onRetry={retry} shape="tarjetas" />;
  return (
    <>
      <Parte title="Logo" empty={!value.logos.length}>
        <ul className="sq-detalle-valores">
          {value.logos.map(({ name, url }) => (
            <li key={url}>
              <img className="sq-detalle-logo" src={`${appBase}api${url}`} alt="" />
              <span className="nota">{name}</span>
            </li>
          ))}
        </ul>
      </Parte>
      <Parte title="Paleta" empty={!value.colors.length}>
        <ul className="sq-detalle-valores">
          {value.colors.map(({ name, value: color, use }) => (
            <li key={`${use}:${name}`}>
              <span className="sq-detalle-color" style={{ background: color }} />
              <span className="cuerpo">{name}</span>
              <span className="sq-detalle-apunte nota">
                {color} · {USE_LABEL[use]}
              </span>
            </li>
          ))}
        </ul>
      </Parte>
      <Parte title="Tipografía" empty={!value.fonts.length}>
        <ul className="sq-detalle-letras">
          {value.fonts.map(({ value: font, use }) => (
            <li key={`${use}:${font}`}>
              <span style={{ fontFamily: font }}>{font}</span>
              <span className="sq-detalle-apunte nota">{USE_LABEL[use]}</span>
            </li>
          ))}
        </ul>
      </Parte>
    </>
  );
}

/** Los archivos de la guía que entregó la persona, para abrirlos tal como llegaron. */
function Originales({ profile }: { profile: string }) {
  const load = useCallback(() => api<BrandValues>(`/profiles/${profile}/brand`), [profile]);
  const { value, error, retry } = useCarga(load);
  return (
    <Parte title="Archivos originales">
      {!value ? (
        <Carga label="Cargando los archivos originales" error={error} onRetry={retry} shape="lista" rows={1} />
      ) : (
        <ul className="sq-detalle-valores">
          {value.guide.map(({ name, url, mime }) => (
            <li key={url}>
              {mime.startsWith('image/') && <img className="sq-detalle-logo" src={`${appBase}api${url}`} alt="" />}
              <span className="cuerpo">
                <Enlace href={`${appBase}api${url}`}>{name}</Enlace>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Parte>
  );
}

const Parte = ({ title, empty, children }: { title: string; empty?: boolean; children: ReactNode }) => (
  <section className="sq-detalle-parte" aria-label={title}>
    <h3 className="etiqueta">{title}</h3>
    {empty ? <p className="sq-detalle-apunte cuerpo">Sin definir. Pídelo en el chat.</p> : children}
  </section>
);

/** Un documento escrito. Si abre con el nombre que ya lleva encima, no lo repite. */
function Escrito({ text, title }: { text: string; title: string }) {
  const { body } = splitFrontmatter(text);
  const [line, name] = /^\s*#\s+(.+?)\s*(?:\n|$)/.exec(body) ?? [];
  return (
    <div className="sq-detalle-escrito">
      <Markdown source={line && name === title ? body.slice(line.length) : body} />
    </div>
  );
}

/** Lo que dice ahora un documento de la marca. */
function Contenido({ name, title, profile }: { name: BrandSource; title: string; profile: string }) {
  const load = useCallback(() => api<{ content: string }>(inProfile(`/files/${BRAND_SOURCES[name].kind}/${name}`, profile)), [name, profile]);
  const { value, error, retry } = useCarga(load);
  if (!value) return <Carga label="Cargando el documento" error={error} onRetry={retry} shape="texto" />;
  return <Escrito text={value.content} title={title} />;
}

/** Lo que la migración de la configuración anterior dejó sin resolver: no rige hasta que la persona lo decide en el chat. */
function PorConfirmar({ profile, owner, onAsk }: { profile: string } & Pick<Comun, 'owner' | 'onAsk'>) {
  const load = useCallback(() => api<EditorialBalance>(`/profiles/${profile}/editorial`), [profile]);
  const { value, error, retry } = useCarga(load);
  if (error) return <Carga label="Cargando lo que falta confirmar" error={error} onRetry={retry} />;
  const pending = value?.state === 'revertido' ? [] : (value?.entries ?? []).filter(({ state }) => state === 'pendiente');
  if (!pending.length) return null;
  return (
    <Parte title="Por confirmar">
      <p className="sq-detalle-apunte cuerpo">Venían de la configuración anterior de {owner} y no se usan hasta que lo decidas.</p>
      <dl className="sq-detalle-datos cuerpo">
        {pending.map(({ field, value: proposed, reason }) => (
          <div key={`${field}:${proposed}`}>
            <dt>{EDITORIAL_LABEL[field]}</dt>
            <dd>
              {proposed}
              <span className="sq-detalle-apunte nota">{reason}</span>
            </dd>
          </div>
        ))}
      </dl>
      <Boton onClick={() => onAsk(`Revisemos lo que falta confirmar de ${owner}:\n${pending.map(({ field, value: proposed }) => `- ${EDITORIAL_LABEL[field]}: ${proposed}`).join('\n')}`)}>Resolver en el chat</Boton>
    </Parte>
  );
}

type Props = {
  entry: LibraryEntry;
  owner: string;
  /** `general` o el id de un perfil. */
  scope: string;
  /** Lo que hay en la Biblioteca: unas cosas enlazan otras. */
  entries: LibraryEntry[];
  /** Las piezas, para enseñar de cuál sale un aprendizaje. */
  items: ItemView[];
  timezone: string;
  onOpen: (id: string) => void;
  onPiece: (item: string) => void;
  onAsk: (text: string) => void;
  onClose: () => void;
  /** Algo cambió desde aquí: la lista se vuelve a pedir. */
  onChanged: () => void;
};

/** Lo elegido en la Biblioteca. Se lee aquí y se cambia en el chat. */
export function Detalle({ entry, owner, scope, entries, items, timezone, onOpen, onPiece, onAsk, onClose, onChanged }: Props) {
  const { id, title, detail, open } = entry;
  const profile = scope === GENERAL ? undefined : scope;
  const common: Comun = { title, owner, profile, onAsk, onClose };
  if (open === null) {
    return (
      <Marco title={title} onClose={onClose}>
        <Vacio icon="pagina" title={`${owner} todavía no tiene estrategia`} action={<Boton onClick={() => onAsk(`Crea la estrategia de ${owner}`)}>Pedir en el chat</Boton>}>
          Puedes seguir creando piezas sin ella.
        </Vacio>
      </Marco>
    );
  }
  switch (open.type) {
    case 'file': {
      const research = id === 'recursos:bases/estrategia.md' ? entries.find((each) => each.id === 'recursos:bases/research.md') : undefined;
      return (
        <Documento {...common} kind={open.kind} name={open.name} about={detail}>
          {id === 'marca:bases/guia-de-marca.md' && profile && <Originales profile={profile} />}
          {id === 'recursos:bases/estrategia.md' && profile && <PorConfirmar profile={profile} owner={owner} onAsk={onAsk} />}
          {research && (
            <Parte title="Fuentes">
              <Boton size="pequeno" onClick={() => onOpen(research.id)}>
                Research y hallazgos de {owner}
              </Boton>
            </Parte>
          )}
        </Documento>
      );
    }
    case 'template':
      return <Plantilla {...common} name={open.name} context={open.context} />;
    case 'resource':
      return <Recurso {...common} path={open.detail} own={scope === GENERAL || entry.owner === 'perfil'} />;
    case 'audio':
      // Los efectos de fábrica no llevan datos ni se cambian.
      return (
        <Marco title={title} onClose={onClose} action={open.facts.length > 0 && <Boton onClick={() => onAsk(`Quiero cambiar el sonido «${title}»: `)}>{ASK}</Boton>}>
          <audio controls src={open.url} aria-label={title} />
          {open.facts.length > 0 && (
            <dl className="sq-detalle-datos cuerpo">
              {open.facts.map(([fact, value], index) => (
                <div key={index}>
                  <dt>{fact}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </Marco>
      );
    case 'text':
      return (
        <Marco title={title} onClose={onClose} action={open.changeable && <Boton onClick={() => onAsk(`Quiero cambiar el aprendizaje «${title}» de ${owner}: `)}>{ASK}</Boton>}>
          <p className="sq-detalle-renglones cuerpo">{open.text}</p>
        </Marco>
      );
    case 'pendiente': {
      const piece = items.find((item) => item.id === open.item);
      return (
        <Marco
          title={title}
          onClose={onClose}
          action={
            <Boton tone="principal" onClick={() => onAsk(`Decidamos este aprendizaje de ${owner}: «${title}». Alcance: ${open.scope}.`)}>
              Decidir en el chat
            </Boton>
          }
        >
          <dl className="sq-detalle-datos cuerpo">
            <dt>Alcance</dt>
            <dd>{detail}</dd>
            {open.reason && (
              <>
                <dt>Motivo</dt>
                <dd>{open.reason}</dd>
              </>
            )}
          </dl>
          {piece && (
            <Parte title="Sale de esta pieza">
              <button type="button" className="sq-fila" data-item={piece.id} onClick={() => onPiece(piece.id)}>
                <Cuadro image={piece.assets[0] ?? null} icon={FORMAT_ICON[piece.format]} />
                <span className="sq-fila-datos">
                  <span className="sq-fila-nombre etiqueta">{piece.title}</span>
                  <MetaDePieza item={piece} timezone={timezone} />
                </span>
              </button>
            </Parte>
          )}
        </Marco>
      );
    }
    case 'brand':
      return profile ? <Marca {...common} skill={open.skill} profile={profile} entries={entries} onOpen={onOpen} /> : null;
    case 'rutina':
      return <Rutina {...common} saved={open.routine} onChanged={onChanged} />;
    default:
      return (
        <Marco title={title} onClose={onClose}>
          <dl className="sq-detalle-datos cuerpo">
            <dt>Cuándo</dt>
            <dd>{open.hook.trigger === 'weekly' ? spokenRhythm([open.hook.weekday ?? 0], open.hook.time ?? '') : `Cuando una pieza pasa a «${STATUS_LABEL[open.hook.status ?? 'idea']}»`}</dd>
            <dt>Qué hace</dt>
            <dd>{ACTION_LABEL[open.hook.action]}</dd>
            <dt>Estado</dt>
            <dd>{open.hook.enabled ? 'Activa' : 'Pausada'}</dd>
          </dl>
        </Marco>
      );
  }
}
