import { useState } from 'react';
import { useNarrow } from './components/PanelLateral.tsx';
import { saveWorkClosed, workClosed } from './preferences.ts';
import { useBoard } from './trabajo.ts';

/** Cómo se dice en la URL que se mira la lista y no un trabajo. */
const LIST = 'lista';

type Ways = {
  /** Lo que espera a la persona también lo abre: en Principal no está en ningún otro lado. */
  waits: boolean;
  onWork: (work: string) => void;
  onCloseWork: () => void;
};

/**
 * El panel del trabajo junto a un chat. Se abre solo la primera vez que hay algo en curso, si caben los dos y la persona no
 * lo cerró antes; en pantallas pequeñas, solo si lo pide. `place` es lo que dice la URL: su id, `lista` o nada.
 */
export function useWorkPanel(profile: string, pulse: string, place: string | undefined, { waits, onWork, onCloseWork }: Ways) {
  const { value: board, error, reload } = useBoard(profile, pulse);
  const narrow = useNarrow();
  const [closed, setClosed] = useState(workClosed);
  const active = board ? board.running.length + board.waiting.length : 0;
  const waiting = waits && board ? board.pending.length + board.proposals.length : 0;
  const [seen, setSeen] = useState(false);
  // Una vez abierto no se cierra solo al terminar: ahí queda lo que se hizo.
  if (active + waiting > 0 && !seen) setSeen(true);
  const open = place !== undefined || (seen && !closed && !narrow);
  /** En pantallas pequeñas el panel tapa el chat: cerrarlo ahí no dice nada de si se quiere al lado. */
  const remember = (value: boolean) => {
    if (narrow) return;
    setClosed(value);
    saveWorkClosed(value);
  };
  const close = () => {
    remember(true);
    if (place !== undefined) onCloseWork();
  };
  const show = (work: string) => {
    remember(false);
    onWork(work);
  };
  const selected = place === undefined || place === LIST ? null : place;
  return {
    /** Cuántos trabajos corren o esperan turno. */
    active,
    /** Cuántas piezas y propuestas esperan a la persona, donde se avisa. */
    waits: waiting,
    open,
    selected,
    toggle: () => (open ? close() : show(LIST)),
    close,
    reload,
    /** Lo que el panel necesita para mostrarse. */
    shown: { board, failure: error, selected, quiet: place === undefined, onSelect: (id: string | null) => show(id ?? LIST), onClose: close },
  };
}
