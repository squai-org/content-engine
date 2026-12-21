import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, type Music, type SoundLibrary, uploadMusic } from '../api.ts';
import { Icon, TokenInput } from '../ui.tsx';

/**
 * Sonidos: la biblioteca compartida entre perfiles. Temas de música que sube la persona, con su ánimo,
 * BPM, duración y enlace de origen (respaldo de la licencia), y los efectos de sonido del workspace.
 */
export function Sounds() {
  const [library, setLibrary] = useState<SoundLibrary | null>(null);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => setLibrary(await api<SoundLibrary>('/sonidos')), []);

  useEffect(() => {
    load().catch((failure) => setError((failure as Error).message));
  }, [load]);

  async function run(action: () => Promise<unknown>) {
    setError('');
    try {
      await action();
      await load();
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  async function onFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    setUploading(true);
    await run(async () => {
      for (const file of files) await uploadMusic(file);
    });
    setUploading(false);
  }

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Sonidos</h1>
        <div className="spacer" />
        {error && <span className="error-text">{error}</span>}
        <input ref={fileInput} type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg" multiple hidden onChange={onFiles} />
        <button type="button" className="primary" disabled={uploading} onClick={() => fileInput.current?.click()}>
          <Icon name="upload" size={15} />
          {uploading ? 'Subiendo…' : 'Subir temas'}
        </button>
      </header>
      {library && (
        <div className="scroll">
          <Moods moods={library.moods} onSave={(moods) => run(() => api('/sonidos/animos', 'PUT', { moods }))} />
          <div className="list-section">
            <h2>Música</h2>
            {library.music.length === 0 && (
              <p className="muted">
                Todavía no hay temas. Baja los de la lista de Pixabay a mano, revisa que no tengan Content ID y súbelos acá.
              </p>
            )}
            {library.music.map((track) => (
              <Track
                key={track.id}
                track={track}
                moods={library.moods}
                onSave={(tags) => run(() => api(`/sonidos/musica/${track.id}`, 'PATCH', tags))}
                onRemove={() => {
                  if (confirm(`¿Borrar «${track.title}» de la biblioteca?`)) run(() => api(`/sonidos/musica/${track.id}`, 'DELETE'));
                }}
              />
            ))}
          </div>
          <Imported library={library} onImport={(url, kind) => run(() => api('/sonidos/importar', 'POST', { url, kind }))} />
          <div className="list-section">
            <h2>Efectos</h2>
            {library.effects.length === 0 && <p className="muted">No hay efectos en el workspace.</p>}
            {library.effects.map((effect) => (
              <div key={effect.name} className="sound-row">
                <strong>{effect.name}</strong>
                <audio controls preload="none" src={effect.url} />
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** Busca en toda la biblioteca e importa desde una fuente autorizada; lo importado se escucha sin otra descarga. */
function Imported({ library, onImport }: { library: SoundLibrary; onImport: (url: string, kind: string) => void }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [url, setUrl] = useState('');
  const [found, setFound] = useState<Music[]>([]);
  useEffect(() => {
    const params = new URLSearchParams({ q: query, tipo: kind });
    api<Music[]>(`/sonidos/buscar?${params}`).then(setFound, () => setFound([]));
  }, [query, kind, library]);
  return (
    <div className="list-section">
      <h2>Buscar e importar</h2>
      <div className="toolbar">
        <input type="search" placeholder="Buscar sonidos" value={query} onChange={(event) => setQuery(event.target.value)} />
        <select value={kind} onChange={(event) => setKind(event.target.value)}>
          <option value="">Música y efectos</option>
          <option value="musica">Música</option>
          <option value="efecto">Efectos</option>
        </select>
      </div>
      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          if (url.trim()) onImport(url.trim(), kind || 'musica');
          setUrl('');
        }}
      >
        <input type="url" placeholder="Enlace de una fuente autorizada" value={url} onChange={(event) => setUrl(event.target.value)} />
        <button type="submit" className="primary">
          Importar
        </button>
      </form>
      {found.map((sound) => (
        <div key={sound.id} className="sound-row">
          <strong>{sound.title}</strong>
          <span className="muted">{[sound.kind === 'efecto' ? 'Efecto' : 'Música', sound.author, sound.license, sound.tags.join(', ')].filter(Boolean).join(' · ')}</span>
          <audio controls preload="none" src={sound.url} />
        </div>
      ))}
    </div>
  );
}

function Moods({ moods, onSave }: { moods: string[]; onSave: (moods: string[]) => void }) {
  const [values, setValues] = useState(moods);
  useEffect(() => setValues(moods), [moods]);
  const changed = values.join('\n') !== moods.join('\n');
  return (
    <div className="list-section">
      <h2>Ánimos</h2>
      <TokenInput values={values} onChange={setValues} placeholder="Agregar ánimo" tone="purple" />
      {changed && (
        <div className="toolbar">
          <button type="button" className="primary" onClick={() => onSave(values)}>
            Guardar ánimos
          </button>
        </div>
      )}
    </div>
  );
}

type Tags = { title: string; mood: string; bpm: number | null; duration: number | null; source: string };

const number = (text: string) => (text.trim() ? Number(text) : null);

function Track({
  track,
  moods,
  onSave,
  onRemove,
}: {
  track: Music;
  moods: string[];
  onSave: (tags: Tags) => void;
  onRemove: () => void;
}) {
  const initial = () => ({
    title: track.title,
    mood: track.mood,
    bpm: track.bpm?.toString() ?? '',
    duration: track.duration?.toString() ?? '',
    source: track.source,
  });
  const [draft, setDraft] = useState(initial);
  useEffect(() => setDraft(initial()), [track]);
  const options = track.mood && !moods.includes(track.mood) ? [...moods, track.mood] : moods;

  function submit(event: FormEvent) {
    event.preventDefault();
    onSave({ ...draft, bpm: number(draft.bpm), duration: number(draft.duration) });
  }

  return (
    <form className="sound-track glass" onSubmit={submit}>
      <audio controls preload="none" src={track.url} />
      <div className="sound-fields">
        <label className="field">
          <span>Título</span>
          <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        </label>
        <label className="field">
          <span>Ánimo</span>
          <select value={draft.mood} onChange={(event) => setDraft({ ...draft, mood: event.target.value })}>
            <option value="">Sin ánimo</option>
            {options.map((mood) => (
              <option key={mood} value={mood}>
                {mood}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>BPM</span>
          <input type="number" min={1} step={1} value={draft.bpm} onChange={(event) => setDraft({ ...draft, bpm: event.target.value })} />
        </label>
        <label className="field">
          <span>Duración (s)</span>
          <input
            type="number"
            min={1}
            step="any"
            value={draft.duration}
            onChange={(event) => setDraft({ ...draft, duration: event.target.value })}
          />
        </label>
        <label className="field sound-source">
          <span>Enlace de origen</span>
          <input
            type="url"
            placeholder="https://pixabay.com/music/…"
            value={draft.source}
            onChange={(event) => setDraft({ ...draft, source: event.target.value })}
          />
        </label>
      </div>
      <div className="toolbar">
        {track.source && (
          <a href={track.source} target="_blank" rel="noreferrer">
            Ver origen
          </a>
        )}
        <div className="spacer" />
        <button type="button" className="destructive" onClick={onRemove}>
          <Icon name="trash" size={14} />
          Borrar
        </button>
        <button type="submit" className="primary">
          Guardar
        </button>
      </div>
    </form>
  );
}
