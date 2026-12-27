import { useEffect, useState } from 'react';
import { BRAND_IN_CHAT, isBrandFile } from '../../server/domain.ts';
import { api, type DiffLine, type FileVersion, inProfile, type VersionOrigin } from '../api.ts';
import { Icon, Modal } from '../ui.tsx';

/** `profile`: el perfil del archivo; sin él, el de squai. */
type Props = { kind: string; name: string; profile?: string; dirty: boolean; onClose: () => void; onRestored: () => void };

const ORIGIN_LABEL: Record<VersionOrigin, string> = {
  actualizacion: 'Actualización',
  archivos: 'Editado en Archivos',
  inicial: 'Archivo inicial',
  semilla: 'Actualización de la semilla',
  aprendizaje: 'Aprendizaje del revisor',
  planner: 'Research del planner',
  informe: 'Informe semanal',
  restauracion: 'Restauración',
  previa: 'Contenido previo al historial',
  migracion: 'Migrado a su perfil',
  copia: 'Copiado de otro perfil',
  plantilla: 'Versión publicada de la plantilla visual',
  skills: 'Activada en la sección Skills',
  marca: 'Cambio de marca',
  memoria: 'Orden de la memoria',
  chat: 'Cambiado en el chat',
};

export function originLabel({ origin, source, update }: FileVersion): string {
  if (update) return origin === 'restauracion' ? `Reversión de actualización ${update}` : `Actualización ${update}`;
  if (!source) return ORIGIN_LABEL[origin] ?? origin;
  return `Copiado de ${source.profile}${source.version ? ` (versión ${source.version})` : ''}`;
}

export function when(iso: string): string {
  return new Date(iso).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Historial de un archivo: sus versiones, la diferencia entre dos y el botón de restaurar. */
export function History({ kind, name, profile, dirty, onClose, onRestored }: Props) {
  const [versions, setVersions] = useState<FileVersion[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [base, setBase] = useState<number | null>(null);
  const [diff, setDiff] = useState<DiffLine[]>([]);
  const [error, setError] = useState('');
  const path = `/files/${kind}/${name}`;
  const at = (suffix: string) => inProfile(`${path}${suffix}`, profile);

  useEffect(() => {
    api<FileVersion[]>(at('/versions'))
      .then((list) => {
        setVersions(list);
        // Por defecto: la versión anterior comparada con la actual.
        setSelected(list[1]?.id ?? list[0]?.id ?? null);
        setBase(list[0]?.id ?? null);
      })
      .catch((failure: Error) => setError(failure.message));
  }, [path, profile]);

  useEffect(() => {
    if (selected === null || base === null) return setDiff([]);
    api<DiffLine[]>(at(`/diff?from=${selected}&to=${base}`))
      .then(setDiff)
      .catch((failure: Error) => setError(failure.message));
  }, [path, profile, selected, base]);

  async function restore() {
    if (selected === null) return;
    const message = dirty
      ? 'Hay cambios sin guardar que se perderán. ¿Restaurar esta versión?'
      : '¿Restaurar esta versión? La actual queda en el historial.';
    if (!window.confirm(message)) return;
    try {
      await api(at(`/versions/${selected}/restore`), 'POST');
      onRestored();
      onClose();
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  const current = versions[0]?.id;
  const chosen = versions.find(version => version.id === selected);
  const changed = diff.some((line) => line.op !== 'same');

  return (
    <Modal onClose={onClose} wide>
      <header className="sheet-head">
        <b>Historial de {name}</b>
        <div className="spacer" />
        {error && <span className="error-text">{error}</span>}
        <button type="button" className="round" aria-label="Cerrar" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </header>
      {versions.length === 0 ? (
        <p className="empty">Este archivo todavía no tiene versiones guardadas.</p>
      ) : (
        <div className="sheet-body columns history">
          <div className="sheet-media history-list">
            {versions.map((version) => (
              <button
                key={version.id}
                type="button"
                className={`list-row${version.id === selected ? ' active' : ''}`}
                onClick={() => setSelected(version.id)}
              >
                <span className="list-main">
                  <b>
                    {when(version.at)}
                    {version.id === current ? ' · actual' : ''}
                  </b>
                  <span className="muted">
                    {originLabel(version)} · {version.deleted ? 'Eliminado' : `${version.size.toLocaleString('es')} bytes`}
                  </span>
                </span>
              </button>
            ))}
          </div>
          <div className="sheet-form">
            <label className="history-compare">
              Comparar con
              <select value={base ?? ''} onChange={(event) => setBase(Number(event.target.value))}>
                {versions.map((version) => (
                  <option key={version.id} value={version.id}>
                    {when(version.at)}
                    {version.id === current ? ' (actual)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {changed ? (
              <pre className="diff">
                {diff.map((line, index) => (
                  <div key={index} className={`diff-${line.op}`}>
                    {line.op === 'add' ? '+ ' : line.op === 'remove' ? '- ' : '  '}
                    {line.text}
                  </div>
                ))}
              </pre>
            ) : (
              <p className="muted note">Las dos versiones son iguales.</p>
            )}
          </div>
        </div>
      )}
      <footer className="sheet-foot">
        <span className="muted note">− solo en la versión elegida · + solo en la comparada</span>
        <div className="spacer" />
        {isBrandFile(kind, name) ? <span className="muted note">{BRAND_IN_CHAT}</span> : <button type="button" className="primary" disabled={!chosen || selected === current || chosen.deleted || !!chosen.encoding} onClick={restore}>
          <Icon name="refresh" size={14} />
          Restaurar esta versión
        </button>}
      </footer>
    </Modal>
  );
}
