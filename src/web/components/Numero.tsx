import './Numero.css';

/** Cuántas tareas esperan a la persona. Con ninguna no se ve. */
export function Numero({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className="sq-numero">
      <span aria-hidden="true">{count}</span>
      <span className="sq-chat-oculto">{count === 1 ? ', 1 te espera' : `, ${count} te esperan`}</span>
    </span>
  );
}
