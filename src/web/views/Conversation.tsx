import { useEffect, useMemo, useState } from 'react';
import { type AgentRun, api, contextTokens, duration, isBusy, type Job, type JobEvent, jobLabel, tokens, usd } from '../api.ts';
import { Icon, Markdown } from '../ui.tsx';

type Turn =
  | { kind: 'prompt' | 'mensaje' | 'text' | 'thinking' | 'step' | 'error'; event: JobEvent }
  | { kind: 'tool'; event: JobEvent; result: JobEvent | null };

const TOOL: Record<string, { icon: string; verb: string; field: string }> = {
  Read: { icon: 'doc', verb: 'Leyó', field: 'file_path' },
  Glob: { icon: 'search', verb: 'Buscó archivos', field: 'pattern' },
  Grep: { icon: 'search', verb: 'Buscó en los archivos', field: 'pattern' },
  WebSearch: { icon: 'globe', verb: 'Buscó en la web', field: 'query' },
  WebFetch: { icon: 'globe', verb: 'Abrió', field: 'url' },
  Skill: { icon: 'sparkle', verb: 'Usó la skill', field: 'skill' },
};

export function clock(iso: string): string {
  return new Date(iso).toLocaleString('es', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function turns(events: JobEvent[]): Turn[] {
  const list: Turn[] = [];
  for (const event of events) {
    if (event.kind === 'tool') list.push({ kind: 'tool', event, result: null });
    else if (event.kind === 'tool_result') {
      const open = list.findLast((turn) => turn.kind === 'tool' && turn.result === null && (event.call === null || turn.event.call === event.call));
      if (open?.kind === 'tool') open.result = event;
    } else if (event.kind !== 'mensaje-leido') list.push({ kind: event.kind as 'text', event });
  }
  return list;
}

function toolLine(event: JobEvent): { icon: string; text: string } {
  const spec = TOOL[event.name];
  let input: Record<string, unknown> = {};
  try {
    input = JSON.parse(event.body) as Record<string, unknown>;
  } catch {}
  const value = String(input[spec?.field ?? ''] ?? '').replace(/^.*\/workspace\//, '');
  return { icon: spec?.icon ?? 'bolt', text: `${spec?.verb ?? event.name} ${value}`.trim() };
}

function asJson(text: string): string | null {
  const trimmed = text.trim().replace(/^```(?:json)?\n?|\n?```$/g, '');
  if (!trimmed.startsWith('{')) return null;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return null;
  }
}

function Message({ turn }: { turn: Turn }) {
  const { event } = turn;
  if (turn.kind === 'prompt') {
    return (
      <div className="msg user">
        <details>
          <summary>
            <b>Encargo para {event.name}</b>
            <span>{event.body.split('\n')[0]}</span>
          </summary>
          <pre>{event.body}</pre>
        </details>
      </div>
    );
  }
  if (turn.kind === 'mensaje') {
    return (
      <div className="msg user">
        <b>{event.name ? `Sobre ${event.name}` : 'Mensaje para el agente'}</b>
        <p>{event.body}</p>
      </div>
    );
  }
  if (turn.kind === 'tool') {
    const line = toolLine(event);
    const failed = turn.result?.name === 'error';
    return (
      <details className={`msg tool${failed ? ' failed' : ''}`}>
        <summary>
          <Icon name={line.icon} size={14} />
          <span>{line.text}</span>
          {!turn.result && <span className="typing small"><i /><i /><i /></span>}
        </summary>
        {turn.result && <pre>{turn.result.body || 'Sin contenido.'}</pre>}
      </details>
    );
  }
  if (turn.kind === 'thinking') {
    return (
      <details className="msg thinking">
        <summary>Razonamiento</summary>
        <p>{event.body}</p>
      </details>
    );
  }
  if (turn.kind === 'step') {
    return (
      <div className="msg step">
        <b>{event.name}</b>
        {event.body && <span>{event.body}</span>}
      </div>
    );
  }
  if (turn.kind === 'error') {
    return (
      <div className="msg failure">
        <b>{event.name}</b>
        <span>{event.body}</span>
      </div>
    );
  }
  const json = asJson(event.body);
  return (
    <div className="msg assistant">
      {json ? (
        <details>
          <summary>
            <b>Respuesta del agente</b>
          </summary>
          <pre>{json}</pre>
        </details>
      ) : (
        <Markdown source={event.body} />
      )}
    </div>
  );
}

const SESSION: Record<AgentRun['session'], string> = { 'sin-sesion': '', nueva: 'sesión nueva', retomada: 'sesión retomada', rehecha: 'sesión rehecha' };

/** Con qué respondió un agente y, al abrirlo, lo que leyó en cada llamada a Claude. */
function RunDetail({ run }: { run: AgentRun }) {
  const model = run.model ? [run.model, run.requested && run.requested !== run.model && `se pidió ${run.requested}`].filter(Boolean).join(', ') : `${run.requested || 'modelo'} sin confirmar`;
  const facts = [model, run.effort && `esfuerzo ${run.effort}`, run.version && `Claude Code ${run.version}`, SESSION[run.session], duration(run.duration_ms), `${tokens(contextTokens(run.calls))} de contexto`];
  return (
    <details className={`msg tool${run.ok ? '' : ' failed'}`}>
      <summary>
        <Icon name="bolt" size={14} />
        <span>{[`Consumo de ${run.agent}`, ...facts].filter(Boolean).join(' · ')}</span>
      </summary>
      <pre>
        {[
          ...(run.reason ? [run.reason] : []),
          ...(run.recovered ? [`Volvieron ${tokens(run.recovered)} caracteres de lo guardado.`] : []),
          ...(run.retries ? [`Reintentos de Claude: ${run.retries}`] : []),
          ...run.calls.map(({ at_ms, input, cache_read, cache_write, helper }) =>
            `${duration(at_ms)}${helper ? ' · quien ayuda' : ''} · ${tokens(input)} nuevos · ${tokens(cache_read)} de caché · ${tokens(cache_write)} a caché`),
        ].join('\n') || 'Sin llamadas registradas.'}
      </pre>
    </details>
  );
}

/** La ejecución elegida y su conversación, que se actualiza sola mientras sigue en curso. */
export function useConversation(jobId: string | null) {
  const [job, setJob] = useState<Job | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [error, setError] = useState('');
  /** Cambia al reintentar: la ejecución se vuelve a pedir desde el principio. */
  const [round, setRound] = useState(0);

  useEffect(() => {
    setJob(null);
    setEvents([]);
    setRuns([]);
    setError('');
    if (!jobId) return;
    let live = true;
    let last = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = await api<{ job: Job; events: JobEvent[]; runs: AgentRun[] }>(`/jobs/${jobId}?after=${last}`);
        if (!live) return;
        setJob(data.job);
        setRuns(data.runs);
        if (data.events.length) {
          last = data.events[data.events.length - 1].id;
          setEvents((current) => [...current, ...data.events]);
        }
        timer = setTimeout(poll, isBusy(data.job.status) ? 1500 : 6000);
      } catch (failure) {
        if (live) setError((failure as Error).message);
      }
    }
    poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [jobId, round]);

  return { job, events, runs, error, retry: () => setRound((current) => current + 1) };
}

export function Conversation({ job, events, runs }: { job: Job; events: JobEvent[]; runs: AgentRun[] }) {
  const list = useMemo(() => turns(events), [events]);
  const busy = isBusy(job.status);
  return (
    <div className="chat-inner">
      <div className="chat-head">
        <span className="avatar">
          <Icon name="agent" size={18} />
        </span>
        <div>
          <b>{job.agent}</b>
          <span className="muted">
            {jobLabel(job)}
            {job.item_title ? ` · ${job.item_title}` : ''} · intento {Math.max(1, job.attempts)}
          </span>
          {job.cost_usd > 0 && (
            <span className="muted">
              {usd(job.cost_usd)} · {tokens(job.input_tokens)} entrada · {tokens(job.output_tokens)} salida ·{' '}
              {tokens(job.cache_read_tokens)} caché leída · {tokens(job.cache_write_tokens)} caché escrita ·{' '}
              {job.turns} turnos
            </span>
          )}
        </div>
      </div>
      {list.map((turn) => (
        <Message key={turn.event.id} turn={turn} />
      ))}
      {runs.map((run) => (
        <RunDetail key={run.id} run={run} />
      ))}
      {job.status === 'running' && (
        <div className="msg assistant">
          <span className="typing">
            <i />
            <i />
            <i />
          </span>
        </div>
      )}
      {job.status === 'queued' && (
        <div className="msg step">
          <b>En cola</b>
          <span>
            {job.error
              ? `El intento anterior falló: ${job.error}`
              : 'Empieza cuando termine la ejecución anterior.'}
          </span>
        </div>
      )}
      {!list.length && !busy && <p className="empty">Esta ejecución es anterior al registro de conversaciones.</p>}
    </div>
  );
}
