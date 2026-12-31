import { type Card, FORMAT_LABEL, STATUS_LABEL } from '../api.ts';
import { Boton } from './Boton.tsx';
import { Casilla } from './Casilla.tsx';
import './Plan.css';

type PlanView = NonNullable<Extract<Card, { type: 'encargo' }>['plan']>;
type Idea = PlanView['ideas'][number];
type Props = {
  plan: PlanView;
  chosen: number[];
  onChoose: (numbers: number[]) => void;
  onOpen: (item: string) => void;
};

/** Una idea del plan: se marca para crearla o, si ya es una pieza, se abre. */
function Propuesta({ idea, checked, onCheck, onOpen }: { idea: Idea; checked: boolean; onCheck: (checked: boolean) => void; onOpen: Props['onOpen'] }) {
  const { number, title, format, when, clashes, piece } = idea;
  const name = <strong>{`${number}. ${title}`}</strong>;
  return (
    <li className={piece ? 'sq-plan-idea' : 'sq-plan-idea sq-plan-idea-con-casilla'}>
      {piece ? (
        <p className="sq-plan-titulo cuerpo">{name}</p>
      ) : (
        <Casilla checked={checked} onChange={onCheck}>
          {name}
        </Casilla>
      )}
      <p className="nota">{[FORMAT_LABEL[format], when, piece && STATUS_LABEL[piece.status]].filter(Boolean).join(' · ')}</p>
      {clashes.map((clash) => (
        <p key={clash} className="sq-plan-choque nota">
          {clash}
        </p>
      ))}
      {piece && (
        <Boton tone="texto" aria-label={`Ver detalle de «${piece.title}»`} onClick={() => onOpen(piece.id)}>
          Ver detalle
        </Boton>
      )}
    </li>
  );
}

/** Las ideas de un plan, para elegir. Ninguna es una pieza hasta que la persona la elige. */
export const Ideas = ({ plan: { produces, ideas }, chosen, onChoose, onOpen }: Props) => (
  <>
    <ul className="sq-plan-ideas" aria-label="Ideas del plan">
      {ideas.map((idea) => (
        <Propuesta
          key={idea.number}
          idea={idea}
          checked={chosen.includes(idea.number)}
          onCheck={(checked) => onChoose(checked ? [...chosen, idea.number] : chosen.filter((number) => number !== idea.number))}
          onOpen={onOpen}
        />
      ))}
    </ul>
    {produces && ideas.some(({ piece }) => !piece) && <p className="nota">Al crearlas empiezan a producirse solas. Nada sale sin tu aprobación.</p>}
  </>
);

/** De qué trata cada idea y por qué, y lo que se supuso sin una fuente. */
export const Razones = ({ plan: { free, hypotheses, ideas } }: Pick<Props, 'plan'>) => (
  <>
    {ideas.map(({ number, title, message, reason }) => (message || reason) && (
      <section key={number} className="sq-plan-razon">
        <h3>{`${number}. ${title}`}</h3>
        {message && <p>{message}</p>}
        {reason && <p>{reason}</p>}
      </section>
    ))}
    {free.length > 0 && <p>Horarios preferidos que siguen libres: {free.join('; ')}.</p>}
    {hypotheses.length > 0 && (
      <section className="sq-plan-razon">
        <h3>Hipótesis sin fuente</h3>
        <ul>
          {hypotheses.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </section>
    )}
  </>
);

/** Qué dice el botón que crea las piezas elegidas. */
export const createLabel = (count: number) => (count === 0 ? 'Crear piezas' : count === 1 ? 'Crear 1 pieza' : `Crear ${count} piezas`);
