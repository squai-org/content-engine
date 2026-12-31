import './Interruptor.css';

type Props = {
  /** Qué se activa, para quien no lo ve: a su lado ya se lee. */
  label: string;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
};

/** Interruptor del kit: lo que cambia se aplica al momento. */
export const Interruptor = ({ label, on, disabled, onChange }: Props) => (
  <button type="button" className="sq-interruptor" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}>
    <i />
  </button>
);
