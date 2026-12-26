import { type Card, FORMAT_LABEL, STATUS_LABEL } from '../api.ts';
import { Markdown } from '../ui.tsx';
import { Boton } from './Boton.tsx';
import { Casilla } from './Casilla.tsx';
import './Plan.css';

type PlanView = NonNullable<Extract<Card, { type: 'encargo' }>['plan']>;
type Idea = PlanView['ideas'][number];
type Props = {
  plan: PlanView;
  /** Lo que encontró, en Markdown. */
  summary: string;
  chosen: number[];
  onChoose: (numbers: number[]) => void;
  onOpen: (item: string) => void;
};

/** Una idea del plan: se marca para crearla o, si ya es una pieza, se abre. */
function Propuesta({ idea, checked, onCheck, onOpen }: { idea: Idea; checked: boolean; onCheck: (checked: boolean) => void; onOpen: Props['onOpen'] }) {
  const { number, title, message, format, when, reason, clashes, missing, piece } = idea;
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
      <p className="nota">{[FORMAT_LABEL[format], when].filter(Boolean).join(' · ')}</p>
      {message && <p className="cuerpo">{message}</p>}
      {reason && <p className="nota">{reason}</p>}
      {[...clashes, missing].filter(Boolean).map((clash) => (
        <p key={clash} className="sq-plan-choque nota">
          {clash}
        </p>
      ))}
      {piece && (
        <>
          <p className="nota">Ya es una pieza: {STATUS_LABEL[piece.status].toLowerCase()}.</p>
          <Boton tone="texto" aria-label={`Abrir pieza «${piece.title}»`} onClick={() => onOpen(piece.id)}>
            Abrir pieza
          </Boton>
        </>
      )}
    </li>
  );
}

/** Lo que devolvió una investigación o un plan. Ninguna idea es una pieza hasta que la persona la elige. */
export function Plan({ plan: { period, free, produces, hypotheses, ideas }, summary, chosen, onChoose, onOpen }: Props) {
  return (
    <>
      {period && <p className="nota">{period}</p>}
      <div className="sq-plan-resumen cuerpo">
        <Markdown source={summary} />
      </div>
      {ideas.length > 0 && (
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
      )}
      {free.length > 0 && <p className="nota">Horarios preferidos que siguen libres: {free.join('; ')}.</p>}
      {produces && ideas.some(({ piece }) => !piece) && <p className="nota">Las piezas que crees se empiezan a producir solas, según tus automatizaciones. Nada sale sin tu aprobación.</p>}
      {hypotheses.length > 0 && (
        <section className="sq-plan-supuestos cuerpo">
          <p className="etiqueta">Hipótesis sin fuente</p>
          <ul>
            {hypotheses.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** Qué dice el botón que crea las piezas elegidas. */
export const createLabel = (count: number) => (count === 0 ? 'Crear piezas' : count === 1 ? 'Crear 1 pieza' : `Crear ${count} piezas`);
