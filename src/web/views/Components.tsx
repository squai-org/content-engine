import { useEffect, useState } from 'react';
import { api, inProfile } from '../api.ts';
import { Icon, Player } from '../ui.tsx';
import { componentMatches, splitComponent as split } from './component-search.ts';
import { FileList, useFiles } from './Files.tsx';
import { History } from './History.tsx';

const SCOPE_LABEL: Record<string, string> = { general: 'General', perfil: 'Perfil' };
const PREVIEW_FIT = 560;

/** Un componente nuevo: una subcomposición mínima de HyperFrames con su descripción en el comentario de cabecera. */
const blank = (id: string) => `<!--
Describe aquí qué es y cómo se monta.
-->
<template>
  <style>
    #${id} { position: absolute; inset: 0; }
  </style>
  <div id="${id}" data-composition-id="${id}" data-width="1080" data-height="1920">
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    window.__timelines["${id}"] = tl;
  </script>
</template>
`;

const join = (description: string, code: string) => (description.trim() ? `<!--\n${description.trim()}\n-->\n${code}` : code);

/**
 * Biblioteca → Componentes: piezas reutilizables de marca (subcomposiciones de HyperFrames) generales o del perfil.
 * Se buscan, se crean, se previsualizan solas, se edita su descripción y su código, y tienen historial.
 */
export function Components({ profile, owner }: { profile: string; owner: string }) {
  const files = useFiles('componentes', profile);
  const [scopes, setScopes] = useState<Record<string, string>>({});
  const [descriptions, setDescriptions] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const [history, setHistory] = useState(false);
  const [preview, setPreview] = useState<{ html: string; duration: number } | null>(null);
  const [previewError, setPreviewError] = useState('');
  const { loadList, open, close } = files;
  const general = profile !== 'general' && !!files.current && scopes[files.current] === 'general';
  const { description, code } = split(files.content);

  async function load(preferred?: string) {
    close();
    const list = await loadList();
    setScopes(await api<Record<string, string>>(inProfile('/file-scopes/componentes', profile)).catch(() => ({})));
    const read = (name: string) => api<{ content: string }>(inProfile(`/files/componentes/${name}`, profile)).then(({ content }) => [name, split(content).description]).catch(() => [name, '']);
    setDescriptions(Object.fromEntries(await Promise.all(list.map(read))));
    const first = preferred && list.includes(preferred) ? preferred : list[0];
    if (first) await open(first);
  }

  useEffect(() => {
    void load();
  }, [profile]);

  async function showPreview() {
    setPreviewError('');
    try {
      setPreview(await api<{ html: string; duration: number }>('/componentes/preview', 'POST', { content: files.content, profile }));
    } catch (failure) {
      setPreviewError((failure as Error).message);
    }
  }

  useEffect(() => {
    setPreview(null);
    if (files.current) void showPreview();
  }, [files.current]);

  async function create() {
    const typed = window.prompt(`Se guardará en ${owner}. Nombre en minúsculas, con guiones`);
    const id = typed?.trim().toLowerCase().replace(/\.html$/, '');
    if (!id) return;
    try {
      await api(inProfile(`/files/componentes/${id}.html`, profile), 'PUT', { content: blank(id) });
      await load(`${id}.html`);
    } catch (failure) {
      window.alert((failure as Error).message);
    }
  }

  const describe = (name: string) => (name === files.current ? description : descriptions[name] ?? '');
  const shown = files.names.filter((name) => componentMatches(name, describe(name), query));

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Componentes</h1>
        <label className="search">
          <Icon name="search" size={14} />
          <input type="search" placeholder="Buscar" aria-label="Buscar componentes" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <div className="spacer" />
        {files.error && <span className="error-text">{files.error}</span>}
        {files.current && (
          <button type="button" onClick={() => setHistory(true)}>
            <Icon name="clock" size={14} />
            Historial
          </button>
        )}
        {files.current && !general && (
          <button type="button" className="destructive" onClick={async () => { await files.remove(); await load(); }}>
            <Icon name="trash" size={14} />
            Retirar
          </button>
        )}
        <button type="button" onClick={create}>
          <Icon name="plus" size={14} />
          Nuevo
        </button>
        {files.current && !general && (
          <button type="button" className="primary" disabled={!files.dirty} onClick={async () => { await files.save(); await showPreview(); }}>
            {files.dirty ? 'Guardar' : 'Guardado'}
          </button>
        )}
      </header>
      <div className="split">
        <FileList
          entries={shown.map((id) => ({ id, name: id.replace(/\.html$/, ''), scope: SCOPE_LABEL[scopes[id]] }))}
          current={files.current}
          onOpen={(name) => {
            if (files.dirty && !window.confirm('Hay cambios sin guardar. ¿Salir?')) return;
            files.open(name);
          }}
        />
        {!files.current && <p className="empty">{files.names.length ? 'Nada seleccionado.' : 'Todavía no hay componentes.'}</p>}
        {files.current && (
          <div className="component-work">
            <div className="component-source">
              {general && <p className="muted scope-note">Es general: lo usan todos los perfiles y se edita desde General.</p>}
              <label className="field">
                <span>Descripción</span>
                <textarea rows={4} value={description} readOnly={general} onChange={(event) => files.setContent(join(event.target.value, code))} />
              </label>
              <label className="field component-code">
                <span>Código</span>
                <textarea className="editor" spellCheck={false} value={code} readOnly={general} onChange={(event) => files.setContent(join(description, event.target.value))} />
              </label>
            </div>
            <div className="component-preview">
              <div className="toolbar">
                <span className="muted">Vista previa aislada</span>
                <div className="spacer" />
                <button type="button" onClick={showPreview}>
                  <Icon name="play" size={13} />
                  Actualizar
                </button>
              </div>
              {previewError && <p className="banner error">{previewError}</p>}
              {preview && <Player key={preview.html} html={preview.html} width={1080} height={1920} fit={PREVIEW_FIT} duration={preview.duration} />}
            </div>
          </div>
        )}
      </div>
      {history && files.current && (
        <History
          kind="componentes"
          name={files.current}
          profile={profile}
          dirty={files.dirty}
          onClose={() => setHistory(false)}
          onRestored={async () => { await files.reload(); }}
        />
      )}
    </section>
  );
}
