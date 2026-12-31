import { Icono, type IconoName } from './Icono.tsx';
import './Segmentado.css';

type Props<Value extends string> = {
  /** Qué se cambia, para quien no lo ve. */
  label: string;
  value: Value;
  /** Con ícono se ve solo él, y su nombre queda en el Tooltip. */
  options: { value: Value; label: string; icon?: IconoName }[];
  onChange: (value: Value) => void;
};

/** Control segmentado del kit (`Pestanas`): de dos a cinco vistas de lo mismo. */
export const Segmentado = <Value extends string>({ label, value, options, onChange }: Props<Value>) => (
  <div className="sq-segmentado" role="group" aria-label={label}>
    {options.map(({ value: option, label: name, icon }) => (
      <button
        key={option}
        type="button"
        className="sq-segmento"
        aria-pressed={option === value}
        aria-label={icon && name}
        data-ayuda={icon && name}
        onClick={() => onChange(option)}
      >
        {icon ? <Icono name={icon} /> : name}
      </button>
    ))}
  </div>
);
