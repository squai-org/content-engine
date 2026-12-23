import { useState } from 'react';

/** Una pieza citada en un borrador, con el título que se muestra mientras se escribe. */
export type DraftReference = { id: string; title: string };
/** Lo que la persona escribe y aún no envía. `key` identifica el envío: reintentarlo sin cambios no lo duplica. */
export type Draft = { text: string; refs: DraftReference[]; key: string };

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}0000000`.slice(0, 32);
const empty = (): Draft => ({ text: '', refs: [], key: newKey() });

function read(slot: string): Draft {
  try {
    const saved = JSON.parse(sessionStorage.getItem(slot) ?? 'null') as Draft | null;
    if (typeof saved?.text === 'string' && Array.isArray(saved.refs) && typeof saved.key === 'string') return saved;
  } catch {}
  return empty();
}

function write(slot: string, draft: Draft): void {
  try {
    if (draft.text || draft.refs.length) sessionStorage.setItem(slot, JSON.stringify(draft));
    else sessionStorage.removeItem(slot);
  } catch {}
}

const slotOf = (profile: string, thread = 'nuevo') => `borrador:${profile}:${thread}`;

/** Deja una petición escrita en el chat nuevo de un perfil, tras lo que ya hubiera sin enviar. La persona decide si la envía. */
export function proposeDraft(profile: string, text: string): void {
  const slot = slotOf(profile);
  const draft = read(slot);
  if (draft.text.includes(text)) return;
  write(slot, { ...draft, text: [draft.text, text].filter(Boolean).join('\n'), key: newKey() });
}

/**
 * El borrador de un perfil e hilo: cambiar de perfil no lo traslada. Dura lo que la pestaña, también al recargar. Quien lo
 * usa se monta de nuevo al cambiar de perfil o de hilo (`key`).
 */
export function useDraft(profile: string, thread?: string) {
  const slot = slotOf(profile, thread);
  const [draft, setDraft] = useState(() => read(slot));
  const save = (next: Draft) => {
    write(slot, next);
    setDraft(next);
  };
  return {
    draft,
    change: (changes: Partial<Pick<Draft, 'text' | 'refs'>>) => save({ ...draft, ...changes, key: newKey() }),
    clear: () => save(empty()),
  };
}
