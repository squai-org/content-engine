import { type FormEvent, type KeyboardEvent, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { api, FORMAT_LABEL, instant, type Mention, RESOURCE_LABEL, STATUS_LABEL } from '../api.ts';
import type { Draft, DraftReference, useDraft } from '../drafts.ts';
import { Icono } from './Icono.tsx';
import { fit } from './Selector.tsx';
import './Menciones.css';

/** Lo que admite un mensaje. */
export const MAX_REFS = 10;
const TYPING_MS = 150;
/** Con más texto detrás de la arroba ya no se está buscando un nombre. Un enlace también cabe. */
const MAX_QUERY = 200;
const MAX_NAME = 120;
const EXACT = /^(?:https?:\/\/\S+|(?:pieza:)?[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}(?:-v\d+)?|recurso:[\da-f-]+-v\d+)$/i;

const search = (profile: string, query: string, signal?: AbortSignal) =>
  api<Mention[]>(`/profiles/${profile}/mentions?q=${encodeURIComponent(query)}`, 'GET', undefined, signal);

const typeOf = ({ kind, type }: Mention) => (kind === 'pieza' ? FORMAT_LABEL[type as keyof typeof FORMAT_LABEL] : `Recurso, ${RESOURCE_LABEL[type as keyof typeof RESOURCE_LABEL].toLowerCase()}`);
const versionOf = (version: number) => (version ? `Versión ${version}` : 'Sin producir');
const day = (at: string) => (at ? new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(at)).replace(/\s/g, '\u00a0') : '');
/** De una publicación concreta se dice dónde salió. */
const siteOf = ({ link }: Pick<Mention, 'link'>) => (link ? new URL(link).hostname.replace(/^www\./, '') : '');
const aboutOf = (mention: Mention) => [typeOf(mention), mention.owner, siteOf(mention)].filter(Boolean).join(' · ');
const detailOf = (mention: Mention) => [aboutOf(mention), !mention.link && versionOf(mention.version), mention.status && STATUS_LABEL[mention.status], day(mention.at)].filter(Boolean).join(' · ');

type Identity = Pick<DraftReference, 'id' | 'version' | 'link'>;
/** Dos versiones de una pieza son dos citas, y sus publicaciones también: cada destino pudo recibir otro archivo. */
const keyOf = ({ id, version, link }: Identity) => link ?? `${id}-${version}`;
const same = (a: Identity, b: Identity) => keyOf(a) === keyOf(b);

/** Dónde empieza una mención en `text`, sin confundir `@Guía` con `@Guía (2)` ni con `@Guía nueva`. */
function placesOf(name: string, text: string, refs: DraftReference[]): number[] {
  const longer = refs.flatMap((ref) => (ref.name && ref.name !== name && ref.name.startsWith(name) ? [ref.name] : []));
  const places: number[] = [];
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) if (!longer.some((other) => text.startsWith(other, at))) places.push(at);
  return places;
}

/** Quita una cita y deja el pedido: su nombre sigue en el texto, ya sin arroba. */
export function withoutReference({ text, refs }: Draft, gone: DraftReference): Pick<Draft, 'text' | 'refs'> {
  const { name } = gone;
  const places = name ? placesOf(name, text, refs) : [];
  return {
    refs: refs.filter((ref) => !same(ref, gone)),
    text: places.reduceRight((all, at) => all.slice(0, at) + all.slice(at + 1), text),
  };
}

/** El nombre con que se cita en el texto. Dos cosas distintas nunca comparten nombre. */
function nameFor({ title }: Mention, refs: DraftReference[]): string {
  const base = `@${title.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME)}`;
  let name = base;
  for (let count = 2; refs.some((ref) => ref.name === name); count += 1) name = `${base} (${count})`;
  return name;
}

/** Lo que se escribe tras la última arroba, si se está escribiendo una mención. */
function typedAt(text: string, caret: number, refs: DraftReference[]): { at: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0 || (at > 0 && !/[\s(«"]/.test(before[at - 1]))) return null;
  const query = before.slice(at + 1);
  if (query.length > MAX_QUERY || /\n/.test(query) || /^\s/.test(query)) return null;
  // Lo ya citado no se vuelve a buscar. Si su nombre está otra vez en el texto, puede ser el comienzo de otro.
  return refs.some(({ name }) => name && before.startsWith(name, at) && placesOf(name, text, refs).length === 1) ? null : { at, query };
}

type Args = {
  profile: string;
  draft: Draft;
  change: ReturnType<typeof useDraft>['change'];
  area: RefObject<HTMLTextAreaElement | null>;
  box: RefObject<HTMLElement | null>;
  locked: boolean;
};
type Found = { query: string; options: Mention[] | null; error: string };

/** Citar con `@` mientras se escribe: buscar, elegir con teclado o al tacto, y comprobar lo citado. */
export function useMentions({ profile, draft, change, area, box, locked }: Args) {
  const id = useId();
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [closed, setClosed] = useState<number | null>(null);
  const [found, setFound] = useState<Found>({ query: '', options: null, error: '' });
  const [active, setActive] = useState(0);
  const [pasting, setPasting] = useState(false);
  const [problem, setProblem] = useState('');
  const [invalid, setInvalid] = useState<string[]>([]);
  const next = useRef<number | null>(null);

  const typed = focused && !locked && !pasting ? typedAt(draft.text, caret, draft.refs) : null;
  // Escape vale para esa arroba: si se borra, la siguiente vuelve a buscar.
  if (closed !== null && focused && typed?.at !== closed) setClosed(null);
  const query = typed && typed.at !== closed ? typed.query : null;
  const current = found.query === query ? found : { query, options: null, error: '' };
  // Con una frase detrás de la arroba y sin resultados, ya no es una mención.
  const open = query !== null && !(current.options?.length === 0 && /\s/.test(query.trim()));
  const options = (open && current.options) || [];

  useEffect(() => {
    if (query === null) return;
    const lookup = new AbortController();
    const wait = setTimeout(() => {
      search(profile, query, lookup.signal)
        .then((mentions) => {
          setActive(0);
          setFound({ query, options: mentions, error: '' });
        })
        .catch((failure: Error) => {
          if (!lookup.signal.aborted) setFound({ query, options: [], error: failure.message });
        });
    }, TYPING_MS);
    return () => {
      clearTimeout(wait);
      lookup.abort();
    };
  }, [profile, query]);

  // El cursor queda tras lo que se insertó.
  useLayoutEffect(() => {
    if (next.current === null) return;
    area.current?.focus();
    area.current?.setSelectionRange(next.current, next.current);
    setCaret(next.current);
    next.current = null;
  }, [draft.text, area]);

  function insert(mention: Mention, from: number, to: number) {
    change(({ text, refs }) => {
      const before = refs.find((ref) => same(ref, mention) || (ref.id === mention.id && ref.version === undefined));
      if (!before && refs.length >= MAX_REFS) {
        setProblem(`Un mensaje admite hasta ${MAX_REFS} citas.`);
        return {};
      }
      setProblem('');
      const name = before?.name ?? nameFor(mention, refs);
      const { kind, id: cited, version, title, link } = mention;
      const rest = text.slice(to);
      const written = `${name}${/^\s/.test(rest) ? '' : ' '}`;
      next.current = from + written.length;
      const ref: DraftReference = { ...before, kind, id: cited, version, title, name, link, about: aboutOf(mention) };
      return { text: text.slice(0, from) + written + rest, refs: before ? refs.map((each) => (each === before ? ref : each)) : [...refs, ref] };
    });
    setClosed(from);
    setInvalid((all) => all.filter((each) => each !== keyOf(mention)));
  }

  function choose(mention: Mention) {
    if (typed) insert(mention, typed.at, caret);
  }

  /** Un enlace o un identificador pegado solo. Si no es de este perfil, el enlace se adjunta y lo demás queda como texto. */
  async function paste(text: string, attach: (link: string) => void) {
    const node = area.current;
    const [from, to] = [node?.selectionStart ?? draft.text.length, node?.selectionEnd ?? draft.text.length];
    // Pegado tras una arroba, la reemplaza.
    const start = draft.text[from - 1] === '@' ? from - 1 : from;
    const keep = () => {
      if (/^https?:/i.test(text)) return attach(text);
      next.current = from + text.length;
      change((now) => ({ text: now.text.slice(0, from) + text + now.text.slice(to) }));
    };
    setPasting(true);
    try {
      const [mention] = await search(profile, text);
      if (mention) insert(mention, start, to);
      else keep();
    } catch {
      keep();
    } finally {
      setPasting(false);
    }
  }

  return {
    id,
    open,
    options,
    active,
    query: query ?? '',
    loading: open && current.options === null,
    error: current.error,
    problem,
    invalid,
    pasting,
    box,
    choose,
    /** Lo que necesita el cuadro de texto para que un lector de pantalla siga la lista. */
    field: {
      'aria-autocomplete': 'list' as const,
      'aria-haspopup': 'listbox' as const,
      'aria-controls': open ? `${id}-lista` : undefined,
      'aria-activedescendant': options.length ? `${id}-${active}` : undefined,
      onInput: (event: FormEvent<HTMLTextAreaElement>) => setCaret(event.currentTarget.selectionStart),
      onSelect: () => setCaret(area.current?.selectionStart ?? 0),
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
    },
    /** Si la tecla era para la lista. */
    onKey(event: KeyboardEvent): boolean {
      if (!open || !typed || event.nativeEvent.isComposing) return false;
      const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (event.key === 'Escape') setClosed(typed.at);
      else if (move && options.length) setActive((active + move + options.length) % options.length);
      // Mientras busca, Intro no envía un nombre a medias.
      else if (event.key === 'Enter' && !event.shiftKey && (options.length || current.options === null)) {
        if (options[active]) choose(options[active]);
      } else return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
    /** Si lo pegado puede ser una cita y se va a comprobar. */
    onPaste(text: string, attach: (link: string) => void): boolean {
      if (locked || !EXACT.test(text)) return false;
      void paste(text, attach);
      return true;
    },
    remove(ref: DraftReference) {
      change((now) => withoutReference(now, ref));
      setProblem('');
      setInvalid((all) => all.filter((each) => each !== keyOf(ref)));
    },
    /** Tras un envío rechazado, qué citas dejaron de servir. */
    async check() {
      const checked = await Promise.all(
        draft.refs.map(async ({ kind = 'pieza', id: cited, version, link }) =>
          (await search(profile, link ?? (version === undefined ? cited : `${kind}:${cited}-v${version}`))).length ? [] : [keyOf({ id: cited, version, link })]),
      ).catch(() => []);
      setInvalid(checked.flat());
    },
    toSend: () => draft.refs.map(({ kind = 'pieza', id: cited, version, name, link, copy, slide, second }) => ({ kind, id: cited, version, name, link, copy, slide, second })),
  };
}
export type Mentions = ReturnType<typeof useMentions>;

/** La lista de lo que se puede citar, junto a la caja. El foco no sale del texto. */
export function MentionMenu({ mentions: { id, open, options, active, query, loading, error, choose, box } }: { mentions: Mentions }) {
  const popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = popup.current;
    if (!node) return;
    if (!open) return node.hidePopover();
    const place = () => box.current && fit(node, box.current);
    node.showPopover();
    place();
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
    };
  }, [open, box, options.length]);
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, id]);
  const nothing = EXACT.test(query.trim()) ? 'No es de una pieza ni de un recurso de este perfil.' : 'Sin resultados';
  return (
    <div ref={popup} popover="manual" className="sq-selector-menu sq-menciones" onMouseDown={(event) => event.preventDefault()}>
      <div id={`${id}-lista`} role="listbox" aria-label="Citar una pieza o un recurso" className="sq-selector-lista" hidden={!options.length}>
        {options.map((mention, index) => (
          <div
            key={`${mention.kind}-${mention.id}`}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === active}
            data-active={index === active || undefined}
            className="sq-selector-opcion sq-menciones-opcion"
            onClick={() => choose(mention)}
          >
            <span className="sq-menciones-nombre">{mention.title}</span>
            <span className="sq-menciones-detalle nota">{detailOf(mention)}</span>
          </div>
        ))}
      </div>
      {error ? (
        <div className="sq-selector-error" role="alert">
          <Icono name="alerta" size={20} />
          <span>No se pudo buscar. {error}</span>
        </div>
      ) : (
        <p className={options.length ? 'sq-chat-oculto' : 'sq-selector-aviso'} role="status">
          {open && (loading ? 'Buscando…' : options.length ? `${options.length} para citar` : nothing)}
        </p>
      )}
    </div>
  );
}

/** Lo citado en un borrador. Lo que dejó de estar disponible se dice y se puede quitar. */
export function DraftMentions({ mentions, refs, locked, onRemoved }: { mentions: Mentions; refs: DraftReference[]; locked: boolean; onRemoved: () => void }) {
  return (
    <>
      {refs.length > 0 && (
        <ul className="sq-chat-citas" aria-label="Piezas citadas">
          {refs.map((ref) => {
            const gone = mentions.invalid.includes(keyOf(ref));
            const name = ref.name?.replace(/^@/, '') ?? ref.title;
            return (
              <li key={keyOf(ref)} className={`sq-chat-cita nota${gone ? ' sq-menciones-perdida' : ''}`}>
                <div className="sq-menciones-texto">
                  <span>{name}</span>
                  {gone ? (
                    <span className="sq-chat-version">No disponible</span>
                  ) : (
                    <>
                      {ref.about && <span className="sq-chat-version">{ref.about}</span>}
                      {ref.slide && <span className="sq-chat-version">Lámina {ref.slide}</span>}
                      {ref.second !== undefined && <span className="sq-chat-version">En {instant(ref.second)}</span>}
                      {(ref.copy || (ref.version !== undefined && !ref.link)) && <span className="sq-chat-version">{versionOf(ref.copy?.number ?? ref.version ?? 0)}</span>}
                    </>
                  )}
                </div>
                <button
                  type="button"
                  className="sq-chat-quitar"
                  aria-label={`Quitar ${name}`}
                  disabled={locked || mentions.pasting}
                  onClick={() => {
                    mentions.remove(ref);
                    onRemoved();
                  }}
                >
                  <Icono name="cerrar" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {mentions.problem && <p className="sq-menciones-problema nota" role="alert">{mentions.problem}</p>}
    </>
  );
}
