import { ACTION_LABEL, NETWORK_LABEL, tokens, usd, type WorkTrace } from '../api.ts';
import { DESTINATION_STATUS } from '../envios.ts';
import { useWorkTrace, WORK_STATUS } from '../trabajo.ts';
import { spent } from '../writing.ts';
import { Acordeon } from './Acordeon.tsx';
import { Boton } from './Boton.tsx';
import { Esqueleto } from './Esqueleto.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import { Mensaje } from './Mensaje.tsx';
import './Seguimiento.css';
import type { OpenPiece } from './Tarjetas.tsx';

type Execution = WorkTrace['executions'][number];
type Attempt = Execution['attempts'][number];
type Answer = Attempt['answers'][number];

const CLOSE: Record<NonNullable<Attempt['close']>, [string, Tono]> = {
  hecho: ['Terminó', 'exito'],
  error: ['Falló', 'error'],
  tope: ['Llegó a su tope', 'advertencia'],
  acceso: ['Sin acceso a Claude', 'error'],
  cancelado: ['Cancelado', 'neutra'],
  reinicio: ['Lo cortó un reinicio', 'advertencia'],
};
const RECORD: Record<Exclude<Attempt['record'], 'completo'>, string> = {
  caducado: 'Su seguimiento ya caducó.',
  'sin-registro': 'No quedó registro de cuándo empezó ni cómo cerró.',
};
const SESSION: Record<Answer['session'], string> = { 'sin-sesion': '', nueva: 'sesión nueva', retomada: 'sesión retomada', rehecha: 'sesión rehecha' };

const time = (ms: number) => spent(Math.round(ms / 1000));
const joined = (parts: (string | false | null)[]) => parts.filter(Boolean).join(' · ');
const amount = (count: number | null, what: string) => (count === null ? `${what}: sin dato` : `${tokens(count)} ${what}`);
const costOf = (cost: number | null) => (cost === null ? 'Gasto desconocido' : `${usd(cost)} estimados`);
const answersText = (count: number) => (count === 1 ? 'De una respuesta no quedó registro.' : `De ${count} respuestas no quedó registro.`);

const Respuesta = ({ answer: { title, assist, model, effort, session, reason, ok, retries, duration_ms, cost_usd, tokens: used, helpers } }: { answer: Answer }) => (
  <li>
    <p className="etiqueta">{joined([title, assist && 'ayuda', !ok && 'no terminó'])}</p>
    <p className="nota">{joined([model || 'Modelo sin dato', effort ? `esfuerzo ${effort}` : 'esfuerzo sin fijar', SESSION[session], time(duration_ms), retries > 0 && `${retries} reintentos de Claude`])}</p>
    <p className="nota">{joined([costOf(cost_usd), amount(used.input, 'tokens leídos'), amount(used.cached, 'de caché'), amount(used.output, 'escritos')])}</p>
    {reason && <p className="nota">{reason}</p>}
    {helpers.map((helper) => (
      <p key={helper.id} className="nota">{`${helper.title}: ${helper.calls === 1 ? '1 llamada' : `${helper.calls} llamadas`}, ${tokens(helper.read)} tokens leídos.${cost_usd === null ? '' : ' Ya está en el gasto de arriba.'}`}</p>
    ))}
  </li>
);

function Intento({ attempt: { attempt, record, waited_ms, worked_ms, close, missing, answers }, running }: { attempt: Attempt; running: boolean }) {
  const [word, tone] = close ? CLOSE[close] : running ? WORK_STATUS['en-curso'] : ['Cierre sin dato', 'neutra' as const];
  const name = attempt === null ? 'Intento sin identificar' : `Intento ${attempt}`;
  return (
    <section className="sq-seguimiento-intento" aria-label={name}>
      <p className="sq-seguimiento-titulo"><span className="etiqueta">{name}</span><Insignia tone={tone}>{word}</Insignia></p>
      {record === 'completo'
        ? <p className="nota">{joined([waited_ms !== null && `Esperó ${time(waited_ms)}`, worked_ms !== null ? `trabajó ${time(worked_ms)}` : !running && 'no se sabe cuánto trabajó'])}</p>
        : <p className="nota">{RECORD[record]}</p>}
      {missing > 0 && <p className="nota">{answersText(missing)}</p>}
      {answers.length > 0 && <ul>{answers.map((answer) => <Respuesta key={answer.id} answer={answer} />)}</ul>}
    </section>
  );
}

/** `name`: qué ejecución es, con su puesto si hubo varias: un encargo que se reintenta corre en otra. */
const Ejecucion = ({ name, execution: { status, cost_usd, attempts } }: { name: string; execution: Execution }) => (
  <section className="sq-seguimiento-ejecucion" aria-label={name}>
    <p className="etiqueta">{joined([name, status && WORK_STATUS[status][0], costOf(cost_usd)])}</p>
    {!status && <p className="nota">La ejecución ya se borró. Queda su seguimiento.</p>}
    {attempts.map((attempt, index) => <Intento key={attempt.attempt ?? 'sin'} attempt={attempt} running={status === 'en-curso' && index === attempts.length - 1} />)}
  </section>
);

type Props = { profile: string; id: string; active: boolean; pulse: string; onPiece: OpenPiece; onThread: (thread: string, message?: number) => void };

function Traza({ profile, id, active, pulse, onPiece, onThread }: Props) {
  const { value: trace, error } = useWorkTrace(profile, id, active, pulse);
  if (!trace) return error ? <Mensaje tone="error">{error}</Mensaje> : <Esqueleto label="Cargando el seguimiento" rows={2} />;
  const { origin, executions, total, result, related, expired } = trace;
  return (
    <div className="sq-seguimiento">
      {executions.length > 0 && <p className="cuerpo">{`${total.cost_usd === null ? 'No se sabe cuánto gastó.' : `Gasto estimado: ${usd(total.cost_usd)}.`}${total.complete || total.cost_usd === null ? '' : ' Falta información: pudo ser más.'}`}</p>}
      {!executions.length && <p className="cuerpo">{expired ? 'Su seguimiento ya caducó: se guarda 30 días.' : 'Aún no se ha trabajado en esto.'}</p>}
      {executions.map((execution, index) => (
        <Ejecucion key={execution.job_id} name={`${ACTION_LABEL[execution.kind]}${executions.length > 1 ? ` (${index + 1} de ${executions.length})` : ''}`} execution={execution} />
      ))}
      {result && <p className="cuerpo">{`Entregó «${result.title}»${result.copy ? `, versión ${result.copy.number} del texto en ${NETWORK_LABEL[result.copy.network]}` : ''}.`}</p>}
      {related && (
        <section className="sq-seguimiento-pieza" aria-label="La pieza hoy">
          <p className="etiqueta">La pieza hoy</p>
          <p className="nota">{joined([
            related.versions.length > 0 ? `Versiones: ${related.versions.join(', ')}` : 'Sin versiones',
            related.proposals.length > 0 && `${related.proposals.length} ${related.proposals.length === 1 ? 'propuesta' : 'propuestas'} en el chat`,
          ])}</p>
          {related.publications.map(({ profile_id, network, status }) => <p key={`${profile_id}-${network}`} className="nota">{`${NETWORK_LABEL[network]}: ${DESTINATION_STATUS[status][0].toLowerCase()}`}</p>)}
        </section>
      )}
      {(origin || result) && (
        <div className="sq-seguimiento-enlaces">
          {origin && <Boton onClick={() => onThread(origin.conversation_id, origin.message_id)}>Ver dónde se pidió</Boton>}
          {result && <Boton onClick={() => onPiece(result.item_id, result.copy)}>Abrir lo que entregó</Boton>}
        </div>
      )}
    </div>
  );
}

/** Con qué se hizo un trabajo: intentos, quién ayudó y cuánto gastó. Se pide al abrirlo. */
export const Seguimiento = (props: Props) => <Acordeon title="Seguimiento"><Traza {...props} /></Acordeon>;
