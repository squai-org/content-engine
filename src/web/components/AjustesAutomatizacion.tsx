import { useCallback, useState } from 'react';
import { api, type Hook, type PlannerProfiles, STATUS_LABEL, WEEKDAYS } from '../api.ts';
import { useCarga } from '../carga.ts';
import { Ajuste, Grupo, useGuardar } from './Ajuste.tsx';
import { Boton } from './Boton.tsx';
import { Carga } from './Carga.tsx';
import { Interruptor } from './Interruptor.tsx';
import { Selector } from './Selector.tsx';
import { SelectorHora } from './SelectorHora.tsx';

const DAYS = WEEKDAYS.map((label, index) => ({ value: String(index), label }));

/** Para qué perfiles se planea: cada uno lo elige en sus ajustes. */
function planned({ profiles, options }: PlannerProfiles): string {
  const names = options.filter(({ id }) => profiles.includes(id)).map(({ name }) => name);
  return names.length ? `Para ${new Intl.ListFormat('es').format(names)}. Se elige en cada perfil.` : 'Ningún perfil con cuentas la tiene activa. Se elige en cada perfil.';
}

/** Lo que se hace solo cada semana o al cambiar una pieza. */
export function AjustesAutomatizacion({ timezone, onChanged }: { timezone: string; onChanged: () => void }) {
  const load = useCallback(async () => {
    const [hooks, agents, planner] = await Promise.all([api<Hook[]>('/hooks'), api<string[]>('/files/agents'), api<PlannerProfiles>('/planner')]);
    return { hooks, planner, agents: agents.map((file) => file.replace(/\.md$/, '')) };
  }, []);
  const { value, error, retry, reload } = useCarga(load);
  const { save, failed } = useGuardar();
  /** La que se acaba de ejecutar a mano, y la que se está pidiendo. */
  const [fired, setFired] = useState('');
  const [firing, setFiring] = useState('');
  if (!value) return <Carga label="Cargando la automatización" error={error} onRetry={retry} shape="ajustes" rows={7} />;

  const { hooks, agents, planner } = value;
  const patch = (row: string, { id }: Hook, body: Partial<Hook>) =>
    save(`${id}/${row}`, async () => {
      await api(`/hooks/${id}`, 'PATCH', body);
      await reload();
      onChanged();
    });
  const fire = async ({ id }: Hook) => {
    setFiring(id);
    await save(
      `${id}/ejecutar`,
      async () => {
        await api(`/hooks/${id}/fire`, 'POST');
        setFired(id);
      },
      true,
    );
    setFiring('');
  };
  const agent = (hook: Hook) => (
    <Selector label={`Agente de ${hook.name}`} value={hook.agent} options={agents.map((name) => ({ value: name, label: name }))} onChange={(name) => patch('agente', hook, { agent: name })} />
  );

  return (
    <>
      {hooks
        .filter(({ trigger }) => trigger === 'weekly')
        .map((hook) => {
          const [name, detail] = hook.action === 'plan' ? ['Planear la semana', planned(planner)] : ['Escribir el informe', 'Resume los resultados de los últimos días.'];
          return (
            <Grupo key={hook.id} title={hook.name}>
              <Ajuste name={name} detail={detail} error={failed(`${hook.id}/activa`)}>
                <Interruptor label={name} on={hook.enabled} onChange={(enabled) => patch('activa', hook, { enabled })} />
              </Ajuste>
              <Ajuste wide name="Día y hora" error={failed(`${hook.id}/cuando`)}>
                <Selector label={`Día de ${hook.name}`} value={String(hook.weekday ?? 0)} options={DAYS} onChange={(day) => patch('cuando', hook, { weekday: Number(day) })} />
                <SelectorHora compact required label={`Hora de ${hook.name}`} zone={timezone} value={hook.time ?? '18:00'} onChange={(time) => time && patch('cuando', hook, { time })} />
              </Ajuste>
              {hook.action !== 'report' && (
                <Ajuste name="Agente" error={failed(`${hook.id}/agente`)}>
                  {agent(hook)}
                </Ajuste>
              )}
              <Ajuste
                name="Ejecutar ahora"
                detail={<span role="status">{fired === hook.id ? 'En marcha. Se ve en Producción.' : 'El resultado se ve en Producción.'}</span>}
                error={failed(`${hook.id}/ejecutar`)}
              >
                <Boton aria-label={`Ejecutar ${hook.name}`} disabled={firing === hook.id} onClick={() => fire(hook)}>
                  Ejecutar
                </Boton>
              </Ajuste>
            </Grupo>
          );
        })}
      <Grupo title="Al cambiar una pieza">
        {hooks
          .filter(({ trigger }) => trigger === 'status')
          .map((hook) => (
            <Ajuste
              key={hook.id}
              wide
              name={hook.name}
              detail={
                hook.status === 'preproduccion'
                  ? 'Cuando termina y no falta material. Apagada, espera tu aprobación.'
                  : `Cuando una pieza pasa a ${STATUS_LABEL[hook.status ?? 'idea'].toLowerCase()}.`
              }
              error={failed(`${hook.id}/agente`) || failed(`${hook.id}/activa`)}
            >
              {agent(hook)}
              <Interruptor label={hook.name} on={hook.enabled} onChange={(enabled) => patch('activa', hook, { enabled })} />
            </Ajuste>
          ))}
      </Grupo>
    </>
  );
}
