import { type SetStateAction, useRef, useState } from 'react';
import { channelId, type CopyText, type Publication } from '../server/domain.ts';
import { api, ApiError, type ItemView } from './api.ts';

export type CopyField = keyof CopyText;
/**
 * Lo que se escribe en un texto de un canal. `base`: la revisión que se veía al empezar. `was`: lo que decía. `keep`: la
 * persona decidió ponerlo sobre algo que no escribió aquí, y eso se conserva como otra versión.
 */
type CopyDraft = { text: string; base: number; was: string; keep?: true };
type Drafts = Partial<Record<CopyField, CopyDraft>>;
/** La base de un borrador que el servidor rechazó: ninguna revisión es anterior. */
const REJECTED = -1;

const slotOf = (item: string, publication: Publication) => `borrador-copy:${item}:${channelId(publication)}`;

/** Dura lo que la pestaña, también al recargar, como los borradores del chat: el de otra ventana no se mezcla. */
function read(slot: string): Drafts {
  try {
    return (JSON.parse(sessionStorage.getItem(slot) ?? '{}') ?? {}) as Drafts;
  } catch {
    return {};
  }
}

function write(slot: string, drafts: Drafts): void {
  try {
    if (Object.keys(drafts).length) sessionStorage.setItem(slot, JSON.stringify(drafts));
    else sessionStorage.removeItem(slot);
  } catch {}
}

/** Si lo escrito partió de algo que ya cambió. Si dice lo mismo que lo guardado, no hay nada que decidir. */
const isStale = (draft: CopyDraft | undefined, field: CopyField, publication: Publication) =>
  !!draft && draft.text !== publication[field] && publication.revision > draft.base;

/** Si en ese canal quedó un borrador que la persona tiene que resolver. */
export const leftBehind = (item: string, publication: Publication): boolean => {
  const drafts = read(slotOf(item, publication));
  return isStale(drafts.copy, 'copy', publication) || isStale(drafts.first_comment, 'first_comment', publication);
};

/**
 * Lo que se escribe en los dos textos de un canal. Se guarda sobre la revisión que se veía al empezar: si cambió, el
 * borrador se queda y la persona decide. Quien lo usa se monta de nuevo al cambiar de canal (`key`).
 */
export function useCopyDrafts(item: string, publication: Publication, onSaved: (item: ItemView) => void, onRejected: () => void) {
  const slot = slotOf(item, publication);
  const [drafts, setDrafts] = useState(() => read(slot));
  const [saving, setSaving] = useState(false);
  const now = useRef({ drafts, publication, onSaved, onRejected });
  now.current = { drafts: now.current.drafts, publication, onSaved, onRejected };
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const put = (next: Drafts) => {
    now.current.drafts = next;
    write(slot, next);
    setDrafts(next);
  };
  const change = (field: CopyField, action: SetStateAction<string | null>) => {
    const { drafts, publication } = now.current;
    const { [field]: draft, ...others } = drafts;
    const text = typeof action === 'function' ? action(draft?.text ?? null) : action;
    if (text === null) return draft && put(others);
    // Mientras diga lo mismo que lo guardado, se parte de lo que se ve.
    const from = draft && draft.text !== publication[field] ? draft : { base: publication.revision, was: publication[field] };
    put({ ...others, [field]: { ...from, text } });
  };

  /** Guarda un texto. De a uno por canal: el segundo parte de como dejó el canal el primero. */
  const save = (field: CopyField): Promise<void> => {
    const run = queue.current.then(async () => {
      const draft = now.current.drafts[field];
      if (!draft) return;
      if (isStale(draft, field, now.current.publication)) throw new Error('Hay un borrador tuyo sin guardar en este canal. Decide qué hacer con él.');
      setSaving(true);
      try {
        const saved = await api<ItemView>(`/items/${item}/publications/${channelId(publication)}`, 'PATCH', { [field]: draft.text, revision: draft.base, keep: draft.keep });
        const written = saved.publications?.find((entry) => channelId(entry) === channelId(publication));
        // Lo que se escriba antes de que React vuelva a dibujar ya parte de lo guardado: si no, chocaría consigo mismo.
        if (written) now.current.publication = written;
        const next: Drafts = {};
        for (const [name, other] of Object.entries(now.current.drafts) as [CopyField, CopyDraft][]) {
          if (name === field && other.text === draft.text) continue;
          // Lo demás que se escribe aquí sigue sobre lo que esta ventana acaba de guardar.
          const follows = written && other.base === draft.base && (name === field || written[name] === other.was);
          next[name] = follows ? { text: other.text, base: written.revision, was: written[name] } : other;
        }
        put(next);
        now.current.onSaved(saved);
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          const { [field]: current = draft } = now.current.drafts;
          put({ ...now.current.drafts, [field]: { ...current, base: REJECTED } });
          now.current.onRejected();
        }
        throw error;
      } finally {
        setSaving(false);
      }
    });
    queue.current = run.catch(() => {});
    return run;
  };

  return {
    /** Lo escrito y cómo cambiarlo, con la forma de `useState`. */
    of: (field: CopyField) => [drafts[field]?.text ?? null, (action: SetStateAction<string | null>) => void change(field, action)] as const,
    /** Lo escrito que no dice lo mismo que lo guardado; null si no hay. */
    pending: (field: CopyField) => (drafts[field] && drafts[field].text !== publication[field] ? drafts[field].text : null),
    /** Mientras se guarda, el aviso de lo que esta ventana escribió puede llegar antes que su respuesta. */
    stale: (field: CopyField) => !saving && isStale(drafts[field], field, publication),
    save,
    /** Lo escrito se guarda sobre lo que hay ahora: es lo que la persona decidió al verlo. */
    reapply(field: CopyField): Promise<void> {
      const { drafts, publication } = now.current;
      const draft = drafts[field];
      if (draft) put({ ...drafts, [field]: { text: draft.text, base: publication.revision, was: publication[field], keep: true } });
      return save(field);
    },
    discard: (field: CopyField) => void change(field, null),
  };
}
