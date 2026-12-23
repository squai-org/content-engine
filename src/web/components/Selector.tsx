import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../ui.tsx';
import './Selector.css';

type Props<T extends string> = {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
};

/** El Selector del kit: una opción de una lista, con teclado y sin el desplegable del sistema. */
export function Selector<T extends string>({ label, options, value, onChange, disabled }: Props<T>) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const choose = (next: T) => {
    onChange(next);
    close();
  };
  const move = (event: KeyboardEvent, index: number) => {
    const to = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: options.length - 1 }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      (list.current?.children[Math.max(0, Math.min(options.length - 1, to))] as HTMLElement).focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(options[index].value);
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') setOpen(false);
  };

  return (
    <div className="sq-selector" data-open={open || undefined} ref={root}>
      <span className="etiqueta" id={`${id}-label`}>{label}</span>
      <div className="sq-selector-ancla">
        <button
          type="button"
          className="sq-selector-caja"
          ref={button}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-labelledby={`${id}-label ${id}-value`}
          onClick={() => setOpen(!open)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            setOpen(true);
          }}
        >
          <span id={`${id}-value`}>{options.find((option) => option.value === value)?.label}</span>
          <Icon name="down" size={16} />
        </button>
        {open && (
          <ul className="sq-selector-lista" role="listbox" aria-labelledby={`${id}-label`} ref={list}>
            {options.map((option, index) => (
              <li
                key={option.value}
                role="option"
                tabIndex={-1}
                aria-selected={option.value === value}
                onClick={() => choose(option.value)}
                onKeyDown={(event) => move(event, index)}
              >
                <span>{option.label}</span>
                {option.value === value && <Icon name="check" size={16} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
