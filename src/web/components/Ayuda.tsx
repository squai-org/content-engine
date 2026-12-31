import { useEffect, useRef } from 'react';
import './Ayuda.css';

const WAIT_MS = 400;
const GAP = 4;

/**
 * El Tooltip simple del kit, uno para toda la app: dice el nombre de los botones que solo llevan un ícono (`data-ayuda`).
 * Va en la capa superior del navegador, así que ningún panel lo recorta.
 */
export function Ayuda() {
  const tip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const hide = () => {
      clearTimeout(timer);
      tip.current?.hidePopover();
    };
    const show = (button: HTMLElement) => {
      const node = tip.current;
      if (!node || !button.isConnected) return;
      node.textContent = button.dataset.ayuda ?? '';
      node.hidePopover();
      node.showPopover();
      const { left, width, top, bottom } = button.getBoundingClientRect();
      const under = bottom + GAP + node.offsetHeight <= window.innerHeight;
      node.style.top = `${under ? bottom + GAP : top - GAP - node.offsetHeight}px`;
      node.style.left = `${Math.max(GAP, Math.min(left + width / 2 - node.offsetWidth / 2, window.innerWidth - node.offsetWidth - GAP))}px`;
    };
    const named = ({ target }: Event) => (target instanceof Element ? target.closest<HTMLElement>('[data-ayuda]') : null);
    const over = (event: PointerEvent) => {
      const button = event.pointerType === 'touch' ? null : named(event);
      hide();
      if (button) timer = setTimeout(show, WAIT_MS, button);
    };
    const focus = (event: Event) => {
      const button = named(event);
      if (button?.matches(':focus-visible')) show(button);
    };
    const key = ({ key }: KeyboardEvent) => key === 'Escape' && hide();
    document.addEventListener('pointerover', over);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', key, true);
    document.addEventListener('scroll', hide, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerdown', hide);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('scroll', hide, true);
    };
  }, []);
  // El botón ya lleva su nombre: leerlo otra vez sobra.
  return <div ref={tip} className="sq-ayuda nota" popover="manual" aria-hidden="true" />;
}
