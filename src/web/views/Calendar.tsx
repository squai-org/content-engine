import { type DragEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  channelId,
  createFromMaterial,
  DEFAULT_TIME,
  freeSlotsByDay,
  inGrid,
  type ItemView,
  localClock,
  NETWORK_LABEL,
  type Network,
  type Planning,
  zonedToUtc,
} from '../api.ts';
import { byDay, cell, dayKey, daysOf, inOrder, type Mode, spokenDay, step, titleOf, today } from '../agenda.ts';
import { dropped, Mini, Renglon, Resto, Tarjeta } from '../components/Agenda.tsx';
import { Boton } from '../components/Boton.tsx';
import { BotonIcono } from '../components/BotonIcono.tsx';
import { BotonProduccion, type CabeceraProps } from '../components/Cabecera.tsx';
import { Carga } from '../components/Carga.tsx';
import { useVideoUpload, VideoProgress } from '../components/CargaVideo.tsx';
import { Cuadro, FORMAT_ICON, NETWORK_ICON } from '../components/Ficha.tsx';
import { Icono } from '../components/Icono.tsx';
import { MenuAcciones } from '../components/MenuAcciones.tsx';
import { Mensaje } from '../components/Mensaje.tsx';
import { Giro } from '../components/Progreso.tsx';
import { Reprogramar } from '../components/Reprogramar.tsx';
import { Segmentado } from '../components/Segmentado.tsx';
import { LIST, type Place } from '../place.ts';
import { useVideoLimit } from '../video-upload.ts';
import './Calendar.css';

type Props = Pick<CabeceraProps, 'profiles' | 'profilesError' | 'onLoadProfiles' | 'onMenu' | 'tasks'> & {
  items: ItemView[];
  /** Las piezas ya llegaron; si no, por qué. */
  loaded: boolean;
  error: string;
  /** El perfil activo: dueño de lo que se crea sin filtrar por otro. */
  owner: string;
  /** La zona horaria del servidor: los días y las horas de las piezas se leen y se fijan en ella. */
  timezone: string;
  onOpen: (id: string, profile: string) => void;
  /** `profile` es el dueño que se propone, cuando no es el activo. */
  onCreate: (scheduledAt: string | null, profile?: string) => void;
  onChanged: () => void;
  /** Va a conectar otra vez las cuentas de un perfil. */
  onReconnect: (profile: string) => void;
  /** El día, el modo y el perfil consultados, que viven en la URL para poder volver a ellos. */
  place: Place;
  onPlace: (next: Partial<Place>) => void;
};

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const NETWORKS: Network[] = ['instagram', 'linkedin'];
const MODES: { value: Mode; label: string }[] = [
  { value: 'mes', label: 'Mes' },
  { value: 'semana', label: 'Semana' },
];
/** Cuántas piezas caben en la celda de un día. */
const FIT = 2;
/** Por debajo de este ancho la cabecera va en dos líneas, y del segundo, un día ya no muestra sus piezas: se elige. */
const ONE_LINE = 980;
const ROOMY = 720;

/** El ancho que le queda al Calendario entre los paneles. */
function useAncho() {
  const box = useRef<HTMLElement>(null);
  // Mientras se mide, el de la ventana: en un teléfono ya es el suyo, y el mes no se dibuja primero en grande.
  const [width, setWidth] = useState(window.innerWidth);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setWidth(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [box, width] as const;
}

/** Las publicaciones que esperan a que su cuenta se conecte otra vez, dichas en una línea. */
function waitingFor(items: ItemView[]): { text: string; profile: string } | null {
  const waiting = items.flatMap((item) => item.active_channels).filter((channel) => channel.status === 'esperando-reconexion');
  if (!waiting.length) return null;
  const accounts = new Map(waiting.map((channel) => [channelId(channel), `${NETWORK_LABEL[channel.network]} de ${channel.profile_name}`]));
  const what = new Intl.ListFormat('es').format(accounts.values());
  return {
    text: waiting.length === 1 ? `1 publicación espera a que reconectes ${what}. A las 24 horas pasa a error.` : `${waiting.length} publicaciones esperan a que reconectes ${what}. A las 24 horas pasan a error.`,
    profile: waiting[0].profile_id,
  };
}

/** Todo lo que sale y cuándo, por mes o por semana. Trae su propia cabecera: el filtro junta los perfiles. */
export function Calendar({ items, loaded, error, owner, timezone, profiles, profilesError, onLoadProfiles, onMenu, tasks, onOpen, onCreate, onChanged, onReconnect, place, onPlace }: Props) {
  const mode: Mode = place.week ? 'semana' : 'mes';
  const cursor = place.day ? cell(place.day) : today(timezone);
  const chosen = dayKey(cursor);
  const now = dayKey(today(timezone));
  const profile = place.profile ?? '';
  const [network, setNetwork] = useState<Network | ''>('');
  const [target, setTarget] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ item: ItemView; proposed: string | null } | null>(null);
  const [box, width] = useAncho();
  const narrow = width < ONE_LINE;
  const compact = width < ROOMY;

  // Los huecos libres son de un perfil, y solo se ven en la semana. Con cada refresco de las piezas se releen.
  const agenda = mode === 'semana' ? profile : '';
  const [planning, setPlanning] = useState<{ of: string; slots: Planning['slots']; error: string }>({ of: '', slots: [], error: '' });
  useEffect(() => {
    if (!agenda) return;
    let live = true;
    api<Planning>(`/profiles/${agenda}/planning`)
      .then(({ slots }) => live && setPlanning({ of: agenda, slots, error: '' }))
      // Los huecos que ya se veían siguen valiendo.
      .catch((failure: Error) => live && setPlanning((before) => ({ of: agenda, slots: before.of === agenda ? before.slots : [], error: failure.message })));
    return () => {
      live = false;
    };
  }, [agenda, items]);
  const slots = planning.of === agenda && agenda ? planning.slots : [];

  const videoInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ busy: boolean; error: string }>({ busy: false, error: '' });
  const video = useVideoUpload();
  const videoLimit = useVideoLimit(profile || owner);
  const born = (created: ItemView) => {
    onChanged();
    onOpen(created.id, created.profile_id);
  };
  /** La pieza nace del video o de la foto, a nombre del perfil filtrado o, sin filtro, del activo: se abre para seguirla. */
  const sendVideo = (file: File) => video.send<ItemView>(profile || owner, file, { target: 'new-piece' }, born);
  async function sendPhoto(file: File) {
    setPhoto({ busy: true, error: '' });
    try {
      const created = await createFromMaterial('photo', file, profile || owner);
      setPhoto({ busy: false, error: '' });
      born(created);
    } catch (failure) {
      setPhoto({ busy: false, error: (failure as Error).message });
    }
  }

  const shown = useMemo(() => items.filter((item) => inGrid(item, { profile: profile || undefined, network: network || undefined })), [items, profile, network]);
  const dated = useMemo(() => byDay(shown, timezone), [shown, timezone]);
  const undated = shown.filter((item) => !item.scheduled_at);
  const taken = items.filter((item) => inGrid(item, { profile: agenda })).flatMap((item) => item.scheduled_at ?? []);
  const free = freeSlotsByDay(slots, taken, new Date(), timezone);
  const days = useMemo(() => daysOf(mode, cell(chosen)), [mode, chosen]);
  const empty = loaded && (!agenda || planning.of === agenda) && !days.some((day) => dated.has(dayKey(day)) || free.has(dayKey(day)));
  const waiting = waitingFor(items);

  const open = (item: ItemView) => onOpen(item.id, item.profile_id);
  const move = (item: ItemView) => setMoving({ item, proposed: item.scheduled_at });
  const createOn = (day: string) => onCreate(zonedToUtc(day, DEFAULT_TIME, timezone).toISOString(), profile || undefined);
  const piece = { timezone, owned: !profile, onOpen: open };

  function drop(event: DragEvent, day: string) {
    event.preventDefault();
    setTarget(null);
    const item = items.find(({ id }) => id === dropped(event));
    if (!item?.allowed.date) return;
    const time = item.scheduled_at ? localClock(new Date(item.scheduled_at), timezone).time : DEFAULT_TIME;
    setMoving({ item, proposed: zonedToUtc(day, time, timezone).toISOString() });
  }
  /** Un día donde se sueltan piezas y, con doble clic en lo vacío, se crea una. */
  const landing = (day: string) => ({
    'data-suelta': target === day || undefined,
    onDragOver: (event: DragEvent) => {
      event.preventDefault();
      setTarget(day);
    },
    onDragLeave: () => setTarget((current) => (current === day ? null : current)),
    onDrop: (event: DragEvent) => drop(event, day),
    onDoubleClick: (event: { target: EventTarget }) => (event.target as Element).closest('button, [popover]') || createOn(day),
  });

  const numeral = (day: Date) => (
    <span className="sq-dia-numero" aria-current={dayKey(day) === now ? 'date' : undefined}>
      {day.getDate()}
    </span>
  );
  const nuevo = (day: Date) => (
    <button type="button" className="sq-dia-crear" aria-label={`Crear el ${spokenDay(day)}`} data-ayuda="Crear" onClick={() => createOn(dayKey(day))}>
      <Icono name="mas" />
    </button>
  );
  const hueco = (iso: string) => {
    const { date, time } = localClock(new Date(iso), timezone);
    return (
      <button key={iso} type="button" className="sq-hueco etiqueta" aria-label={`Crear en el hueco del ${spokenDay(cell(date))} a las ${time}`} onClick={() => onCreate(iso, profile)}>
        <Icono name="mas" />
        <span className="sq-hueco-libre">Libre</span>
        {time}
      </button>
    );
  };

  // También los que solo aparecen en una pieza: su dueño o el de una de sus cuentas.
  const known = new Map(
    [
      ...(profiles ?? []).map(({ id, name }) => [id, name]),
      ...items.flatMap((item) => [[item.profile_id, item.owner], ...item.active_channels.map((channel) => [channel.profile_id, channel.profile_name])]),
    ].map(([id, name]) => [id, name] as const),
  );
  const filter = [profile ? (known.get(profile) ?? 'Un perfil') : network ? '' : 'Todos los perfiles', network && NETWORK_LABEL[network]].filter(Boolean).join(' en ');
  // El perfil elegido pasa a ser el activo: el trabajo que se miraba por dentro en Producción puede no ser suyo.
  const elige = (id: string) => onPlace({ profile: id || undefined, work: place.work && LIST });
  const crear = (
    <MenuAcciones
      label="Crear"
      note={!profile && known.size > 1 && known.has(owner) ? `Queda en el perfil ${known.get(owner)}.` : undefined}
      trigger={(props) => (
        <span className="sq-agenda-crear">
          <Boton tone="principal" aria-label="Crear" {...props}>
            <Icono name="mas" />
            {!narrow && 'Crear'}
          </Boton>
        </span>
      )}
      actions={[
        { label: 'Nueva idea', icon: 'idea', onAct: () => onCreate(null) },
        { label: 'Desde un video', icon: 'camara', disabled: photo.busy || video.busy, onAct: () => videoInput.current?.click() },
        { label: 'Desde una foto', icon: 'imagen', disabled: photo.busy, onAct: () => photoInput.current?.click() },
      ]}
    />
  );
  const salto = (by: 1 | -1) => (
    <BotonIcono
      icon={by === 1 ? 'derecha' : 'izquierda'}
      label={`${mode === 'mes' ? 'Mes' : 'Semana'} ${by === 1 ? 'siguiente' : 'anterior'}`}
      onClick={() => onPlace({ day: dayKey(step(mode, cursor, by)) })}
    />
  );
  const hoy = (
    <Boton tone="texto" onClick={() => onPlace({ day: now })}>
      Hoy
    </Boton>
  );
  const controls = (
    <>
      <Segmentado label="Ver por" value={mode} options={MODES} onChange={(next) => onPlace({ week: next === 'semana' })} />
      {narrow && hoy}
      <MenuAcciones
        label="Filtrar"
        note={profilesError || (mode === 'semana' && !profile ? 'Con un perfil elegido se ven sus huecos libres.' : undefined)}
        trigger={({ onClick, ...props }) => (
          <button
            {...props}
            type="button"
            className="sq-selector"
            aria-label={`Filtrar: ${filter}`}
            onClick={(event) => {
              onClick?.(event);
              if (profilesError) void onLoadProfiles();
            }}
          >
            <span className="sq-selector-valor">{filter}</span>
            <span className="sq-selector-flecha">
              <Icono name="abajo" />
            </span>
          </button>
        )}
        groups={[
          { label: 'Perfil', actions: [['', 'Todos los perfiles'], ...known].map(([id, label]) => ({ label, checked: id === profile, onAct: () => elige(id) })) },
          { label: 'Red', actions: [{ label: 'Todas las redes', checked: !network, onAct: () => setNetwork('') }, ...NETWORKS.map((id) => ({ label: NETWORK_LABEL[id], icon: NETWORK_ICON[id], checked: id === network, onAct: () => setNetwork(id) }))] },
        ]}
      />
      {tasks && <BotonProduccion {...tasks} />}
    </>
  );

  const placeholder = (lines: number) => (
    <div className="sq-esqueleto sq-agenda-espera" aria-hidden="true">
      {Array.from({ length: lines }, (_, line) => (
        <i key={line} />
      ))}
    </div>
  );
  /** En qué días del mes se dibuja algo mientras carga. */
  const holds = (index: number) => [0, 2, 3, 5].includes((index * 3) % 7);
  const weekdays = (
    <div className="sq-agenda-dias nota" aria-hidden="true">
      {WEEKDAYS.map((name) => (
        <span key={name}>{compact ? name[0] : name}</span>
      ))}
    </div>
  );
  const loading = loaded ? {} : ({ role: 'status', 'aria-busy': true, 'aria-label': 'Cargando el calendario' } as const);
  const outside = (day: Date) => day.getMonth() !== cursor.getMonth() || undefined;

  const month = () => (
    <div className="sq-agenda-mes" {...loading}>
      {days.map((day, index) => {
        const key = dayKey(day);
        const here = dated.get(key) ?? [];
        if (!loaded)
          return (
            <div key={key} className="sq-dia" data-fuera={outside(day)}>
              <div className="sq-dia-titulo">
                {numeral(day)}
              </div>
              {holds(index) && placeholder(1)}
            </div>
          );
        return (
          <div key={key} className="sq-dia" data-fuera={outside(day)} {...landing(key)}>
            <div className="sq-dia-titulo">
              {numeral(day)}
              {here.length > FIT && <Resto {...piece} onMove={move} count={here.length - FIT} day={spokenDay(day)} items={here} />}
              {nuevo(day)}
            </div>
            {here.length > 0 && (
              <div className="sq-dia-piezas" data-sola={here.length === 1 || undefined}>
                {here.slice(0, FIT).map((item) => (
                  <Mini key={item.id} {...piece} item={item} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const week = () => (
    <div className="sq-agenda-semana" {...loading}>
      {days.map((day, index) => {
        const key = dayKey(day);
        return (
          <section key={key} className="sq-columna" aria-label={spokenDay(day)} {...landing(key)}>
            <div className="sq-dia-titulo">
              <span>{WEEKDAYS[index]}</span>
              {numeral(day)}
              {loaded && nuevo(day)}
            </div>
            {loaded ? inOrder(dated.get(key) ?? [], free.get(key) ?? []).map(({ at, item }) => (item ? <Tarjeta key={item.id} {...piece} item={item} onMove={move} /> : hueco(at))) : placeholder(4)}
          </section>
        );
      })}
    </div>
  );

  /** Lo de un día en renglones, con sus huecos. */
  const dayList = (day: Date) => {
    const key = dayKey(day);
    const here = dated.get(key) ?? [];
    const gaps = free.get(key) ?? [];
    return (
      <section key={key} className="sq-agenda-dia">
        <div className="sq-agenda-dia-titulo">
          <h2 className="subtitulo">{spokenDay(day)}</h2>
          {loaded && nuevo(day)}
        </div>
        {!loaded && placeholder(2)}
        {here.map((item) => (
          <Renglon key={item.id} {...piece} item={item} onMove={move} />
        ))}
        {gaps.length > 0 && <div className="sq-agenda-huecos">{gaps.map(hueco)}</div>}
        {loaded && !here.length && !gaps.length && <p className="cuerpo">Sin piezas</p>}
      </section>
    );
  };

  const smallMonth = () => (
    <>
      <div className="sq-agenda-mes" {...loading}>
        {days.map((day, index) => {
          const key = dayKey(day);
          const here = dated.get(key) ?? [];
          return (
            <button
              key={key}
              type="button"
              className="sq-dia"
              data-fuera={outside(day)}
              aria-pressed={key === chosen}
              aria-label={[spokenDay(day), loaded && (here.length === 1 ? '1 pieza' : `${here.length} piezas`)].filter(Boolean).join(', ')}
              onClick={() => onPlace({ day: key })}
            >
              {numeral(day)}
              {!loaded && holds(index) && placeholder(1)}
              {here[0] && <Cuadro image={here[0].assets[0] ?? null} icon={FORMAT_ICON[here[0].format]} />}
              {here.length > 1 && <span className="sq-dia-otras nota">+{here.length - 1}</span>}
            </button>
          );
        })}
      </div>
      {loaded && dayList(cursor)}
    </>
  );

  const span = mode === 'mes' ? `en ${cursor.toLocaleDateString('es', { month: 'long' })}` : 'esta semana';
  // En la forma compacta cada día ya dice que no tiene nada.
  const nothing = empty && !compact && <p className="sq-agenda-vacia etiqueta">{profile || network ? `Nada ${span} con este filtro` : `No hay piezas ${span}`}</p>;
  const file = (send: (file: File) => void) => (event: { target: HTMLInputElement }) => {
    const [picked] = event.target.files ?? [];
    if (picked) send(picked);
    event.target.value = '';
  };
  const grid: ReactNode = compact ? (mode === 'mes' ? smallMonth() : <div {...loading}>{days.map(dayList)}</div>) : mode === 'mes' ? month() : week();

  return (
    <section ref={box} className={`sq-agenda${compact ? ' sq-agenda-compacta' : ''}`}>
      <header className="sq-agenda-cabecera">
        <div className="sq-agenda-linea">
          {onMenu && <BotonIcono icon="lateral" label="Mostrar el menú" mirrored onClick={onMenu} />}
          <h1 className="titulo-3">{titleOf(mode, cursor, compact)}</h1>
          {salto(-1)}
          {!narrow && hoy}
          {salto(1)}
          <span className="sq-agenda-hueco" />
          {!narrow && controls}
          {crear}
        </div>
        {narrow && <div className="sq-agenda-linea sq-agenda-controles">{controls}</div>}
      </header>
      <input ref={videoInput} type="file" accept=".mp4,.mov,.m4v,.webm,video/*" hidden onChange={file(sendVideo)} />
      <input ref={photoInput} type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" hidden onChange={file((picked) => void sendPhoto(picked))} />
      <div className="sq-agenda-cuerpo">
        <div className="sq-agenda-avisos">
          {photo.busy && (
            <p className="sq-agenda-subida cuerpo" role="status">
              <Giro />
              Subiendo la foto
            </p>
          )}
          {photo.error && <Mensaje tone="error">{photo.error}</Mensaje>}
          <VideoProgress upload={video} limit={videoLimit} />
          {waiting && (
            <Mensaje tone="advertencia" action={{ label: 'Reconectar', onAct: () => onReconnect(waiting.profile) }}>
              {waiting.text}
            </Mensaje>
          )}
          {agenda && planning.of === agenda && planning.error && <Mensaje tone="error">{planning.error}</Mensaje>}
          {!loaded && error && <Carga label="Cargando el calendario" error={error} onRetry={onChanged} />}
        </div>
        {undated.length > 0 && (
          <section className="sq-agenda-sin-fecha" aria-label="Sin fecha">
            <h2 className="etiqueta">
              Sin fecha <span>{undated.length}</span>
            </h2>
            {undated.map((item) => (
              <Mini key={item.id} {...piece} item={item} />
            ))}
          </section>
        )}
        {(loaded || !error) && (
          <>
            {mode === 'mes' && weekdays}
            {grid}
            {nothing}
          </>
        )}
      </div>
      {moving && <Reprogramar {...moving} timezone={timezone} onClose={() => setMoving(null)} onMoved={onChanged} />}
    </section>
  );
}
