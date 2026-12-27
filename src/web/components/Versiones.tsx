import { diffLines } from '../../server/domain.ts';
import { Selector } from './Selector.tsx';
import './Versiones.css';

/** Una versión de lo que sea que se revise: su número y cómo se nombra en la lista. */
export type Version = { number: number; label: string };

type Props = {
  versions: Version[];
  shown: number;
  onShow: (number: number) => void;
  /** Con cuál se compara; null si no se compara. */
  against: number | null;
  onAgainst: (number: number | null) => void;
  /** De qué son las versiones, si no son del texto. */
  label?: string;
  againstLabel?: string;
};

/** Elegir qué versión se mira y con cuál se compara. Mirar no cambia nada. Con una sola versión no hay qué elegir. */
export function Versiones({ versions, shown, onShow, against, onAgainst, label = 'Versión', againstLabel = 'Comparar con' }: Props) {
  if (versions.length < 2) return null;
  const options = versions.map(({ number, label }) => ({ value: String(number), label })).reverse();
  return (
    <div className="sq-versiones">
      <Selector label={label} value={String(shown)} options={options} onChange={(value) => onShow(Number(value))} />
      <Selector
        label={againstLabel}
        value={String(against ?? '')}
        options={[{ value: '', label: 'Sin comparar' }, ...options.filter(({ value }) => value !== String(shown)).map(({ value }) => ({ value, label: `Frente a la versión ${value}` }))]}
        onChange={(value) => onAgainst(value ? Number(value) : null)}
      />
    </div>
  );
}

/** Qué cambia de un texto a otro, línea a línea. El signo lo dice sin depender del color. */
export function Comparacion({ before, after }: { before: string; after: string }) {
  const lines = diffLines(before, after);
  if (lines.every(({ op }) => op === 'same')) return <p className="cuerpo">Los dos textos son iguales.</p>;
  return (
    <div className="sq-comparacion cuerpo">
      {lines.map(({ op, text }, index) => {
        const key = `${index}-${op}`;
        if (op === 'same') return <p key={key}>{text}</p>;
        const Line = op === 'add' ? 'ins' : 'del';
        return (
          <Line key={key} className={`sq-comparacion-${op}`}>
            <span aria-hidden="true">{op === 'add' ? '+' : '−'}</span>
            <span className="sq-chat-oculto">{op === 'add' ? 'Entra: ' : 'Sale: '}</span>
            {text}
          </Line>
        );
      })}
    </div>
  );
}
