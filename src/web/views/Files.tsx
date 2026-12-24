import { BRAND_IN_CHAT, isBrandFile } from '../../server/domain.ts';
import { appBase } from '../api.ts';
import { useCallback, useEffect, useState } from 'react';
import { api, inProfile, type WorkspaceUpdateInfo } from '../api.ts';
import { Icon, Markdown, Segmented, splitFrontmatter } from '../ui.tsx';
import { History } from './History.tsx';

/**
 * `initial` es el archivo que se abre al entrar, si existe; sin él, el primero. `profile`: de quién son; sin él, de
 * squai. `picker`: el selector de perfil, en la barra.
 */
type Props = {
  kind: string;
  title: string;
  extension: string;
  initial?: string;
  profile?: string;
  picker?: React.ReactNode;
  /**
   * En la Biblioteca: dónde se crea un archivo nuevo («General» o el perfil). Marca cada archivo con su ámbito y, desde
   * un perfil, deja los generales en solo lectura.
   */
  owner?: string;
};
const SCOPE_LABEL: Record<string, string> = { general: 'General', perfil: 'Perfil' };
type Mode = 'vista' | 'editar';
type Editing = { at: number | 'meta'; text: string } | null;

const ZOOM_KEY = appBase === '/' ? 'md-zoom' : appBase + 'md-zoom';
const ZOOM_MIN = 0.85;
const ZOOM_MAX = 2;
const ZOOM_STEP = 0.15;

function readZoom(): number {
  try {
    const saved = Number(window.localStorage.getItem(ZOOM_KEY));
    return saved >= ZOOM_MIN && saved <= ZOOM_MAX ? saved : 1;
  } catch {
    return 1;
  }
}

const LIST_ITEM = /^([-*]|\d+\.)\s/;

function splitSource(source: string): { front: string; blocks: string[] } {
  const match = /^---\n[\s\S]*?\n---\n?/.exec(source);
  const front = match ? match[0].trimEnd() : '';
  const blocks: string[] = [];
  let current: string[] = [];
  let fenced = false;
  for (const line of source.slice(match ? match[0].length : 0).split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    if (!line.trim() && !fenced) {
      if (current.length) blocks.push(current.join('\n'));
      current = [];
      continue;
    }
    if (!fenced && LIST_ITEM.test(line) && current.length && LIST_ITEM.test(current[0])) {
      blocks.push(current.join('\n'));
      current = [];
    }
    current.push(line);
  }
  if (current.length) blocks.push(current.join('\n'));
  return { front, blocks };
}

function joinSource(front: string, blocks: string[]): string {
  const kept = blocks.map((block) => block.replace(/\s+$/, '')).filter((block) => block.trim());
  const body = kept
    .map((block, index) => {
      const next = kept[index + 1];
      if (next === undefined) return block;
      return `${block}${LIST_ITEM.test(block) && LIST_ITEM.test(next) ? '\n' : '\n\n'}`;
    })
    .join('');
  return `${[front.trim(), body].filter(Boolean).join('\n\n')}\n`;
}

const META_LABEL: Record<string, string> = {
  name: 'Nombre',
  description: 'Descripción',
  tools: 'Herramientas',
  model: 'Modelo',
  skills: 'Skills',
};

export function FileList({ entries, current, onOpen }: {
  /** `scope`, si se indica, dice de quién es: General o el perfil. */
  entries: { id: string; name: string; scope?: string }[];
  current: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="file-list">
      {entries.map(({ id, name, scope }) => (
        <button key={id} type="button" className={`file-item${id === current ? ' active' : ''}`} onClick={() => onOpen(id)}>
          <Icon name="doc" size={15} />
          <span>{name}</span>
          {scope && <small className="scope-tag">{scope}</small>}
        </button>
      ))}
    </div>
  );
}

/** La procedencia de una skill oficial instalada por una actualización del workspace. */
type OfficialSkill = { origin: string; version: string; revision: string; license: string };

export function useFiles(kind: string, profile?: string) {
  const at = useCallback((name = '') => inProfile(`/files/${kind}${name && `/${name}`}`, profile), [kind, profile]);
  const [names, setNames] = useState<string[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [official, setOfficial] = useState<OfficialSkill | null>(null);

  const open = useCallback(
    async (name: string) => {
      const file = await api<{ content: string; official?: OfficialSkill }>(at(name));
      setCurrent(name);
      setOfficial(file.official ?? null);
      setContent(file.content);
      setSaved(file.content);
    },
    [at],
  );

  const loadList = useCallback(async () => {
    const list = await api<string[]>(at());
    setNames(list);
    return list;
  }, [at]);

  async function guard(action: () => Promise<void>) {
    setError('');
    try {
      await action();
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  const close = () => {
    setCurrent(null);
    setOfficial(null);
    setContent('');
    setSaved('');
  };

  return {
    names,
    current,
    content,
    setContent,
    official,
    error,
    dirty: content !== saved,
    loadList,
    close,
    open: (name: string) => guard(() => open(name)),
    reload: () => guard(async () => (current ? open(current) : undefined)),
    save: () =>
      guard(async () => {
        await api(at(current ?? ''), 'PUT', { content });
        setSaved(content);
      }),
    /** Devuelve el nombre creado; null si se canceló o falló. */
    create: async (extension: string, initial = '', owner?: string): Promise<string | null> => {
      let created: string | null = null;
      await guard(async () => {
        const typed = window.prompt(`${owner ? `Se guardará en ${owner}. ` : ''}Nombre en minúsculas, con guiones`);
        if (!typed) return;
        const base = typed.trim().toLowerCase();
        const name = extension && !base.includes('.') ? `${base}${extension}` : base;
        await api(at(name), 'PUT', { content: initial });
        await loadList();
        await open(name);
        created = name;
      });
      return created;
    },
    remove: () =>
      guard(async () => {
        if (!current || !window.confirm(`¿Eliminar ${current}?`)) return;
        await api(at(current), 'DELETE');
        close();
        await loadList();
      }),
  };
}

function WorkspaceUpdates({ dirty, onReverted }: { dirty: boolean; onReverted: () => Promise<void> }) {
  const [updates, setUpdates] = useState<WorkspaceUpdateInfo[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<WorkspaceUpdateInfo[]>('/workspace-updates').then(setUpdates).catch(e => setError(e.message));
  }, []);

  async function revert(number: number) {
    const message = `¿Revertir actualización ${number}? Todos los archivos afectados en todos los perfiles volverán a su estado anterior, incluso si hubo cambios posteriores.`;
    if (!window.confirm(message)) return;
    setBusy(true);
    setError('');
    try {
      await api(`/workspace-updates/${number}/revert`, 'POST');
      await Promise.all([onReverted(), api<WorkspaceUpdateInfo[]>('/workspace-updates').then(setUpdates)]);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!updates.length) return error ? <p className="banner error">{error}</p> : null;
  const warnings = updates.some(update => !update.reverted && update.manual.length);
  return (
    <details className="workspace-updates" open={warnings}>
      <summary>Actualizaciones del workspace ({updates.length})</summary>
      {error && <p className="banner error">{error}</p>}
      {updates.map(update => (
        <div key={update.number}>
          <div className="banner">
            <b>{update.number} · {update.title}</b>
            <div className="spacer" />
            {update.reverted ? <span>Revertida</span> : (
              <button type="button" disabled={busy || dirty} onClick={() => revert(update.number)}>
                Revertir actualización {update.number}
              </button>
            )}
          </div>
          {!update.reverted && update.manual.map(path => (
            <p key={path} className="banner warning">Esta actualización reemplazó cambios manuales en {path}.</p>
          ))}
        </div>
      ))}
    </details>
  );
}

export function Files({ kind, title, extension, initial, profile, picker, owner }: Props) {
  const files = useFiles(kind, profile);
  const [scopes, setScopes] = useState<Record<string, string>>({});
  // Desde un perfil, lo general se lee pero se gestiona desde General.
  const general = !!owner && profile !== 'general' && !!files.current && scopes[files.current] === 'general';
  // Las skills oficiales de HyperFrames se leen en cualquier ámbito: llegan con las actualizaciones del workspace.
  const brand = !!files.current && isBrandFile(kind, files.current);
  const locked = general || brand || !!files.official;
  const [mode, setMode] = useState<Mode>('vista');
  const [editing, setEditing] = useState<Editing>(null);
  const [zoom, setZoom] = useState(readZoom);
  const [history, setHistory] = useState(false);
  const { loadList, open, close } = files;

  async function loadFiles(preferred?: string) {
    close();
    setMode('vista');
    setEditing(null);
    const list = await loadList();
    if (owner) setScopes(await api<Record<string, string>>(inProfile(`/file-scopes/${kind}`, profile)).catch(() => ({})));
    const first = preferred && list.includes(preferred) ? preferred : list[0];
    if (first) await open(first);
  }

  useEffect(() => {
    void loadFiles(initial);
  }, [kind, profile]);

  function changeZoom(step: number) {
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((zoom + step) * 100) / 100));
    setZoom(next);
    try {
      window.localStorage.setItem(ZOOM_KEY, String(next));
    } catch {}
  }

  const { front, blocks } = splitSource(files.content);
  const { meta } = splitFrontmatter(files.content);

  function commit() {
    if (!editing) return;
    const next = [...blocks];
    if (editing.at === 'meta') files.setContent(joinSource(editing.text, blocks));
    else {
      next[editing.at] = editing.text;
      files.setContent(joinSource(front, next));
    }
    setEditing(null);
  }

  const saveKey = (event: React.KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 's') {
      event.preventDefault();
      commit();
      setTimeout(files.save, 0);
    } else if (event.key === 'Escape') {
      commit();
    }
  };

  const field = (mono: boolean) => (
    <textarea
      className={`block-editor${mono ? ' mono' : ''}`}
      autoFocus
      spellCheck={!mono}
      rows={(editing?.text.split('\n').length ?? 1) + 1}
      value={editing?.text ?? ''}
      onChange={(event) => setEditing(editing && { ...editing, text: event.target.value })}
      onFocus={(event) => event.target.setSelectionRange(event.target.value.length, event.target.value.length)}
      onBlur={commit}
      onKeyDown={saveKey}
    />
  );

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">{title}</h1>
        {picker}
        <div className="spacer" />
        {files.error && <span className="error-text">{files.error}</span>}
        {files.current && (
          <div className="segmented" role="group" aria-label="Tamaño del texto">
            <button type="button" aria-label="Reducir texto" disabled={zoom <= ZOOM_MIN} onClick={() => changeZoom(-ZOOM_STEP)}>
              <Icon name="minus" size={14} />
            </button>
            <button type="button" title="Tamaño normal" onClick={() => changeZoom(1 - zoom)}>
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" aria-label="Aumentar texto" disabled={zoom >= ZOOM_MAX} onClick={() => changeZoom(ZOOM_STEP)}>
              <Icon name="plus" size={14} />
            </button>
          </div>
        )}
        {files.current && !locked && (
          <Segmented
            value={mode}
            options={[
              { value: 'vista', label: 'Documento' },
              { value: 'editar', label: 'Markdown' },
            ]}
            onChange={(next) => {
              commit();
              setMode(next);
            }}
          />
        )}
        {files.current && (
          <button type="button" onClick={() => setHistory(true)}>
            <Icon name="clock" size={14} />
            Historial
          </button>
        )}
        {files.current && !locked && (
          <button type="button" className="destructive" onClick={files.remove}>
            <Icon name="trash" size={14} />
            Eliminar
          </button>
        )}
        <button type="button" onClick={async () => { const created = await files.create(extension, '', owner); if (owner && created) await loadFiles(created); }}>
          <Icon name="plus" size={14} />
          Nuevo
        </button>
        {files.current && !locked && (
          <button type="button" className="primary" disabled={!files.dirty} onClick={files.save}>
            {files.dirty ? 'Guardar' : 'Guardado'}
          </button>
        )}
      </header>
      <WorkspaceUpdates dirty={files.dirty || !!editing} onReverted={() => loadFiles(files.current ?? undefined)} />
      <div className="split">
        <FileList
          entries={files.names.map(id => ({ id, name: id.replace(/\.md$/, ''), scope: owner ? SCOPE_LABEL[scopes[id]] : undefined }))}
          current={files.current}
          onOpen={name => {
            if (files.dirty && !window.confirm('Hay cambios sin guardar. ¿Salir?')) return;
            setEditing(null);
            files.open(name);
          }}
        />
        {!files.current && <p className="empty">Nada seleccionado.</p>}
        {files.current && mode === 'editar' && !locked && (
          <textarea
            className="editor"
            style={{ zoom }}
            spellCheck={false}
            value={files.content}
            onChange={(event) => files.setContent(event.target.value)}
            onKeyDown={saveKey}
          />
        )}
        {files.current && (mode === 'vista' || locked) && (
          <div className="reader">
            {files.official && (
              <p className="muted scope-note">
                Skill oficial de HyperFrames {files.official.version} (revisión {files.official.revision.slice(0, 7)}, {files.official.license}), de{' '}
                <a href={files.official.origin} target="_blank" rel="noreferrer">{files.official.origin.replace(/^https:\/\//, '')}</a>. Solo lectura: se actualiza con el workspace.
              </p>
            )}
            <article style={{ zoom }} className={locked ? 'locked' : undefined} inert={locked || undefined}>
              {brand && <p className="muted scope-note">{BRAND_IN_CHAT}</p>}
              {general && <p className="muted scope-note">Es general: lo usan todos los perfiles y se edita desde General.</p>}
              {(meta.length > 0 || editing?.at === 'meta') &&
                (editing?.at === 'meta' ? (
                  field(true)
                ) : (
                  <dl className="meta editable" title="Clic para editar" onClick={() => setEditing({ at: 'meta', text: front })}>
                    {meta.map(([key, value]) => (
                      <div key={key}>
                        <dt>{META_LABEL[key] ?? key}</dt>
                        <dd>
                          {key === 'tools' || key === 'skills'
                            ? value.split(',').map((entry) => (
                                <span key={entry} className="tag">
                                  {entry.trim()}
                                </span>
                              ))
                            : value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ))}
              {blocks.map((block, index) =>
                editing?.at === index ? (
                  <div key={`e${index}`}>{field(false)}</div>
                ) : (
                  <div
                    key={`${index}-${block.slice(0, 24)}`}
                    className="editable"
                    title="Clic para editar"
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest('a')) return;
                      setEditing({ at: index, text: block });
                    }}
                  >
                    <Markdown source={block} />
                  </div>
                ),
              )}
              {editing?.at !== blocks.length && (
                <button type="button" className="plain add-block" onClick={() => setEditing({ at: blocks.length, text: '' })}>
                  <Icon name="plus" size={14} />
                  Agregar texto
                </button>
              )}
              {editing?.at === blocks.length && <div>{field(false)}</div>}
            </article>
          </div>
        )}
      </div>
      {history && files.current && (
        <History
          kind={kind}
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
