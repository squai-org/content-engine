import { useEffect, useRef } from 'react';
import './Ayuda.css';

const WAIT_MS = 400;
const GAP = 4;

/** Lo que lleva ayuda: un botón con solo su ícono o la etiqueta de un campo (`data-campo`). */
const helped = ({ target }: Event) => (target instanceof Element ? target.closest<HTMLElement>('[data-ayuda]') : null);

/**
 * El Tooltip simple del kit, uno para toda la app: dice el nombre de los botones que solo llevan un ícono y lo que ayuda a
 * llenar un campo (`data-ayuda`). Sale con el cursor, al llegar con el teclado y, en la etiqueta de un campo, al tocarla.
 * Va en la capa superior del navegador, así que ningún panel lo recorta.
 */
export function Ayuda() {
  const tip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const listening = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    /** De quién es la ayuda que se ve. */
    let owner: HTMLElement | null = null;
    /** La etiqueta que se está tocando, y si el toque la cierra. */
    let touched: HTMLElement | null = null;
    let closes = false;
    /** Se llegó con la tecla Tab: con el cursor, un campo toma el foco para escribir en él. */
    let tabbed = false;

    const hide = () => {
      clearTimeout(timer);
      owner = null;
      tip.current?.hidePopover();
    };
    const show = (control: HTMLElement) => {
      const node = tip.current;
      if (!node || !control.isConnected) return;
      node.textContent = control.dataset.ayuda ?? '';
      node.hidePopover();
      node.showPopover();
      owner = control;
      const { left, width, top, bottom } = control.getBoundingClientRect();
      const under = bottom + GAP;
      const over = top - GAP - node.offsetHeight;
      // Debajo de una etiqueta está su campo: ahí va encima, y empieza donde ella.
      const label = control.dataset.campo !== undefined;
      node.style.top = `${(label ? over < GAP : under + node.offsetHeight <= window.innerHeight) ? under : over}px`;
      node.style.left = `${Math.max(GAP, Math.min(label ? left : left + width / 2 - node.offsetWidth / 2, window.innerWidth - node.offsetWidth - GAP))}px`;
    };

    const listen = <K extends keyof DocumentEventMap>(type: K, act: (event: DocumentEventMap[K]) => void, capture = false) =>
      document.addEventListener(type, act, { capture, signal: listening.signal });
    listen('pointerover', (event) => {
      if (event.pointerType === 'touch') return;
      const control = helped(event);
      hide();
      if (control) timer = setTimeout(show, WAIT_MS, control);
    });
    listen(
      'pointerdown',
      (event) => {
        const control = event.pointerType === 'touch' ? helped(event) : null;
        touched = control?.dataset.campo === undefined ? null : control;
        closes = touched !== null && touched === owner;
        tabbed = false;
        hide();
      },
      true,
    );
    listen(
      'click',
      (event) => {
        if (!touched || helped(event) !== touched) return;
        // Sin esto, la etiqueta llevaría al campo y el teclado del teléfono taparía la ayuda.
        event.preventDefault();
        if (!closes) show(touched);
      },
      true,
    );
    listen('focusin', (event) => {
      const button = helped(event);
      if (button) return button.matches(':focus-visible') && show(button);
      const { id } = event.target as Element;
      const label = tabbed && id && document.querySelector<HTMLElement>(`[data-campo="${CSS.escape(id)}"]`);
      if (label) show(label);
    });
    listen('focusout', hide);
    listen('input', hide);
    listen(
      'keydown',
      (event) => {
        tabbed = event.key === 'Tab';
        if (event.key !== 'Escape') return;
        // La ayuda de un campo se cierra sola: la ventana donde está sigue abierta.
        if (owner?.dataset.campo !== undefined) {
          event.preventDefault();
          event.stopPropagation();
        }
        hide();
      },
      true,
    );
    listen('scroll', hide, true);
    return () => {
      clearTimeout(timer);
      listening.abort();
    };
  }, []);
  // Quien no lo ve ya oye el nombre en el botón y la ayuda en el campo: leerlos otra vez sobra.
  return <div ref={tip} className="sq-ayuda nota" popover="manual" aria-hidden="true" />;
}
