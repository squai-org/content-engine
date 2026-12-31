import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LIBRARY_SECTIONS, type LibraryEntry } from '../../server/domain.ts';
import { api, type FileLink, FORMAT_LABEL, inGrid, type ItemView, NETWORK_LABEL, type Profile } from '../api.ts';
import { useCarga } from '../carga.ts';
import '../components/Biblioteca.css';
import { Boton } from '../components/Boton.tsx';
import { Busqueda } from '../components/Busqueda.tsx';
import type { CabeceraProps } from '../components/Cabecera.tsx';
import { Carga } from '../components/Carga.tsx';
import { Consulta } from '../components/Consulta.tsx';
import { networksOf } from '../components/Ficha.tsx';
import { created, filtered, Filtrar, type Filtros, Galeria, SIN_FILTROS } from '../components/Galeria.tsx';
import { Icono, type IconoName } from '../components/Icono.tsx';
import { Mensaje } from '../components/Mensaje.tsx';
import { Numero } from '../components/Numero.tsx';
import { plain } from '../components/Selector.tsx';
import { Vacio } from '../components/Vacio.tsx';
import { VerMas } from '../components/VerMas.tsx';
import { GENERAL, type Seccion } from '../place.ts';

const LABEL: Record<Seccion, string> = { piezas: 'Piezas', marca: 'Marca', recursos: 'Recursos', skills: 'Skills', memoria: 'Memoria', rutinas: 'Rutinas' };
const SECTIONS: Seccion[] = ['piezas', ...LIBRARY_SECTIONS];
/** Cuántas cosas se ven de entrada, y cuántas más trae cada «Ver más». */
const TANDA = 10;
/** La marca y la memoria son de cada perfil. */
const OF_PROFILE: Seccion[] = ['marca', 'memoria'];

/** Lo que dice una sección sin nada: cómo está, qué va a haber y el pedido con que se empieza. */
const EMPTY: Record<Seccion, { icon: IconoName; title: string; hint: string; ask?: [label: string, text: (name: string) => string] }> = {
  piezas: { icon: 'imagen', title: 'Todavía no hay piezas', hint: 'Una pieza aparece aquí desde su primera versión.' },
  marca: { icon: 'paleta', title: 'Todavía no hay marca', hint: 'Con ella, las piezas salen con la voz, los colores y la letra del perfil.', ask: ['Crear la marca', (name) => `Completa la marca de ${name}: `] },
  recursos: { icon: 'carpeta', title: 'Todavía no hay recursos', hint: 'Imágenes, sonidos y documentos que las piezas pueden usar.' },
  skills: { icon: 'rayo', title: 'Todavía no hay skills', hint: 'Dicen cómo se hace un encargo.', ask: ['Crear una skill', (name) => `Quiero una skill para ${name}: `] },
  memoria: { icon: 'idea', title: 'Todavía no hay memoria', hint: 'Aquí quedan las notas y los aprendizajes que salen de tus correcciones.' },
  rutinas: { icon: 'repetir', title: 'Todavía no hay rutinas', hint: 'Una rutina repite el mismo encargo los días que elijas.' },
};
/** Lo que se añade desde su sección, también cuando ya hay algo. */
const ADD: Partial<Record<Seccion, [label: string, text: (name: string) => string]>> = {
  recursos: ['Añadir un recurso', (name) => `Quiero añadir un recurso en ${name}: `],
  rutinas: ['Nueva rutina', (name) => `Quiero una rutina para ${name}: `],
};

/**
 * Cómo estaba la Biblioteca al abrir una pieza, que se abre en Estudio. Se guarda en su paso del historial: al cerrar la pieza
 * se vuelve a él, al mismo punto, y al entrar desde el menú se empieza de nuevo.
 */
type Regreso = { query: string; narrowed: Seccion | null; open: string | null; filters: Filtros; shown: number; top: number; item: string };
const keep = (biblioteca: Regreso | undefined) => window.history.replaceState({ ...window.history.state, biblioteca }, '');

type Props = {
  /** `general` o el id de un perfil. */
  scope: string;
  /** `null` mientras cargan. */
  profiles: Profile[] | null;
  section: Seccion;
  onSection: (section: Seccion) => void;
  header: (own: Pick<CabeceraProps, 'title' | 'scope' | 'search'>) => ReactNode;
  items: ItemView[];
  itemsLoaded: boolean;
  itemsError: string;
  onRetryItems: () => Promise<void>;
  timezone: string;
  onPiece: (item: string) => void;
  /** Abre el chat con esta petición escrita. */
  onAsk: (text: string) => void;
  /** El archivo con que se abre, si se llegó desde un enlace a él. */
  file?: FileLink;
};

/** La Biblioteca de un perfil, o la General: las piezas creadas y todo lo que usan los agentes. Se consulta aquí y se cambia en el chat. */
export function Library({ scope, profiles, section, onSection, header, items, itemsLoaded, itemsError, onRetryItems, timezone, onPiece, onAsk, file }: Props) {
  const [back] = useState(() => window.history.state?.biblioteca as Regreso | undefined);
  const [query, setQuery] = useState(back?.query ?? '');
  const [filters, setFilters] = useState(back?.filters ?? SIN_FILTROS);
  const [shown, setShown] = useState(back?.shown ?? TANDA);
  /** La sección a la que se redujo lo encontrado; sin ella se ve lo de todas. */
  const [narrowed, setNarrowed] = useState<Seccion | null>(back?.narrowed ?? null);
  const [open, setOpen] = useState<string | null>(back?.open ?? null);
  const [missingFile, setMissingFile] = useState('');
  const body = useRef<HTMLDivElement>(null);

  const load = useCallback(() => api<LibraryEntry[]>(`/library?scope=${scope}`), [scope]);
  const { value: entries, error, retry, reload } = useCarga(load);

  const general = scope === GENERAL;
  const name = general ? 'General' : (profiles?.find(({ id }) => id === scope)?.name ?? scope);
  // El ámbito llega en la URL: puede ser el de un perfil que no existe.
  const missing = !general && profiles !== null && !profiles.some(({ id }) => id === scope);
  const sections = SECTIONS.filter((of) => !general || !OF_PROFILE.includes(of));

  const words = plain(query).split(/\s+/).filter(Boolean);
  const matches = (...texts: (string | undefined)[]) => words.every((word) => plain(texts.join(' ')).includes(word));
  const pieces = items.filter((item) => created(item) && (general || inGrid(item, { profile: scope })));
  const foundPieces = pieces.filter((item) => matches(item.title, FORMAT_LABEL[item.format], ...networksOf(item).map((network) => NETWORK_LABEL[network])));
  const found = (entries ?? []).filter(({ title, detail, search }) => matches(title, detail, search));
  const inSection = (of: Seccion) => found.filter((entry) => entry.section === of);
  const count = (of: Seccion) => (of === 'piezas' ? foundPieces.length : inSection(of).length);
  const waiting = (entries ?? []).filter(({ open }) => open?.type === 'pendiente').length;

  /** Lo que se ve: con una búsqueda, lo de todas las secciones hasta que se elige una. */
  const view = words.length ? narrowed : sections.includes(section) ? section : 'piezas';
  const current = entries?.find(({ id }) => id === open);

  const choose = (of: Seccion) => {
    setOpen(null);
    setShown(TANDA);
    if (words.length) setNarrowed(narrowed === of ? null : of);
    else onSection(of);
  };
  /** Un detalle se abre junto a la lista de su sección. */
  const show = (id: string | null) => {
    setOpen(id);
    const of = entries?.find((entry) => entry.id === id)?.section;
    if (!of) return;
    // Su fila se ve al lado, aunque no sea de las primeras.
    setShown(Math.max(of === view ? shown : TANDA, inSection(of).findIndex((entry) => entry.id === id) + 1));
    if (of === view) return;
    if (words.length) setNarrowed(of);
    else onSection(of);
  };
  const search = (text: string) => {
    setQuery(text);
    setOpen(null);
    setShown(TANDA);
    if (!text.trim()) setNarrowed(null);
  };
  const filter = (next: Filtros) => {
    setFilters(next);
    setShown(TANDA);
  };

  useEffect(() => keep(undefined), []);
  // Un perfil no hereda lo que estaba abierto en otro.
  const before = useRef(scope);
  useEffect(() => {
    if (before.current === scope) return;
    before.current = scope;
    setOpen(null);
    setNarrowed(null);
    setMissingFile('');
    setShown(TANDA);
  }, [scope]);
  const ready = itemsLoaded && (view === 'piezas' || entries !== null);
  const restored = useRef(false);
  useLayoutEffect(() => {
    const scroller = body.current?.querySelector('.sq-consulta-lado');
    if (!back || restored.current || !ready || !scroller) return;
    restored.current = true;
    scroller.scrollTop = back.top;
    body.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(back.item)}"]`)?.focus({ preventScroll: true });
  }, [ready]);

  const loaded = entries !== null;
  useEffect(() => {
    if (!file || !entries) return;
    const linked = entries.find(({ open }) => open?.type === 'file' && open.kind === file.kind && open.name === file.name);
    setMissingFile(linked ? '' : `No existe ${file.name}.`);
    if (linked) show(linked.id);
  }, [file, loaded]);

  /** Donde empieza lo que se acaba de sumar: el foco sigue ahí, porque el enlace puede haberse ido. */
  const added = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (added.current === null) return;
    body.current?.querySelectorAll<HTMLElement>('.sq-teja, .sq-consulta-fila')[added.current]?.focus({ preventScroll: true });
    added.current = null;
  }, [shown]);
  const more = (total: number) =>
    total > shown && (
      <VerMas
        onClick={() => {
          added.current = shown;
          setShown(shown + TANDA);
        }}
      >
        Ver más
      </VerMas>
    );

  const openPiece = (item: string) => {
    keep({ query, narrowed, open, filters, shown, top: body.current?.querySelector('.sq-consulta-lado')?.scrollTop ?? 0, item });
    onPiece(item);
  };
  const gallery = (some: ItemView[]) => <Galeria items={some} shown={shown} timezone={timezone} owned={general} onOpen={openPiece} />;
  // Una rutina es siempre de un perfil.
  const add = view && !current && entries && !(general && view === 'rutinas') ? ADD[view] : undefined;

  function content() {
    const loadedPieces = itemsLoaded || !(view === null || view === 'piezas');
    const loadedEntries = loaded || view === 'piezas';
    if (!loadedPieces || !loadedEntries) {
      const failure = !loadedPieces ? itemsError : error && `No se pudo cargar la Biblioteca: ${error}`;
      return (
        <div className="sq-consulta">
          <div className="sq-consulta-lado">
            {view === 'piezas' ? (
              <Carga label="Cargando las piezas" error={failure} onRetry={onRetryItems} shape="galeria" rows={10} />
            ) : (
              <Carga label="Cargando la Biblioteca" error={failure} onRetry={!loadedPieces ? onRetryItems : retry} rows={6} />
            )}
          </div>
        </div>
      );
    }
    const some = view === 'piezas' ? filtered(foundPieces, filters) : foundPieces;
    const listed = sections.filter((of) => of !== 'piezas' && (view === null || view === of) && inSection(of).length);
    const nothing = view === 'piezas' ? !some.length : !listed.length && !(view === null && some.length);
    if (nothing) {
      if (view === 'piezas' && foundPieces.length) {
        return (
          <Vacio icon="filtro" title="Ninguna pieza con esos filtros" action={<Boton onClick={() => filter(SIN_FILTROS)}>Borrar filtros</Boton>}>
            Quita alguno para ver más.
          </Vacio>
        );
      }
      if (words.length) {
        return (
          <Vacio icon="buscar" title="Sin resultados" action={<Boton onClick={() => search('')}>Borrar la búsqueda</Boton>}>
            Nada en {view ? LABEL[view] : name} coincide con «{query.trim()}».
          </Vacio>
        );
      }
      const { icon, title, hint, ask } = EMPTY[view ?? 'piezas'];
      return (
        <Vacio icon={icon} title={title} action={ask && <Boton onClick={() => onAsk(ask[1](name))}>{ask[0]}</Boton>}>
          {hint}
        </Vacio>
      );
    }
    if (view === 'piezas') {
      return (
        <div className="sq-consulta">
          <div className="sq-consulta-lado">
            {gallery(some)}
            {more(some.length)}
          </div>
        </div>
      );
    }
    const pending = view === 'memoria' ? inSection('memoria').filter(({ open }) => open?.type === 'pendiente') : [];
    const groups = pending.length
      ? [{ title: 'Por aprobar', entries: pending }, { title: 'En uso', entries: inSection('memoria').filter((entry) => !pending.includes(entry)) }].filter((group) => group.entries.length)
      : listed.map((of) => ({ title: LABEL[of], entries: inSection(of) }));
    const above = view === null ? some.length : 0;
    return (
      <Consulta entries={entries ?? []} groups={groups} shown={shown - above} more={more(above + groups.reduce((total, group) => total + group.entries.length, 0))} titled={view === null || pending.length > 0} open={current} onOpen={show} name={name} scope={scope} items={items} timezone={timezone} onPiece={openPiece} onAsk={onAsk} onChanged={reload}>
        {above > 0 && gallery(some)}
      </Consulta>
    );
  }

  return (
    <section className="sq-biblioteca">
      {header({ title: 'Biblioteca', scope, search: <Busqueda aria-label="Buscar en la Biblioteca" placeholder="Buscar piezas y documentos" value={query} onChange={search} /> })}
      {missing ? (
        <Vacio icon="carpeta" title="No existe ese perfil." />
      ) : (
        <>
          <div className="sq-biblioteca-barra">
            <div className="sq-biblioteca-vistas" role="group" aria-label="Vistas de la Biblioteca">
              {sections.map((of) => (
                <button key={of} type="button" className="sq-biblioteca-vista" aria-pressed={view === of} onClick={() => choose(of)}>
                  {LABEL[of]}
                  {words.length > 0 ? loaded && itemsLoaded && <span className="sq-consulta-conteo">{count(of)}</span> : of === 'memoria' && <Numero count={waiting} />}
                </button>
              ))}
            </div>
            {view === 'piezas' && pieces.length > 0 && <Filtrar items={pieces} value={filters} onChange={filter} />}
            {add && (
              <Boton size="pequeno" onClick={() => onAsk(add[1](name))}>
                <Icono name="mas" />
                {add[0]}
              </Boton>
            )}
          </div>
          {missingFile && <Mensaje tone="error">{missingFile}</Mensaje>}
          {loaded && error && <Mensaje tone="error">No se pudo actualizar la Biblioteca: {error}</Mensaje>}
          {itemsLoaded && itemsError && view === 'piezas' && <Mensaje tone="error">{itemsError}</Mensaje>}
          <div className="sq-biblioteca-cuerpo" ref={body}>
            {content()}
          </div>
        </>
      )}
    </section>
  );
}
