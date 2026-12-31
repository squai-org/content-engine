import './Segmentado.css';

type Props<Value extends string> = {
  /** Qué se cambia, para quien no lo ve. */
  label: string;
  value: Value;
  options: { value: Value; label: string }[];
  onChange: (value: Value) => void;
};

/** Control segmentado del kit (`Pestanas`): de dos a cinco vistas de lo mismo. */
export const Segmentado = <Value extends string>({ label, value, options, onChange }: Props<Value>) => (
  <div className="sq-segmentado" role="group" aria-label={label}>
    {options.map((option) => (
      <button key={option.value} type="button" className="sq-segmento" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
        {option.label}
      </button>
    ))}
  </div>
);
