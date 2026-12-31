import { useCallback, useState } from 'react';
import { api, type AppStatus, DAY_MS, type LogEntry, logLine, type ServerSnapshot, type WorkspaceUpdateInfo } from '../api.ts';
import { useCarga } from '../carga.ts';
import { Ajuste, Grupo } from './Ajuste.tsx';
import './AjustesServidor.css';
import { Boton } from './Boton.tsx';
import { Carga } from './Carga.tsx';
import { Confirmar } from './Confirmar.tsx';
import { Copiar } from './Copiar.tsx';
import { Insignia } from './Insignia.tsx';
import { Mensaje } from './Mensaje.tsx';
import { Selector } from './Selector.tsx';

const GB = 1024 ** 3;
const gb = (bytes: number) => `${(bytes / GB).toLocaleString('es', { maximumFractionDigits: bytes < 10 * GB ? 1 : 0 })} GB`;
const ago = (count: number, one: string, many: string) => `Hace ${count} ${count === 1 ? one : many}`;
function uptime(seconds: number): string {
  if (seconds >= 86400) return ago(Math.floor(seconds / 86400), 'día', 'días');
  if (seconds >= 3600) return ago(Math.floor(seconds / 3600), 'hora', 'horas');
  return ago(Math.max(1, Math.floor(seconds / 60)), 'minuto', 'minutos');
}

/** Si produce, cuánto disco queda y lo que haya que atender. */
function Estado() {
  const load = useCallback(async () => {
    const [server, { paused }] = await Promise.all([api<ServerSnapshot>('/server'), api<AppStatus>('/status')]);
    return { ...server, paused };
  }, []);
  const { value, error, retry } = useCarga(load, 15_000);
  return (
    <>
      {value?.warnings.map((warning) => (
        <Mensaje key={warning} tone={warning === value.paused ? 'error' : 'advertencia'}>
          {warning}
        </Mensaje>
      ))}
      <Grupo title="Estado">
        {value ? (
          <>
            <Ajuste name="Producción">
              <Insignia tone={value.paused ? 'error' : 'exito'}>{value.paused ? 'En pausa' : 'Activa'}</Insignia>
            </Ajuste>
            <Ajuste name="Espacio en disco">
              <span className="cuerpo sq-ajustes-dato">
                {gb(value.disk.total - value.disk.used)} libres de {gb(value.disk.total)}
              </span>
            </Ajuste>
            <Ajuste name="Encendido">
              <span className="cuerpo sq-ajustes-dato">{uptime(value.uptime)}</span>
            </Ajuste>
          </>
        ) : (
          <Carga label="Cargando el estado del servidor" error={error} onRetry={retry} shape="ajustes" />
        )}
      </Grupo>
    </>
  );
}

const LEVELS = [
  { value: '', label: 'Todos los niveles' },
  { value: 'warn', label: 'Avisos' },
  { value: 'error', label: 'Errores' },
];
/** Cuántos días antes de hoy. */
const SINCE = [
  { value: '0', label: 'Hoy' },
  { value: '6', label: 'Últimos 7 días' },
  { value: '29', label: 'Últimos 30 días' },
];
/** Los que da el servidor de una vez: los más recientes. */
const LIMIT = 1000;

/** Los registros se copian para leerlos y buscarlos fuera. */
function Registros() {
  const [level, setLevel] = useState('');
  const [since, setSince] = useState('0');
  const load = useCallback(() => {
    // El día se cuenta en la hora local de quien mira.
    const from = new Date(new Date().setHours(0, 0, 0, 0) - Number(since) * DAY_MS).toISOString();
    return api<LogEntry[]>(`/logs?${new URLSearchParams({ from, limit: String(LIMIT), ...(level && { level }) })}`);
  }, [level, since]);
  const { value, error, retry } = useCarga(load, 15_000);
  const count = value?.length ?? 0;
  const detail = count === LIMIT ? `Los ${LIMIT} más recientes` : count === 1 ? '1 registro' : count ? `${count} registros` : 'No hay registros con estos filtros.';
  return (
    <Grupo title="Registros">
      <Ajuste name="Nivel">
        <Selector label="Nivel" value={level} options={LEVELS} onChange={setLevel} />
      </Ajuste>
      <Ajuste name="Desde">
        <Selector label="Desde" value={since} options={SINCE} onChange={setSince} />
      </Ajuste>
      {value ? (
        <Ajuste name="Copiar registros" detail={detail}>
          <Copiar label="los registros" disabled={!count} text={value.map(logLine).join('\n')} />
        </Ajuste>
      ) : (
        <Carga label="Cargando los registros" error={error} onRetry={retry} shape="ajustes" rows={1} />
      )}
    </Grupo>
  );
}

/** Las que se ven sin pedir más. */
const RECENT = 5;

/** Lo que cada actualización de la app cambió en los documentos, y cómo deshacerla entera. */
function Actualizaciones() {
  const load = useCallback(() => api<WorkspaceUpdateInfo[]>('/workspace-updates'), []);
  const { value: updates, error, retry, reload } = useCarga(load);
  const [all, setAll] = useState(false);
  const [reverting, setReverting] = useState<WorkspaceUpdateInfo | null>(null);
  return (
    <Grupo
      title="Actualizaciones de los documentos"
      aside={
        updates && updates.length > RECENT ? (
          <button type="button" className="sq-ajustes-mas etiqueta" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Ver menos' : 'Ver todas'}
          </button>
        ) : undefined
      }
    >
      {!updates && <Carga label="Cargando las actualizaciones" error={error} onRetry={retry} shape="ajustes" />}
      {updates && !updates.length && <p className="cuerpo sq-ajustes-dato">Todavía no hay actualizaciones de los documentos.</p>}
      {updates?.slice(0, all ? undefined : RECENT).map((update) => (
        <Ajuste
          key={update.number}
          name={update.title}
          detail={!update.reverted && update.manual.length ? `Reemplazó cambios tuyos en ${new Intl.ListFormat('es').format(update.manual)}. Están en su historial.` : undefined}
        >
          {update.reverted ? (
            <span className="cuerpo sq-ajustes-dato">Revertida</span>
          ) : (
            <Boton tone="destructivo" size="pequeno" aria-label={`Revertir la actualización ${update.number}`} onClick={() => setReverting(update)}>
              Revertir
            </Boton>
          )}
        </Ajuste>
      ))}
      {reverting && (
        <Confirmar
          title={`¿Revertir la actualización ${reverting.number}?`}
          detail="Los archivos que cambió vuelven a su estado anterior en todos los perfiles, incluso los que se cambiaron después."
          confirm="Revertir"
          onConfirm={async () => {
            await api(`/workspace-updates/${reverting.number}/revert`, 'POST');
            await reload();
          }}
          onClose={() => setReverting(null)}
        />
      )}
    </Grupo>
  );
}

/** Cómo está el servidor, sus registros y lo que cambió cada actualización. */
export const AjustesServidor = () => (
  <>
    <Estado />
    <Registros />
    <Actualizaciones />
  </>
);
