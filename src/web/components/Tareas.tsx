import { type ReactNode, useEffect, useState } from 'react';
import { api, type ConversationView, type CopyRef, FORMAT_LABEL, type Hook, type ItemView, type Pending, principalOf, WEEKDAYS, type Work, type WorkBoard, type WorkDetail, type WorkHelper } from '../api.ts';
import { exchangesAbout, useThread } from '../hilo.ts';
import { helperLine, isActive, useWorkDetail, WORK_STATUS, workLine, workTitle } from '../trabajo.ts';
import { Markdown } from '../ui.tsx';
import { spent } from '../writing.ts';
import { Hecho } from './Actividad.tsx';
import { Boton } from './Boton.tsx';
import { CajaTarea } from './CajaTarea.tsx';
import { Icono, type IconoName } from './Icono.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import { PanelLateral } from './PanelLateral.tsx';
import { Progreso } from './Progreso.tsx';
import './Tareas.css';
import { Avance, Miniatura, Tiempo } from './Trabajo.tsx';

/** Una idea no espera a la persona: se le sugiere. */
export const waits = ({ item }: Pending) => item.status !== 'idea';

/** Cuántas piezas y propuestas de una rutina esperan a la persona. */
export const waitingIn = ({ pending, proposals }: WorkBoard) => pending.filter(waits).length + proposals.length;

const WAITING: Partial<Record<ItemView['status'], [string, Tono]>> = {
  preproduccion: ['Por aprobar', 'advertencia'],
  'esperando-material': ['Falta material', 'advertencia'],
  revision: ['Por aprobar', 'advertencia'],
  error: ['Falló', 'error'],
};
const statusOf = ({ status }: ItemView): [string, Tono] => WAITING[status] ?? ['Por revisar', 'advertencia'];

const shortDate = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('es', { timeZone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** Hace cuánto, en corto. */
function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `${minutes} min`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} d`;
}

/** El aro de estado: gira mientras corre, queda abierto mientras espera a la persona y se cierra al terminar. Lo programado lleva un reloj. */
type AroState = 'espera' | 'curso' | 'turno' | 'hecho' | 'fallido' | 'detenido' | 'idea' | 'programada';
const ARO: Record<Work['status'], AroState> = { 'en-curso': 'curso', 'en-espera': 'turno', reintento: 'turno', hecho: 'hecho', fallido: 'fallido', detenido: 'detenido' };
const ARO_ICON: Partial<Record<AroState, IconoName>> = { hecho: 'hecho', fallido: 'alerta', programada: 'reloj' };
const Aro = ({ state }: { state: AroState }) => (
  <span className={`sq-aro sq-aro-${state}`} aria-hidden="true">
    {ARO_ICON[state] && <Icono name={ARO_ICON[state]} />}
  </span>
);

type RowProps = { aro: AroState; title: string; state?: [string, Tono]; line: string; end?: ReactNode; current?: boolean; onOpen: () => void };

/** Una tarea en la lista: su aro, su nombre y qué pasa con ella en una línea. */
const Fila = ({ aro, title, state, line, end, current, onOpen }: RowProps) => (
  <button type="button" className="sq-fila" aria-current={current || undefined} onClick={onOpen}>
    <Aro state={aro} />
    <span className="sq-fila-texto">
      <span className="sq-fila-titulo etiqueta">{title}</span>
      <span className="sq-fila-linea cuerpo">
        {state && (
          <>
            <span className={`sq-tono-${state[1]}`}>{state[0]}</span>
            {line && <span aria-hidden="true"> · </span>}
          </>
        )}
        {line}
      </span>
    </span>
    {end && <span className="sq-fila-fin nota">{end}</span>}
  </button>
);

function Grupo({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  if (!count) return null;
  return (
    <section className="sq-grupo" aria-label={title}>
      <button type="button" className="sq-grupo-titulo" aria-expanded={open} onClick={() => setOpen(!open)}>
        {title}
        <span className="sq-grupo-cuenta">{count}</span>
        <Icono name="abajo" />
      </button>
      {open && <div className="sq-grupo-filas">{children}</div>}
    </section>
  );
}

const Vacio = ({ children }: { children: ReactNode }) => <p className="sq-tareas-vacio cuerpo">{children}</p>;

type Props = {
  profile: string;
  timezone: string;
  board: WorkBoard | null;
  /** Si las tareas no se pudieron leer. */
  failure: string;
  /** Las piezas de todos los perfiles. */
  items: ItemView[];
  /** La que se mira por dentro; sin ella, la lista. */
  selected: string | null;
  /** La pieza abierta en el centro. */
  piece?: string;
  /** Al cambiar, lo que se dijo de la pieza se vuelve a leer. */
  pulse: unknown;
  onSelect: (id: string | null) => void;
  /** Abre la pieza en el centro. */
  onPiece: (item: string, copy?: CopyRef | null) => void;
  /** Abre el hilo donde una rutina dejó su propuesta. */
  onThread: (id: string) => void;
  /** Abre la pieza completa, para completarla o corregirla. */
  onEdit: (item: string) => void;
  /** Se detuvo, se repitió, se produjo o se escribió algo. */
  onChanged: () => void;
  onClose: () => void;
};

/** Lo que espera a la persona, lo que hacen los agentes y lo que viene, a la derecha. Al elegir una tarea se ve por dentro. */
export function Tareas({ selected, ...props }: Props) {
  return selected ? <Tarea key={selected} id={selected} {...props} /> : <Lista {...props} />;
}

const TABS = ['Todas', 'Sugeridas', 'Programadas'] as const;

function Lista(props: Omit<Props, 'selected'>) {
  const { board, failure, onClose } = props;
  const [tab, setTab] = useState<(typeof TABS)[number]>('Todas');
  return (
    <PanelLateral
      title="Tareas"
      onClose={onClose}
      filters={
        <div className="sq-tareas-filtros" role="group" aria-label="Filtrar tareas">
          {TABS.map((each) => (
            <button key={each} type="button" className="sq-tareas-filtro" aria-pressed={each === tab} onClick={() => setTab(each)}>
              {each}
            </button>
          ))}
        </div>
      }
    >
      {!board ? (
        <p className={failure ? 'sq-tarea-error cuerpo' : 'sq-tareas-vacio cuerpo'} role={failure ? 'alert' : 'status'}>
          {failure || 'Cargando las tareas…'}
        </p>
      ) : tab === 'Todas' ? (
        <Todas {...props} board={board} />
      ) : tab === 'Sugeridas' ? (
        <Sugeridas {...props} board={board} />
      ) : (
        <Programadas {...props} />
      )}
    </PanelLateral>
  );
}

type ListProps = Omit<Props, 'selected' | 'board'>;

function Todas({ board, timezone, onSelect, onThread }: ListProps & { board: WorkBoard }) {
  const pending = board.pending.filter(waits);
  const active = [...board.running, ...board.waiting];
  if (!waitingIn(board) && !active.length && !board.ended.length) return <Vacio>No hay nada pendiente.</Vacio>;
  const row = (work: Work) => (
    <Fila
      key={work.id}
      aro={ARO[work.status]}
      title={workTitle(work)}
      state={work.status === 'hecho' || work.status === 'en-curso' ? undefined : WORK_STATUS[work.status]}
      line={workLine(work)}
      end={work.status === 'en-curso' ? <Tiempo work={work} /> : undefined}
      onOpen={() => onSelect(work.id)}
    />
  );
  return (
    <>
      <Grupo title="Te esperan" count={waitingIn(board)}>
        {board.proposals.map(({ id, title, updated_at }) => (
          <Fila key={id} aro="espera" title={title} state={['Rutina', 'advertencia']} line="Responder al coordinador" end={ago(updated_at)} onOpen={() => onThread(id)} />
        ))}
        {pending.map(({ item, reason }) => (
          <Fila
            key={item.id}
            aro="espera"
            title={item.title}
            state={statusOf(item)}
            line={[reason, item.scheduled_at && shortDate(item.scheduled_at, timezone)].filter(Boolean).join(' · ')}
            end={ago(item.updated_at)}
            onOpen={() => onSelect(`pieza-${item.id}`)}
          />
        ))}
      </Grupo>
      <Grupo title="En curso" count={active.length}>{active.map(row)}</Grupo>
      <Grupo title="Terminadas hoy" count={board.ended.length}>{board.ended.map(row)}</Grupo>
    </>
  );
}

/** Las ideas del perfil: producir una la pone en curso. */
function Sugeridas({ board, timezone, onEdit, onChanged }: ListProps & { board: WorkBoard }) {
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
  if (!ideas.length) return <Vacio>No hay ideas por producir.</Vacio>;
  return (
    <>
      {failure && (
        <p className="sq-tarea-error cuerpo" role="alert">
          {failure}
        </p>
      )}
      <div className="sq-grupo-filas">
        {ideas.map(({ item }) => (
          <div key={item.id} className="sq-fila-con-boton">
            <Fila aro="idea" title={item.title} line={[FORMAT_LABEL[item.format], item.scheduled_at && shortDate(item.scheduled_at, timezone)].filter(Boolean).join(' · ')} onOpen={() => onEdit(item.id)} />
            {item.allowed.runs.includes('produce') && (
              <Boton disabled={busy !== ''} aria-label={`Producir «${item.title}»`} onClick={() => produce(item.id)}>
                Producir
              </Boton>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

/** Lo que va a salir y las rutinas de cada semana, en orden. */
function Programadas({ items, profile, timezone, onPiece }: ListProps) {
  const [routines, setRoutines] = useState<Hook[]>([]);
  useEffect(() => {
    let live = true;
    api<Hook[]>('/hooks').then((hooks) => live && setRoutines(hooks.filter(({ trigger, enabled }) => trigger === 'weekly' && enabled))).catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const next = items
    .filter((item) => item.profile_id === profile && item.status === 'aprobada' && item.scheduled_at)
    .sort((a, b) => (a.scheduled_at as string).localeCompare(b.scheduled_at as string));
  if (!next.length && !routines.length) return <Vacio>No hay nada programado.</Vacio>;
  return (
    <div className="sq-grupo-filas">
      {next.map((item) => (
        <Fila key={item.id} aro="programada" title={item.title} line={`${FORMAT_LABEL[item.format]} · ${shortDate(item.scheduled_at as string, timezone)}`} onOpen={() => onPiece(item.id)} />
      ))}
      {routines.map(({ id, name, weekday, time }) => (
        <div key={id} className="sq-fila sq-fila-quieta">
          <Aro state="programada" />
          <span className="sq-fila-texto">
            <span className="sq-fila-titulo etiqueta">{name}</span>
            <span className="sq-fila-linea cuerpo">{[weekday !== null && `Cada ${WEEKDAYS[weekday].toLowerCase()}`, time].filter(Boolean).join(', ')}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

const Dicho = ({ from, about, note, children }: { from: 'persona' | 'agente'; about?: string | null; note?: string; children: ReactNode }) => (
  <div className={`sq-dicho sq-dicho-${from}`}>
    {about && <span className="sq-dicho-cita nota">Sobre {about}</span>}
    <div className="sq-dicho-texto cuerpo">{children}</div>
    {note && <span className="sq-dicho-nota nota">{note}</span>}
  </div>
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

function FilaPieza({ piece, line, current, onOpen }: { piece: { version: number; image: string | null }; line: string; current: boolean; onOpen: () => void }) {
  return (
    <button type="button" className="sq-curso" aria-current={current || undefined} onClick={onOpen}>
      <Miniatura image={piece.image} />
      <span className="sq-fila-texto">
        <span className="sq-fila-titulo etiqueta">{piece.version ? `Versión ${piece.version}` : 'Ver la pieza'}</span>
        {line && <span className="sq-fila-linea cuerpo">{line}</span>}
      </span>
      <Icono name="derecha" />
    </button>
  );
}

/** Una tarea por dentro: lo que se encargó, lo que se hizo, lo que se dijo y una caja para escribir. */
function Tarea({ id, profile, timezone, board, items, piece: openedPiece, pulse, onSelect, onPiece, onEdit, onChanged, onClose }: Omit<Props, 'selected' | 'failure' | 'onThread'> & { id: string }) {
  const listed = [...(board?.running ?? []), ...(board?.waiting ?? [])].some((work) => work.id === id);
  const { value: work, error, set } = useWorkDetail(profile, id, String(listed));
  const waiting = board?.pending.filter(waits).find(({ item }) => `pieza-${item.id}` === id);
  const item = items.find((each) => `pieza-${each.id}` === id) ?? waiting?.item;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  /** El subagente que se mira por dentro. */
  const [inside, setInside] = useState<string | null>(null);
  const pieceId = work?.piece?.id ?? item?.id;
  const base = `/profiles/${profile}/conversations/${principalOf(profile)}`;
  const { thread, setThread } = useThread(pieceId ? `${base}?ultimos=60` : null, pulse);
  const said = pieceId && thread ? exchangesAbout(thread.messages, pieceId) : [];

  async function act(run: () => Promise<WorkDetail | void>) {
    setBusy(true);
    setFailure('');
    try {
      const next = await run();
      // Un trabajo de la semana se repite como otro.
      if (next?.id === id) set(next);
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
  /** Cuando nadie trabaja en ella, lo escrito le llega al coordinador en Estudio, con la pieza citada. */
  const tell = async (text: string, key: string) => {
    setThread(await api<ConversationView>(`${base}/messages?ultimos=60`, 'POST', { text, key, refs: [{ kind: 'pieza', id: pieceId }], attachments: [] }));
    onChanged();
  };
  const back = () => onSelect(null);

  if (!work && !item) {
    return (
      <PanelLateral title="Tarea" onBack={back} onClose={onClose}>
        <p className={error ? 'sq-tarea-error cuerpo' : 'sq-tareas-vacio cuerpo'} role={error ? 'alert' : 'status'}>
          {error || 'Cargando la tarea…'}
        </p>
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
  const [word, tone] = waiting && !active ? statusOf(waiting.item) : work ? WORK_STATUS[work.status] : ['Pendiente', 'neutra' as const];
  const problem = failure || work?.error || (item ? '' : error);
  const seen = work?.piece ?? (item && { id: item.id, version: item.iteration, image: item.assets[0] ?? null });
  const show = () => seen && onPiece(seen.id, work?.copy);
  const material = item?.status === 'esperando-material';
  const pieceRow = seen && item?.status !== 'idea' && (
    <FilaPieza
      piece={seen}
      line={item ? [FORMAT_LABEL[item.format], item.scheduled_at && shortDate(item.scheduled_at, timezone)].filter(Boolean).join(' · ') : ''}
      current={openedPiece === seen.id}
      onOpen={show}
    />
  );
  return (
    <PanelLateral
      title={title}
      badge={<Insignia tone={tone}>{word}</Insignia>}
      onBack={back}
      onClose={onClose}
      follow={`${work?.steps.length ?? 0}-${work?.messages.length ?? 0}-${work?.helpers.length ?? 0}-${said.map(({ reply }) => reply?.id ?? 0).join()}`}
      footer={
        work?.can.write ? (
          <CajaTarea label={id.startsWith('pieza-') ? 'Escribe al productor' : 'Escribe sobre esta tarea'} onSend={(text, key) => write(text, key)} onStop={work.can.stop && !busy ? () => ask('stop') : undefined} />
        ) : (
          pieceId && !active && <CajaTarea label="Escribe sobre esta tarea" onSend={tell} />
        )
      }
    >
      {work?.brief && <Dicho from="persona">{work.brief}</Dicho>}
      {active && pieceRow}
      {work && <Pasos steps={work.steps} active={active} seconds={work.seconds} />}
      {work && work.helpers.length > 0 && <Ayudantes helpers={work.helpers} onOpen={setInside} />}
      {work?.messages.map(({ key, about, text, read }) => (
        <Dicho key={key} from="persona" about={about} note={read ? 'Leído' : active ? 'Lo lee al terminar este paso' : 'Terminó antes de leerlo'}>
          {text}
        </Dicho>
      ))}
      {active && work && <div role="status"><Avance work={work} /></div>}
      {!active && pieceRow}
      {!active && waiting && <Dicho from="agente">{waiting.reason}.</Dicho>}
      {!active && !waiting && work && work.status !== 'fallido' && <p className="sq-tareas-vacio cuerpo">{workLine(work)}</p>}
      {problem && (
        <p className="sq-tarea-error cuerpo" role="alert">
          {problem}
        </p>
      )}
      {said.map(({ said: message, reply }) => (
        <div key={message.id} className="sq-intercambio">
          <Dicho from="persona" note={message.status === 'pendiente' ? 'En Estudio, esperando respuesta' : message.status === 'fallido' ? 'Sin respuesta' : undefined}>{message.text}</Dicho>
          {reply && <Dicho from="agente"><Markdown source={reply.text} /></Dicho>}
        </div>
      ))}
      {(work?.can.retry || (active && work?.can.stop && !work.can.write) || (waiting && !active)) && (
        <div className="sq-tarea-acciones">
          {waiting && !active && (
            <Boton tone="principal" onClick={() => (material ? onEdit(waiting.item.id) : show())}>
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

/** Quienes ayudan en una tarea. Cada uno se abre como un chat, un nivel más adentro. */
const Ayudantes = ({ helpers, onOpen }: { helpers: WorkHelper[]; onOpen: (id: string) => void }) => (
  <section className="sq-ayudantes" aria-label="Subagentes">
    {helpers.map((helper) => (
      <Fila
        key={helper.id}
        aro={ARO[helper.status]}
        title={helper.title}
        state={helper.status === 'en-curso' ? undefined : WORK_STATUS[helper.status]}
        line={helper.status === 'en-curso' ? helperLine(helper) : ''}
        end={<Tiempo work={helper} />}
        onOpen={() => onOpen(helper.id)}
      />
    ))}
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
      {(status === 'fallido' || status === 'detenido') && <p className="sq-tareas-vacio cuerpo">{helperLine(helper)}</p>}
      {said.map(({ key, text, read }) => (
        <Dicho key={key} from="persona" note={read ? 'Leído' : active ? 'Lo lee al terminar este paso' : 'Terminó antes de leerlo'}>
          {text}
        </Dicho>
      ))}
    </PanelLateral>
  );
}
