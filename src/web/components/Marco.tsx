import { type ReactNode, useLayoutEffect, useRef } from 'react';

type Props = {
  /** Cómo se nombra la tarjeta para quien no la ve. */
  label: string;
  className: string;
  children: ReactNode;
};

/**
 * La caja de una tarjeta del hilo. Es la misma mientras cambia lo de adentro: de «Por confirmar» pasa a «En curso» y después
 * al resultado sin que se quite y se ponga otra. Si el botón que tenía el foco ya no está, el foco queda en la tarjeta.
 */
export function Marco({ label, className, children }: Props) {
  const box = useRef<HTMLElement>(null);
  const held = useRef(false);
  useLayoutEffect(() => {
    if (held.current && document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  });
  return (
    <section
      ref={box}
      className={className}
      aria-label={label}
      tabIndex={-1}
      onFocus={() => {
        held.current = true;
      }}
      onBlur={({ target }) => {
        // Un botón que se apaga mientras se guarda suelta el foco sin que la persona se haya ido.
        held.current = target instanceof HTMLButtonElement && target.disabled;
      }}
    >
      {children}
    </section>
  );
}
