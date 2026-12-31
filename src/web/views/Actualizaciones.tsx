import { useCallback, useEffect, useState } from 'react';
import { api, type WorkspaceUpdateInfo } from '../api.ts';
import { Boton } from '../components/Boton.tsx';
import { Carga } from '../components/Carga.tsx';
import { Confirmar } from '../components/Confirmar.tsx';

/** Lo que cada actualización de la app cambió en los documentos, y cómo deshacerla entera. */
export function Actualizaciones() {
  const [updates, setUpdates] = useState<WorkspaceUpdateInfo[] | null>(null);
  const [error, setError] = useState('');
  const [reverting, setReverting] = useState<WorkspaceUpdateInfo | null>(null);
  const load = useCallback(() => api<WorkspaceUpdateInfo[]>('/workspace-updates').then(setUpdates), []);
  const read = useCallback(() => {
    setError('');
    load().catch((failure: Error) => setError(failure.message));
  }, [load]);
  useEffect(read, [read]);

  if (!updates)
    return (
      <div className="scroll">
        <Carga label="Cargando las actualizaciones" error={error} onRetry={read} shape="lista" />
      </div>
    );
  if (!updates.length) return <p className="empty">Todavía no hay actualizaciones de los documentos.</p>;
  return (
    <div className="scroll">
      <div className="list-section">
        <h2>Actualizaciones de los documentos</h2>
        <div className="list">
          {updates.map((update) => (
            <div key={update.number} className="list-row static">
              <span className="list-main">
                <b>{update.number} · {update.title}</b>
                {!update.reverted && update.manual.map((path) => (
                  <span key={path} className="muted">Reemplazó cambios tuyos en {path}. Están en su historial.</span>
                ))}
              </span>
              {update.reverted ? (
                <span className="muted">Revertida</span>
              ) : (
                <Boton tone="destructivo" size="pequeno" aria-label={`Revertir la actualización ${update.number}`} onClick={() => setReverting(update)}>
                  Revertir
                </Boton>
              )}
            </div>
          ))}
        </div>
      </div>
      {reverting && (
        <Confirmar
          title={`¿Revertir la actualización ${reverting.number}?`}
          detail="Los archivos que cambió vuelven a su estado anterior en todos los perfiles, incluso los que se cambiaron después."
          confirm="Revertir"
          onConfirm={async () => {
            await api(`/workspace-updates/${reverting.number}/revert`, 'POST');
            await load();
          }}
          onClose={() => setReverting(null)}
        />
      )}
    </div>
  );
}
