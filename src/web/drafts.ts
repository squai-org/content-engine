import { useRef, useState } from 'react';
import type { AttachmentUse, AttachmentView, CopyRef, Mention, ModelChoice } from './api.ts';

/**
 * Una pieza o un recurso citado en un borrador, con el título que se muestra mientras se escribe. `name`: cómo lo nombra
 * el texto. `about`: qué es y de quién. Sin `version` se cita la que esté vigente al enviar.
 */
export type DraftReference = { id: string; title: string; kind?: Mention['kind']; version?: number; name?: string; about?: string; link?: string; copy?: CopyRef; slide?: number; second?: number };
/** Un adjunto de un borrador. Un archivo se sube al elegirlo; en un enlace, `name` es la dirección. */
export type DraftAttachment = Pick<AttachmentView, 'id' | 'kind' | 'name' | 'size' | 'use' | 'uses' | 'notice'> & {
  state: 'subiendo' | 'listo' | 'error';
  /** Por qué falló, y si repetir la misma subida puede servir. */
  error?: string;
  retry?: boolean;
};
/** Lo que la persona escribe y aún no envía. `key` identifica el envío: reintentarlo sin cambios no lo duplica. */
export type Draft = { text: string; refs: DraftReference[]; attachments: DraftAttachment[]; key: string; /** El modelo de este mensaje; sin él, el del coordinador. */ choice?: ModelChoice };
type Changes = Partial<Omit<Draft, 'key'>>;

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}0000000`.slice(0, 32);
const empty = (): Draft => ({ text: '', refs: [], attachments: [], key: newKey() });

function read(slot: string): Draft {
  try {
    const saved = JSON.parse(sessionStorage.getItem(slot) ?? 'null') as Draft | null;
    if (typeof saved?.text === 'string' && Array.isArray(saved.refs) && typeof saved.key === 'string') return { ...saved, attachments: saved.attachments ?? [] };
  } catch {}
  return empty();
}

function write(slot: string, draft: Draft): void {
  try {
    if (draft.text || draft.refs.length || draft.attachments.length || draft.choice) sessionStorage.setItem(slot, JSON.stringify(draft));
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
  // Varias subidas pueden terminar entre dos dibujos: cada cambio parte de lo último guardado.
  const current = useRef(draft);
  const save = (next: Draft) => {
    current.current = next;
    write(slot, next);
    setDraft(next);
  };
  return {
    draft,
    change: (changes: Changes | ((draft: Draft) => Changes)) =>
      save({ ...current.current, ...(typeof changes === 'function' ? changes(current.current) : changes), key: newKey() }),
    clear: () => save(empty()),
  };
}
