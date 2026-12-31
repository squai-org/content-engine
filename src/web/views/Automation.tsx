import { useCallback, useRef, useState } from 'react';
import { useCarga } from '../carga.ts';
import { Carga } from '../components/Carga.tsx';
import { Planificacion } from '../components/Planificacion.tsx';
import { Selector } from '../components/Selector.tsx';
import { SelectorHora } from '../components/SelectorHora.tsx';
import { ACTION_LABEL, type AppStatus, api, type Hook, type PlannerProfiles, STATUS_LABEL, WEEKDAYS } from '../api.ts';
import { Icon } from '../ui.tsx';

type Props = { status: AppStatus; onSaved: () => void };

export function Automation({ status, onSaved }: Props) {
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const flash = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async () => {
    const [hookList, agentList, plannerProfiles] = await Promise.all([
      api<Hook[]>('/hooks'),
      api<string[]>('/files/agents'),
      api<PlannerProfiles>('/planner'),
    ]);
    return { hooks: hookList, planner: plannerProfiles, agents: agentList.map((name) => name.replace(/\.md$/, '')) };
  }, []);

  const { value, error: loadError, reload, retry, set } = useCarga(load);
  const hooks = value?.hooks ?? [];
  const agents = value?.agents ?? [];
  const planner = value?.planner;

  async function persist(action: () => Promise<unknown>, label: string) {
    setError('');
    try {
      await action();
      setSaved(label);
      clearTimeout(flash.current);
      flash.current = setTimeout(() => setSaved(''), 1800);
      onSaved();
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  const patch = (id: string, body: Partial<Hook>) =>
    persist(() => api(`/hooks/${id}`, 'PATCH', body).then(reload), 'Guardado');

  function togglePlanner(id: string, on: boolean) {
    if (!planner) return;
    const profiles = on ? [...planner.profiles, id] : planner.profiles.filter((other) => other !== id);
    persist(
      () => api<PlannerProfiles>('/planner', 'PUT', { profiles }).then((next) => set((now) => ({ ...now, planner: next }))),
      'Perfiles del planner guardados',
    );
  }

  // Solo se ofrecen los perfiles activos: la planificación de cada uno elegido va debajo.
  const selected = planner ? planner.profiles.flatMap((id) => planner.options.find((option) => option.id === id) ?? []) : [];

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">Automatización</h1>
        <div className="spacer" />
        {error && <span className="error-text">{error}</span>}
        {saved && (
          <span className="saved">
            <Icon name="check" size={14} />
            {saved}
          </span>
        )}
      </header>
      <div className="scroll">
        {!value ? (
          <Carga label="Cargando la automatización" error={loadError} onRetry={retry} shape="lista" rows={5} />
        ) : (
          <>
            <div className="list-section">
              <h2>Agentes automáticos</h2>
              <div className="list">
                {hooks.map((hook) => (
                  <div key={hook.id} className="list-row static">
                    <span className="list-main">
                      <b>{hook.name}</b>
                      <span className="muted">
                        {hook.trigger === 'weekly'
                          ? `Cada semana → ${ACTION_LABEL[hook.action]}`
                          : hook.status === 'preproduccion'
                            ? 'Cuando termina la preproducción de una pieza que no necesita material → la aprueba y la produce. Apagada, espera tu aprobación.'
                            : `Cuando una pieza pasa a ${STATUS_LABEL[hook.status ?? 'idea']} → ${ACTION_LABEL[hook.action]}`}
                      </span>
                    </span>
                    {hook.trigger === 'weekly' && (
                      <>
                        <Selector
                          label={`Día de ${hook.name}`}
                          value={String(hook.weekday ?? 0)}
                          options={WEEKDAYS.map((name, index) => ({ value: String(index), label: name }))}
                          onChange={(day) => patch(hook.id, { weekday: Number(day) })}
                        />
                        <SelectorHora
                          compact
                          required
                          label={`Hora de ${hook.name}`}
                          zone={status.timezone}
                          value={hook.time ?? '18:00'}
                          onChange={(time) => time && patch(hook.id, { time })}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            persist(() => api(`/hooks/${hook.id}/fire`, 'POST'), 'En marcha. Se ve en Producción.')
                          }
                        >
                          <Icon name="play" size={12} />
                          Ejecutar ahora
                        </button>
                      </>
                    )}
                    {hook.action !== 'report' && (
                      <Selector
                        label={`Agente de ${hook.name}`}
                        value={hook.agent}
                        options={agents.map((agent) => ({ value: agent, label: agent }))}
                        onChange={(agent) => patch(hook.id, { agent })}
                      />
                    )}
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={hook.enabled}
                        onChange={(event) => patch(hook.id, { enabled: event.target.checked })}
                      />
                      <span />
                    </label>
                  </div>
                ))}
              </div>
              <p className="muted note">Zona horaria: {status.timezone}</p>
            </div>

            {planner && (
              <div className="list-section">
                <h2>Perfiles del planner</h2>
                <div className="list">
                  {planner.options.map((profile) => {
                    const on = planner.profiles.includes(profile.id);
                    return (
                      <div key={profile.id} className="list-row static">
                        <span className="list-main">
                          <b>{profile.name}</b>
                          <span className="muted">
                            {profile.type === 'empresa' ? 'Empresa' : 'Persona'}: su research semanal, su cantidad y sus horarios
                          </span>
                        </span>
                        <label
                          className="switch"
                          title={on && planner.profiles.length === 1 ? 'El planner necesita al menos un perfil.' : undefined}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            aria-label={`Planificar ${profile.name}`}
                            disabled={on && planner.profiles.length === 1}
                            onChange={(event) => togglePlanner(profile.id, event.target.checked)}
                          />
                          <span />
                        </label>
                      </div>
                    );
                  })}
                  {!planner.options.length && <p className="muted note">Ningún perfil activo: conecta un canal en Perfiles.</p>}
                </div>
              </div>
            )}

            {selected.map((profile) => (
              <div key={profile.id} className="list-section">
                <h2>Planner de {profile.name}</h2>
                <Planificacion profile={profile} timezone={status.timezone} onSaved={onSaved} />
              </div>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
