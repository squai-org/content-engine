import { useEffect, useState } from 'react';
import { api, type FileLink, type Profile } from '../api.ts';
import { Consulta, type ConsultaView } from '../components/Consulta.tsx';
import { Selector } from '../components/Selector.tsx';

/** La Biblioteca General: lo que comparten todos los perfiles. */
export const GENERAL = 'general';

type Props = {
  /** `general` o el id de un perfil. */
  scope: string;
  onScope: (scope: string) => void;
  /** Abre el chat con esta petición escrita. */
  onAsk: (text: string) => void;
  /** El archivo con que se abre, si se llegó desde un enlace a él. */
  file?: FileLink;
};

/** La Biblioteca de un perfil, o la General. Todo se consulta aquí y se cambia en el chat. */
export function Library({ scope, onScope, onAsk, file }: Props) {
  const [loaded, setLoaded] = useState<Profile[] | null>(null);
  const profiles = loaded ?? [];
  useEffect(() => {
    api<Profile[]>('/profiles').then(setLoaded).catch(() => setLoaded([]));
  }, []);

  const general = scope === GENERAL;
  const profile = profiles.find(row => row.id === scope);
  // El ámbito llega en la URL: puede ser el de un perfil que no existe.
  const missing = !general && profiles.length > 0 && !profile;
  const owner = general ? 'General' : (profile?.name ?? scope);
  const [view, setView] = useState<ConsultaView>('todo');

  return (
    <section className="view library">
      <header className="toolbar library-head">
        <h1 className="title">Biblioteca</h1>
        <div className="library-scope">
          <span className="muted">Ámbito</span>
          <Selector
            label="Ámbito de la Biblioteca"
            value={scope}
            options={loaded && [
              { value: GENERAL, label: 'General' },
              ...loaded.map(row => ({ value: row.id, label: row.name })),
              // Un ámbito sin perfil se sigue mostrando, para que se vea cuál pide la URL.
              ...(general || profile ? [] : [{ value: scope, label: scope }]),
            ]}
            onChange={onScope}
          />
        </div>
        <span className="muted">
          {general ? 'Lo que comparten todos los perfiles.' : `Lo propio de ${owner}, junto a lo general marcado como tal.`}
        </span>
      </header>
      {missing ? <p className="error-text">No existe ese perfil.</p> : <Consulta key={scope} scope={scope} name={owner} view={view} onView={setView} onAsk={onAsk} file={file} />}
    </section>
  );
}
