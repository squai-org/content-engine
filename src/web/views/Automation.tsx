import { useCallback, useEffect, useRef, useState } from 'react';
import { ACTION_LABEL, type AppStatus, api, type Hook, SQUAI, STATUS_LABEL, WEEKDAYS } from '../api.ts';
import { Icon } from '../ui.tsx';
import { ProfileTaxonomy } from './ProfileTaxonomy.tsx';

type Props = { status: AppStatus; onSaved: () => void };

export function Automation({ status, onSaved }: Props) {
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [agents, setAgents] = useState<string[]>([]);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const flash = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async () => {
    const [hookList, agentList] = await Promise.all([
      api<Hook[]>('/hooks'),
      api<string[]>('/files/agents'),
    ]);
    setHooks(hookList);
    setAgents(agentList.map((name) => name.replace(/\.md$/, '')));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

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
    persist(() => api(`/hooks/${id}`, 'PATCH', body).then(load), 'Guardado');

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
        <div className="list-section">
          <h2>Agentes automáticos</h2>
          <div className="list">
            {hooks.map((hook) => (
              <div key={hook.id} className="list-row static">
                <span className="list-main">
                  <b>{hook.name}</b>
                  <span className="muted">
                    {hook.trigger === 'weekly'
                      ? 'Cada semana'
                      : `Cuando una pieza pasa a ${STATUS_LABEL[hook.status ?? 'idea']}`}{' '}
                    → {ACTION_LABEL[hook.action]}
                  </span>
                </span>
                {hook.trigger === 'weekly' && (
                  <>
                    <select
                      value={hook.weekday ?? 0}
                      onChange={(event) => patch(hook.id, { weekday: Number(event.target.value) })}
                    >
                      {WEEKDAYS.map((name, index) => (
                        <option key={name} value={index}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="time"
                      value={hook.time ?? '18:00'}
                      onChange={(event) => event.target.value && patch(hook.id, { time: event.target.value })}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        persist(() => api(`/hooks/${hook.id}/fire`, 'POST'), 'En cola. Míralo en la Cola')
                      }
                    >
                      <Icon name="play" size={12} />
                      Ejecutar ahora
                    </button>
                  </>
                )}
                {hook.action !== 'report' && (
                  <select
                    value={hook.agent}
                    aria-label="Agente"
                    onChange={(event) => patch(hook.id, { agent: event.target.value })}
                  >
                    {agents.map((agent) => (
                      <option key={agent} value={agent}>
                        {agent}
                      </option>
                    ))}
                  </select>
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

        <ProfileTaxonomy profile={SQUAI} onSaved={onSaved} />
      </div>
    </section>
  );
}
