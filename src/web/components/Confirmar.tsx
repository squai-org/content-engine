import { useState } from 'react';
import { Boton } from './Boton.tsx';
import { Dialogo } from './Dialogo.tsx';

type Props = {
  /** Qué va a pasar. */
  title: string;
  /** Lo que conviene saber antes. */
  detail?: string;
  /** Uno o dos verbos. */
  confirm: string;
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
};

/** Pedir confirmación de algo que no se deshace. Si falla, el diálogo se queda y dice por qué. */
export function Confirmar({ title, detail, confirm, onConfirm, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  async function run() {
    setBusy(true);
    setFailure('');
    try {
      await onConfirm();
      onClose();
    } catch (problem) {
      setFailure((problem as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialogo title={title} onClose={onClose}>
      <form onSubmit={(event) => event.preventDefault()}>
        {detail && <p className="cuerpo">{detail}</p>}
        {failure && (
          <p className="sq-dialogo-error cuerpo" role="alert">
            {failure}
          </p>
        )}
        <div className="sq-dialogo-acciones">
          <Boton tone="texto" onClick={onClose}>
            Cancelar
          </Boton>
          <Boton tone="principal" disabled={busy} onClick={run}>
            {confirm}
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}
