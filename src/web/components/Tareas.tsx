import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ACTION_LABEL, api, type ConversationView, FORMAT_LABEL, type Hook, type ItemView, type Pending, type PieceWork, STATUS_LABEL, takesBackdrop, takesVoice, WEEKDAYS, type Work, type WorkBoard, type WorkDetail, type WorkHelper } from '../api.ts';
import { type DraftReference, useDraft } from '../drafts.ts';
import { exchangesAbout, type Message, useThread } from '../hilo.ts';
import { joinCards } from '../publicaciones.ts';
import { ASSIGNMENT_NAME, helperLine, isActive, usePieceWork, useWorkDetail, WORK_STATUS, workLine, workTitle } from '../trabajo.ts';
import { Markdown } from '../ui.tsx';
import { spent } from '../writing.ts';
import { Hecho } from './Actividad.tsx';
import { Boton } from './Boton.tsx';
import { CajaTarea } from './CajaTarea.tsx';
import { cardsOf, Composer } from './Chat.tsx';
import { Esqueleto } from './Esqueleto.tsx';
import { Cuadro, dayAndTime, EstadoDePieza, FORMAT_ICON, Meta, MetaDePieza } from './Ficha.tsx';
import { Icono, IconoEstado, type IconoName } from './Icono.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import { Mensaje } from './Mensaje.tsx';
import { PanelLateral } from './PanelLateral.tsx';
import { Giro, Progreso } from './Progreso.tsx';
import { Segmentado } from './Segmentado.tsx';
import type { OpenPiece } from './Tarjetas.tsx';
import './Tareas.css';
import { Avance, Miniatura, Tiempo } from './Trabajo.tsx';
import { Vacio } from './Vacio.tsx';
import { VerMas } from './VerMas.tsx';

/** Lo que se señaló de una pieza: su título y en qué texto, lámina o instante, y lo que queda escrito para empezar. */
export type Cita = DraftReference & { text?: string };

/** Una idea no espera a la persona: se le sugiere. */
export const waits = ({ item }: Pending) => item.status !== 'idea';

/** Cuántas piezas y propuestas de una rutina esperan a la persona. */
export const waitingIn = ({ pending, proposals }: WorkBoard) => pending.filter(waits).length + proposals.length;

/** Cada cosa que espera a la persona va en un solo grupo, con lo que hay que hacer con ella. */
const GRUPOS = [
  { key: 'error', title: 'Con error', icon: <IconoEstado name="advertencia" />, tone: 'error' },
  { key: 'aprobar', title: 'Por aprobar', icon: <Icono name="ojo" /> },
  { key: 'guion', title: 'Guion por aprobar', icon: <Icono name="guion" /> },
  { key: 'falta', title: 'Falta material', icon: <Icono name="subir" /> },
] as const;
type Grupo = (typeof GRUPOS)[number]['key'];
const GRUPO_DE: Partial<Record<ItemView['status'], Grupo>> = { revision: 'aprobar', preproduccion: 'guion', 'esperando-material': 'falta' };
const grupoDe = ({ status }: ItemView): Grupo => GRUPO_DE[status] ?? 'error';
const ESTADO: Record<Grupo, [string, Tono]> = {
  error: ['Con error', 'error'],
  aprobar: ['Por aprobar', 'advertencia'],
  guion: ['Guion por aprobar', 'advertencia'],
  falta: ['Falta material', 'advertencia'],
};
const statusOf = (item: ItemView) => ESTADO[grupoDe(item)];

/** Lo que falta de la persona, dicho con su nombre. */
const materialOf = (item: ItemView) => (takesBackdrop(item) ? 'Tu foto' : takesVoice(item) ? 'Tu voz en off' : 'Tu grabación');

/** Lo que el título del grupo no dice de una pieza que espera; vacío si ya lo dice todo. */
function pendingLine({ item, reason }: Pending): string {
  if (item.status === 'error') return item.error ?? reason;
  if (item.status === 'esperando-material') return materialOf(item);
  if (item.status === 'preproduccion') return item.allowed.approve ? '' : 'Sin guion';
  return item.status === 'revision' && !item.final_file ? '' : reason;
}

/** Con qué ícono se ve un trabajo que no es una pieza. */
const KIND_ICON: Record<string, IconoName> = { investigacion: 'buscar', plan: 'lista', report: 'pagina', idea: 'idea', memoria: 'pagina', texto: 'texto', copy: 'texto', correccion: 'texto' };

/** Hace cuánto, en corto. */
function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'Ahora';
  if (minutes < 60) return `Hace ${minutes} min`;
  return minutes < 1440 ? `Hace ${Math.floor(minutes / 60)} h` : `Hace ${Math.floor(minutes / 1440)} d`;
}

type RowProps = {
  image?: string | null;
  icon: IconoName;
  title: string;
  /** Qué es, dónde sale y cuándo. */
  meta?: ReactNode;
  /** Qué pasa con ello, si el grupo no lo dice. */
  line?: ReactNode;
  tone?: Tono;
  /** Se está haciendo ahora mismo: solo eso se mueve. */
  running?: Pick<Work, 'seconds' | 'status'>;
  end?: ReactNode;
  current?: boolean;
  onOpen?: () => void;
};

/** Una fila: su imagen o el ícono de lo que es, su nombre, sus datos y qué pasa con ella. */
export function Fila({ image = null, icon, title, meta, line, tone, running, end, current, onOpen }: RowProps) {
  const inside = (
    <>
      <Cuadro image={image} icon={icon} />
      <span className="sq-fila-datos">
        <span className="sq-fila-nombre etiqueta">{title}</span>
        {meta}
        {line && (
          <span className={`sq-fila-pasa nota${tone ? ` sq-tono-${tone}` : ''}`}>
            {running && <Giro />}
            <span>{line}</span>
            {running && <Tiempo work={running} />}
          </span>
        )}
      </span>
      {end}
    </>
  );
  if (!onOpen) return <div className="sq-fila sq-fila-quieta">{inside}</div>;
  return (
    <button type="button" className="sq-fila" aria-current={current || undefined} onClick={onOpen}>
      {inside}
    </button>
  );
}

function Grupo({ title, icon, tone, count, children }: { title: string; icon: ReactNode; tone?: Tono; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  if (!count) return null;
  return (
    <section className="sq-grupo" aria-label={title}>
      <button type="button" className="sq-grupo-titulo" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={`sq-grupo-icono${tone ? ` sq-tono-${tone}` : ''}`}>{icon}</span>
        {title}
        <span className="sq-grupo-cuenta">{count}</span>
        <Icono name="abajo" />
      </button>
      {open && <div className="sq-grupo-filas">{children}</div>}
    </section>
  );
}

type Props = {
  profile: string;
  timezone: string;
  board: WorkBoard | null;
  /** Si no se pudo leer. */
  failure: string;
  /** Las piezas de todos los perfiles. */
  items: ItemView[];
  /** La que se mira por dentro; sin ella, la lista. */
  selected: string | null;
  /** La pieza abierta en el centro. */
  piece?: string;
  /** El trabajo se abrió sin pasar por la lista: volver es volver a donde se abrió. */
  direct?: boolean;
  /** Al cambiar, lo que se dijo de la pieza se vuelve a leer. */
  pulse: unknown;
  onSelect: (id: string | null) => void;
  /** Abre la pieza en el centro. */
  onPiece: OpenPiece;
  /** Abre un hilo: donde una rutina dejó su propuesta, o el mensaje donde se pidió un trabajo. */
  onThread: (id: string, message?: number) => void;
  /** Abre una idea nueva, en blanco, en el centro. */
  onNew: () => void;
  /** Lo que se señaló de una pieza para pedir un cambio: queda citado en la caja de su chat. */
  cited: Cita | null;
  /** Ya quedó citado: no se vuelve a citar. */
  onCited: () => void;
  /** El hilo que se ve en el centro: lo que se escribe de una pieza va a él. */
  thread: string;
  /** Se detuvo, se repitió, se produjo o se escribió algo. */
  onChanged: () => void;
  onClose: () => void;
};

/** El panel Producción: lo que espera a la persona, lo que hacen los agentes y lo que viene, a la derecha. Un trabajo se ve por dentro al elegirlo. */
export function Tareas({ selected, ...props }: Props) {
  return selected ? <Tarea key={selected} id={selected} {...props} /> : <Lista {...props} />;
}

const TABS = [
  { value: 'ahora', label: 'Ahora' },
  { value: 'sugeridas', label: 'Sugeridas' },
  { value: 'programadas', label: 'Programadas' },
] as const;
type Tab = (typeof TABS)[number]['value'];

function Lista(props: Omit<Props, 'selected'>) {
  const { board, failure, onClose } = props;
  const [tab, setTab] = useState<Tab>('ahora');
  return (
    <PanelLateral
      title="Producción"
      onClose={onClose}
      filters={
        <div className="sq-tareas-filtros">
          <Segmentado label="Filtrar la producción" value={tab} options={[...TABS]} onChange={setTab} />
        </div>
      }
    >
      {!board ? (
        failure ? <Mensaje tone="error">{failure}</Mensaje> : <Esqueleto label="Cargando la producción" />
      ) : tab === 'ahora' ? (
        <Ahora {...props} board={board} />
      ) : tab === 'sugeridas' ? (
        <Sugeridas {...props} board={board} />
      ) : (
        <Programadas {...props} />
      )}
    </PanelLateral>
  );
}

type ListProps = Omit<Props, 'selected' | 'board'>;

function Ahora({ board, items, piece: openedPiece, timezone, onSelect, onPiece, onThread }: ListProps & { board: WorkBoard }) {
  const pending = board.pending.filter(waits);
  const active = [...board.running, ...board.waiting];
  if (!waitingIn(board) && !active.length && !board.ended.length) return <Vacio icon="hecho" title="No hay nada pendiente">Lo que pidas en Estudio aparece aquí mientras se hace.</Vacio>;
  const row = (work: Work) => {
    const item = items.find(({ id }) => id === work.piece?.id);
    const running = work.status === 'en-curso' ? work : undefined;
    const name = ASSIGNMENT_NAME[work.kind] ?? ACTION_LABEL[work.kind];
    const [word, tone] = WORK_STATUS[work.status];
    return (
      <Fila
        key={work.id}
        image={work.piece?.image ?? item?.assets[0]}
        icon={item ? FORMAT_ICON[item.format] : (KIND_ICON[work.kind] ?? 'chat')}
        title={workTitle(work)}
        meta={item ? <MetaDePieza item={item} timezone={timezone} dated={false} /> : work.title && name && <Meta icon={KIND_ICON[work.kind] ?? 'chat'} kind={name} timezone={timezone} />}
        running={running}
        tone={work.status === 'fallido' ? tone : undefined}
        line={work.status === 'fallido' || work.status === 'detenido' || work.status === 'reintento' ? `${word}. ${workLine(work) === word ? '' : workLine(work)}`.trim() : workLine(work)}
        onOpen={() => onSelect(work.id)}
      />
    );
  };
  return (
    <>
      {GRUPOS.map(({ key, title, icon, ...rest }) => {
        const here = pending.filter(({ item }) => grupoDe(item) === key);
        return (
          <Grupo key={key} title={title} icon={icon} tone={'tone' in rest ? rest.tone : undefined} count={here.length}>
            {here.map((each) => (
              <div key={each.item.id} className="sq-fila-con-trabajo">
                <Fila
                  image={each.item.assets[0]}
                  icon={FORMAT_ICON[each.item.format]}
                  title={each.item.title}
                  meta={<MetaDePieza item={each.item} timezone={timezone} />}
                  line={pendingLine(each)}
                  tone={key === 'error' ? 'error' : 'advertencia'}
                  current={openedPiece === each.item.id}
                  onOpen={() => onPiece(each.item.id)}
                />
                <VerMas label={`Ver trabajo: ${each.item.title}`} onClick={() => onSelect(`pieza-${each.item.id}`)}>Ver trabajo</VerMas>
              </div>
            ))}
          </Grupo>
        );
      })}
      <Grupo title="Por responder" icon={<Icono name="pregunta" />} count={board.proposals.length}>
        {board.proposals.map(({ id, title, updated_at }) => (
          <Fila key={id} icon="repetir" title={title} meta={<Meta icon="repetir" kind="Rutina" timezone={timezone} />} line={`${ago(updated_at)}, el coordinador hizo una propuesta`} onOpen={() => onThread(id)} />
        ))}
      </Grupo>
      <Grupo title="En curso" icon={<Icono name="reproducir" />} count={active.length}>{active.map(row)}</Grupo>
      <Grupo title="Terminadas hoy" icon={<IconoEstado name="exito" />} tone="exito" count={board.ended.length}>{board.ended.map(row)}</Grupo>
    </>
  );
}

/** Las ideas del perfil: producir una la pone en curso. */
function Sugeridas({ board, piece: openedPiece, timezone, onPiece, onNew, onChanged }: ListProps & { board: WorkBoard }) {
  const [busy, setBusy] = useState('');
  const [failure, setFailure] = useState('');
  const ideas = board.pending.filter((each) => !waits(each));
  async function produce(id: string) {
    setBusy(id);
    setFailure('');
    try {
      await api(`/items/${id}/run`, 'POST', { action: 'produce' });
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    setBusy('');
    onChanged();
  }
  const create = <Boton onClick={onNew}><Icono name="mas" />Nueva idea</Boton>;
  if (!ideas.length) return <Vacio icon="idea" title="No hay ideas por producir" action={create}>Escribe una, o pídesela al coordinador en Estudio.</Vacio>;
  return (
    <>
      {failure && <Mensaje tone="error">{failure}</Mensaje>}
      <div className="sq-grupo-filas">
        {ideas.map(({ item }) => (
          <div key={item.id} className="sq-fila-con-boton">
            <Fila icon="idea" title={item.title} meta={<MetaDePieza item={item} timezone={timezone} />} current={openedPiece === item.id} onOpen={() => onPiece(item.id)} />
            {item.allowed.runs.includes('produce') && (
              <Boton size="pequeno" disabled={busy !== ''} aria-label={`Producir «${item.title}»`} onClick={() => produce(item.id)}>
                Producir
              </Boton>
            )}
          </div>
        ))}
      </div>
      <div className="sq-tareas-nueva">{create}</div>
    </>
  );
}

const Reloj = () => (
  <span className="sq-fila-reloj">
    <Icono name="reloj" size={20} />
    <span className="sq-chat-oculto">Programada</span>
  </span>
);

/** Lo que va a salir y las rutinas de cada semana, en orden. */
function Programadas({ items, profile, piece: openedPiece, timezone, onPiece }: ListProps) {
  const [routines, setRoutines] = useState<Hook[]>([]);
  useEffect(() => {
    let live = true;
    api<Hook[]>('/hooks').then((hooks) => live && setRoutines(hooks.filter(({ trigger, enabled }) => trigger === 'weekly' && enabled))).catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const next = items
    .filter((item) => item.profile_id === profile && (item.status === 'aprobada' || item.status === 'publicando') && item.scheduled_at)
    .sort((a, b) => (a.scheduled_at as string).localeCompare(b.scheduled_at as string));
  if (!next.length && !routines.length) return <Vacio icon="reloj" title="No hay nada programado">Lo que apruebes con fecha aparece aquí hasta que salga.</Vacio>;
  return (
    <div className="sq-grupo-filas">
      {next.map((item) => (
        <Fila
          key={item.id}
          image={item.assets[0]}
          icon={FORMAT_ICON[item.format]}
          title={item.title}
          meta={<MetaDePieza item={item} timezone={timezone} />}
          end={item.status === 'publicando' ? <EstadoDePieza item={item} /> : <Reloj />}
          current={openedPiece === item.id}
          onOpen={() => onPiece(item.id)}
        />
      ))}
      {routines.map(({ id, name, weekday, time }) => (
        <Fila
          key={id}
          icon="repetir"
          title={name}
          meta={<Meta icon="repetir" kind="Rutina" timezone={timezone} />}
          line={[weekday !== null && `Cada ${WEEKDAYS[weekday].toLowerCase()}`, time].filter(Boolean).join(', ')}
          end={<Reloj />}
        />
      ))}
    </div>
  );
}

const Dicho = ({ from, about, note, children }: { from: 'persona' | 'agente'; about?: string | null; note?: ReactNode; children: ReactNode }) => (
  <div className={`sq-dicho sq-dicho-${from}`}>
    {about && <span className="sq-dicho-cita nota">Sobre {about}</span>}
    <div className="sq-dicho-texto cuerpo">{children}</div>
    {note && <span className="sq-dicho-nota nota">{note}</span>}
  </div>
);

/** Lo que se encargó y, si salió de un hilo, dónde. */
const Encargado = ({ text, origin, onThread }: { text: string; origin?: PieceWork['origin']; onThread: Props['onThread'] }) => (
  <Dicho from="persona" note={origin && <>Lo encargó el coordinador. <VerMas onClick={() => onThread(origin.thread, origin.message)}>Ver en el chat</VerMas></>}>
    {text}
  </Dicho>
);

/** Lo que se le escribió a quien hizo la pieza y lo que respondió. */
const Carta = ({ letter: { text, answer, status } }: { letter: PieceWork['letters'][number] }) => (
  <div className="sq-intercambio">
    <Dicho from="persona" note={status === 'pendiente' ? 'Esperando respuesta' : status === 'fallido' ? 'Sin respuesta' : undefined}>{text}</Dicho>
    {answer && <Dicho from="agente" note={status === 'sin-aplicar' ? 'El cambio no se hizo. Pídelo de nuevo.' : undefined}><Markdown source={answer} /></Dicho>}
  </div>
);

/** Lo que contó quien hizo una versión. */
const Informe = ({ version, text }: PieceWork['reports'][number]) => (
  <Dicho from="agente" note={`Versión ${version}`}><Markdown source={text} /></Dicho>
);

/** Los pasos que ya dio: abiertos mientras trabaja y recogidos en una línea al terminar. */
function Pasos({ steps, active, seconds }: { steps: WorkDetail['steps']; active: boolean; seconds: number | null }) {
  const [open, setOpen] = useState(active);
  useEffect(() => setOpen(active), [active]);
  if (!steps.length) return null;
  const count = steps.length === 1 ? '1 paso' : `${steps.length} pasos`;
  return (
    <div className="sq-pasos">
      <button type="button" className="sq-pasos-abrir" aria-expanded={open} onClick={() => setOpen(!open)}>
        {active || seconds === null ? `Hizo ${count}` : `Trabajó ${spent(Math.max(seconds, 1))}`}
        <Icono name="derecha" />
      </button>
      {open && <Hecho steps={steps} />}
    </div>
  );
}

function FilaPieza({ piece, line, onOpen }: { piece: { version: number; image: string | null }; line: string; onOpen: () => void }) {
  return (
    <button type="button" className="sq-curso" onClick={onOpen}>
      <Miniatura image={piece.image} />
      <span className="sq-fila-texto">
        <span className="sq-fila-titulo etiqueta">{piece.version ? `Versión ${piece.version}` : 'Guion'}</span>
        {line && <span className="sq-fila-linea cuerpo">{line}</span>}
      </span>
      <Icono name="derecha" />
    </button>
  );
}

const LAST = '?ultimos=60';

/** Un trabajo por dentro: lo que se encargó, lo que se hizo, lo que se dijo y una caja para escribir. */
function Tarea({ id, profile, timezone, board, items, piece: openedPiece, direct, pulse, cited, onCited, thread: hilo, onSelect, onPiece, onThread, onChanged, onClose }: Omit<Props, 'selected' | 'failure' | 'onNew'> & { id: string }) {
  const listed = [...(board?.running ?? []), ...(board?.waiting ?? [])].some((work) => work.id === id);
  const { value: work, error, set, reload: follow } = useWorkDetail(profile, id, String(listed));
  const waiting = board?.pending.filter(waits).find(({ item }) => `pieza-${item.id}` === id);
  const item = items.find((each) => `pieza-${each.id}` === id) ?? waiting?.item;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  /** El subagente que se mira por dentro. */
  const [inside, setInside] = useState<string | null>(null);
  const pieceId = work?.piece?.id ?? item?.id;
  const ofPiece = /^pieza-(.+)$/.exec(id)?.[1] ?? null;
  const { value: kept, error: unkept, set: setKept, reload: readKept } = usePieceWork(profile, ofPiece, `${work?.status}-${work?.piece?.version}-${item?.status}`);
  /** Lo señalado de la pieza se le pide al coordinador, que lo propone antes de hacerlo. */
  const [quoting, setQuoting] = useState(false);
  useEffect(() => {
    if (cited && cited.id === ofPiece) setQuoting(true);
  }, [cited, ofPiece]);
  // Con lo que se le escribió empezó a corregirla: hay que seguirlo otra vez.
  const corrections = kept?.letters.filter(({ changes }) => changes).length;
  const counted = useRef(corrections);
  useEffect(() => {
    const before = counted.current;
    counted.current = corrections;
    if (before === undefined || corrections === undefined || corrections <= before) return;
    follow();
    onChanged();
  }, [corrections]);
  /** Si se ven también las versiones anteriores. */
  const [past, setPast] = useState(false);
  const base = `/profiles/${profile}/conversations/${hilo}`;
  const { thread, setThread, waiting: answering, reload } = useThread(pieceId ? base + LAST : null, pulse);
  const said = pieceId && thread ? exchangesAbout(thread.messages, pieceId) : [];
  const cards = thread ? joinCards(thread.messages) : null;
  /** Lo que se propuso al responder y espera una decisión. Lo que ya está en marcha se ve en el avance, y una skill se instala desde su hilo. */
  const proposed = (messages: (Message | null)[]) =>
    cardsOf({
      cards: messages.flatMap((message) => (message && cards?.get(message.id)) || []).filter((card) => !('progress' in card && card.progress) && !(card.type === 'propuesta' && card.summary.skill)),
      profile,
      work: id,
      onWork: onSelect,
      within: id,
      onOpen: onPiece,
      onSkill: () => {},
      onChanged: () => {
        reload();
        onChanged();
      },
    });

  async function act(run: () => Promise<WorkDetail | void>) {
    setBusy(true);
    setFailure('');
    try {
      const next = await run();
      // Un trabajo de la semana se repite como otro.
      if (next?.id === id) {
        set(next);
        // Lo terminado deja de consultarse: al volver a correr hay que seguirlo otra vez.
        follow();
      }
      else if (next) onSelect(next.id);
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    setBusy(false);
    onChanged();
  }
  const ask = (action: 'stop' | 'retry') => act(() => api<WorkDetail>(`/profiles/${profile}/work/${id}/${action}`, 'POST'));
  const write = async (text: string, key: string, helper?: string) => {
    set(await api<WorkDetail>(`/profiles/${profile}/work/${id}/messages`, 'POST', { text, key, ...(helper && { helper }) }));
  };
  const stopAnswer = async () => {
    const last = thread?.messages.at(-1);
    if (last) setThread(await api<ConversationView>(`${base}/messages/${last.id}/stop${LAST}`, 'POST'));
  };
  const back = direct ? onClose : () => onSelect(null);

  if (!work && !item) {
    return (
      <PanelLateral title="Producción" onBack={back} onClose={onClose}>
        {error ? <Mensaje tone="error">{error}</Mensaje> : <Esqueleto label="Cargando" rows={2} />}
      </PanelLateral>
    );
  }
  const active = !!work && isActive(work);
  const helper = work?.helpers.find((each) => each.id === inside);
  if (work && helper) {
    return (
      <Ayudante
        key={helper.id}
        helper={helper}
        said={work.messages.filter(({ about }) => about === helper.title)}
        active={active}
        onWrite={work.can.write ? (text, key) => write(text, key, helper.id) : undefined}
        onBack={() => setInside(null)}
        onClose={onClose}
      />
    );
  }
  const title = work ? workTitle(work) : (item as ItemView).title;
  const seen = work?.piece ?? (item && { id: item.id, version: item.iteration, image: item.assets[0] ?? null });
  // Lo que se está haciendo, o no terminó, todavía no tiene informe.
  const report = (work ? work.status === 'hecho' : error) ? kept?.reports.find(({ version }) => version === seen?.version) : undefined;
  const earlier = (kept?.reports ?? []).filter((each) => each !== report).reverse();
  const asked = work?.brief ?? kept?.asked;
  // Lo que se habló de versiones que ya pasaron va con ellas. Lo que pidió la última es su encargo.
  const letters = kept?.letters ?? [];
  const order = letters.find(({ key }) => key === kept?.order);
  const older = letters.filter((letter) => letter !== order && letter.version !== seen?.version && earlier.some(({ version }) => version === letter.version));
  const newer = letters.filter((letter) => letter !== order && !older.includes(letter));
  const answers = letters.some(({ status }) => status === 'pendiente');
  const coordinated = quoting || !kept?.writable;
  const [word, tone] = waiting && !active ? statusOf(waiting.item) : work ? WORK_STATUS[work.status] : item ? [STATUS_LABEL[item.status], 'neutra' as const] : ['Pendiente', 'neutra' as const];
  const problem = failure || work?.error || (item ? '' : error);
  const show = () => seen && onPiece(seen.id, work?.copy);
  const material = item?.status === 'esperando-material';
  // Con la pieza al lado no hace falta otra entrada a ella.
  const shown = seen !== undefined && openedPiece === seen.id;
  const pieceRow = seen && !shown && item?.status !== 'idea' && (
    <FilaPieza
      piece={seen}
      line={item ? [FORMAT_LABEL[item.format], item.scheduled_at && dayAndTime(item.scheduled_at, timezone)].filter(Boolean).join(' · ') : ''}
      onOpen={show}
    />
  );
  return (
    <PanelLateral
      title={title}
      badge={<Insignia tone={tone}>{word}</Insignia>}
      onBack={back}
      onClose={onClose}
      follow={`${work?.steps.length ?? 0}-${work?.messages.length ?? 0}-${work?.helpers.length ?? 0}-${said.map(({ reply }) => reply?.id ?? 0).join()}-${kept?.reports.length ?? 0}-${letters.map(({ status }) => status).join()}`}
      footer={
        work?.can.write ? (
          <CajaTarea label={id.startsWith('pieza-') ? 'Escribe al productor' : 'Escribe sobre esto'} onSend={(text, key) => write(text, key)} onStop={work.can.stop && !busy ? () => ask('stop') : undefined} />
        ) : (
          pieceId && !active && (kept || unkept || !ofPiece) && (!coordinated ? (
            <CajaTarea
              label="Escribe al productor"
              onSend={async (text, key) => {
                setKept(await api<PieceWork>(`/profiles/${profile}/pieces/${pieceId}/work/messages`, 'POST', { text, key }));
                readKept();
              }}
              onStop={answers ? () => act(async () => { setKept(await api<PieceWork>(`/profiles/${profile}/pieces/${pieceId}/work/messages/stop`, 'POST')); }) : undefined}
            />
          ) : (
            <>
              {kept?.writable && (
                <p className="sq-tarea-destino nota">
                  Lo lee el coordinador. <VerMas onClick={() => setQuoting(false)}>Escribir al productor</VerMas>
                </p>
              )}
              <CajaPieza
                key={pieceId}
                profile={profile}
                thread={hilo}
                piece={{ id: pieceId, title }}
                cited={cited?.id === pieceId ? cited : null}
                onCited={onCited}
                onStop={answering ? () => void stopAnswer().catch((problem: Error) => setFailure(problem.message)) : undefined}
                onSent={(sent) => {
                  setThread(sent);
                  onChanged();
                }}
              />
            </>
          ))
        )
      }
    >
      {earlier.length + older.length > 0 && <div><VerMas expanded={past} onClick={() => setPast(!past)}>{past ? 'Ver solo la última versión' : 'Ver versiones anteriores'}</VerMas></div>}
      {past && earlier.map((each) => (
        <div key={each.version} className="sq-intercambio">
          {each.asked && <Dicho from="persona">{each.asked}</Dicho>}
          <Informe {...each} />
          {older.filter(({ version }) => version === each.version).map((letter) => <Carta key={letter.key} letter={letter} />)}
        </div>
      ))}
      {order ? <Carta letter={order} /> : asked && <Encargado text={asked} origin={work?.origin ?? kept?.origin} onThread={onThread} />}
      {active && pieceRow}
      {work && <Pasos steps={work.steps} active={active} seconds={work.seconds} />}
      {work && work.helpers.length > 0 && <Ayudantes helpers={work.helpers} onOpen={setInside} />}
      {work?.messages.map(({ key, about, text, read }) => (
        <Dicho key={key} from="persona" about={about} note={read ? 'Leído' : active ? 'Lo lee al terminar este paso' : 'Terminó antes de leerlo'}>
          {text}
        </Dicho>
      ))}
      {active && work && <div role="status"><Avance work={work} /></div>}
      {report && <Informe {...report} />}
      {newer.map((letter) => <Carta key={letter.key} letter={letter} />)}
      {!active && pieceRow}
      {!active && waiting && <p className="sq-tarea-nota cuerpo">{material ? `Falta: ${materialOf(waiting.item).toLowerCase()}.` : `${waiting.reason}.`}</p>}
      {!active && !waiting && work && work.status !== 'fallido' && <p className="sq-tarea-nota cuerpo">{workLine(work)}</p>}
      {problem && <Mensaje tone="error">{problem}</Mensaje>}
      {said.map(({ said: message, reply }) => (
        <div key={message.id} className="sq-intercambio">
          <Dicho from="persona" note={message.status === 'pendiente' ? 'Esperando respuesta' : message.status === 'fallido' ? 'Sin respuesta' : undefined}>{message.text}</Dicho>
          {reply && <Dicho from="agente"><Markdown source={reply.text} /></Dicho>}
          {proposed([message, reply])}
        </div>
      ))}
      {(work?.can.retry || (active && work?.can.stop && !work.can.write) || (waiting && !active && !shown)) && (
        <div className="sq-tarea-acciones">
          {waiting && !active && !shown && (
            <Boton tone="principal" onClick={show}>
              {material ? 'Subir material' : 'Revisar'}
            </Boton>
          )}
          {active && work?.can.stop && !work.can.write && (
            <Boton disabled={busy} onClick={() => ask('stop')}>
              {work.status === 'en-curso' ? 'Detener' : 'Cancelar'}
            </Boton>
          )}
          {work?.can.retry && (
            <Boton tone={work.status === 'fallido' && !waiting ? 'principal' : 'neutro'} disabled={busy} onClick={() => ask('retry')}>
              {work.status === 'fallido' ? 'Reintentar' : 'Volver a correr'}
            </Boton>
          )}
        </div>
      )}
    </PanelLateral>
  );
}

/** La caja de una pieza en la que nadie trabaja: lo escrito le llega al coordinador, siempre con la pieza citada. */
function CajaPieza({ profile, thread, piece, cited, onCited, onStop, onSent }: { profile: string; thread: string; piece: { id: string; title: string }; cited: Cita | null; onCited: () => void; onStop?: () => void; onSent: (thread: ConversationView) => void }) {
  const draft = useDraft(profile, `pieza-${piece.id}`);
  /** Pide el foco para la caja cada vez que se cita algo. */
  const [focus, setFocus] = useState(0);
  useEffect(() => {
    if (!cited) return;
    const { text: proposed, ...reference } = cited;
    draft.change(({ refs, text }) => ({
      // Lo que ya se estaba escribiendo no se pisa.
      text: text || (proposed ?? ''),
      refs: [...refs.filter(({ id }) => id !== piece.id), { ...reference, name: refs.find(({ id }) => id === piece.id)?.name }],
    }));
    setFocus((count) => count + 1);
    onCited();
  }, [cited]);
  return (
    <div className="sq-chat sq-chat-en-panel">
      <Composer label="Escribe sobre esta pieza" profile={profile} thread={thread} query={LAST} draft={draft} about={piece} focus={focus} onStop={onStop} onSent={onSent} />
    </div>
  );
}

const HELPER_ICON: Partial<Record<WorkHelper['status'], ReactNode>> = {
  'en-curso': <Giro />,
  hecho: <IconoEstado name="exito" />,
  fallido: <IconoEstado name="error" />,
};

/** Quienes ayudan en un trabajo. Cada uno se abre como un chat, un nivel más adentro. */
const Ayudantes = ({ helpers, onOpen }: { helpers: WorkHelper[]; onOpen: (id: string) => void }) => (
  <section className="sq-ayudantes" aria-label="Subagentes">
    {helpers.map((helper) => {
      const [word, tone] = WORK_STATUS[helper.status];
      return (
        <button key={helper.id} type="button" className="sq-ayudante" onClick={() => onOpen(helper.id)}>
          <span className={`sq-ayudante-estado sq-tono-${tone}`}>{HELPER_ICON[helper.status]}</span>
          <span className="sq-fila-texto">
            <span className="sq-fila-titulo etiqueta">{helper.title}</span>
            <span className="sq-fila-linea cuerpo">{helper.status === 'en-curso' ? helperLine(helper) : word}</span>
          </span>
          <Tiempo work={helper} />
          <Icono name="derecha" />
        </button>
      );
    })}
  </section>
);

/** Un subagente por dentro: lo que le pidieron, lo que hizo y con qué volvió. Lo que se escribe le llega a quien lo dirige. */
function Ayudante({ helper, said, active, onWrite, onBack, onClose }: { helper: WorkHelper; said: WorkDetail['messages']; active: boolean; onWrite?: (text: string, key: string) => Promise<unknown>; onBack: () => void; onClose: () => void }) {
  const { title, status, brief, steps, found, seconds } = helper;
  const [word, tone] = WORK_STATUS[status];
  const running = status === 'en-curso';
  return (
    <PanelLateral
      title={title}
      badge={<Insignia tone={tone}>{word}</Insignia>}
      follow={`${steps.length}-${said.length}-${status}`}
      onBack={onBack}
      onClose={onClose}
      footer={onWrite && <CajaTarea label="Escribe al productor sobre esto" onSend={onWrite} />}
    >
      {brief && <Dicho from="persona">{brief}</Dicho>}
      <Pasos steps={steps} active={running} seconds={seconds} />
      {running && (
        <div className="sq-avance" role="status">
          <span className="sq-actividad-ahora cuerpo">
            <span>{helperLine(helper)}</span>
            <Tiempo work={helper} />
          </span>
          <Progreso />
        </div>
      )}
      {found && (
        <section aria-label="Lo que encontró">
          <Dicho from="agente"><Markdown source={found} /></Dicho>
        </section>
      )}
      {(status === 'fallido' || status === 'detenido') && <p className="sq-tarea-nota cuerpo">{helperLine(helper)}</p>}
      {said.map(({ key, text, read }) => (
        <Dicho key={key} from="persona" note={read ? 'Leído' : active ? 'Lo lee al terminar este paso' : 'Terminó antes de leerlo'}>
          {text}
        </Dicho>
      ))}
    </PanelLateral>
  );
}
