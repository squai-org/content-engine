import { type DragEvent, Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  channelId,
  createFromMaterial,
  DAY_MS,
  DEFAULT_TIME,
  FORMAT_LABEL,
  freeSlotsByDay,
  type GridFilter,
  guionText,
  inGrid,
  type ItemChannel,
  type ItemView,
  localClock,
  NETWORK_LABEL,
  type Network,
  type Pending,
  type Planning,
  type Profile,
  STATUS_LABEL,
  zonedToUtc,
} from '../api.ts';
import { Boton } from '../components/Boton.tsx';
import { Carga } from '../components/Carga.tsx';
import { limitText, useVideoUpload, VideoProgress } from '../components/CargaVideo.tsx';
import { useVideoLimit } from '../video-upload.ts';
import { Esqueleto } from '../components/Esqueleto.tsx';
import { Reprogramar } from '../components/Reprogramar.tsx';
import { Selector } from '../components/Selector.tsx';
import type { Place } from '../place.ts';
import { Icon, Segmented, Thumb } from '../ui.tsx';
import './Calendar.css';

type Mode = 'mes' | 'semana';
type Props = {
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
  /** El día, el modo y el perfil consultados, que viven en la URL para poder volver a ellos. */
  place: Place;
  onPlace: (next: Partial<Place>) => void;
};

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const WAITING = 'esperando-reconexion';

function channelLabel(channel: ItemChannel): string {
  return `${channel.profile_name} en ${NETWORK_LABEL[channel.network]}`;
}

/** Los perfiles y canales que aparecen en las piezas: las opciones del filtro. */
function filterOptions(items: ItemView[]) {
  const profiles = new Map<string, string>();
  const channels = new Map<string, ItemChannel>();
  for (const item of items) {
    profiles.set(item.profile_id, item.owner);
    for (const channel of item.active_channels) {
      profiles.set(channel.profile_id, channel.profile_name);
      channels.set(channelId(channel), channel);
    }
  }
  return { profiles: [...profiles], channels: [...channels.values()] };
}

function startOfWeek(date: Date): Date {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/**
 * Las celdas son fechas de calendario sin zona: un Date a medianoche local cuyo año, mes y día
 * son los de la celda. Las piezas se ubican por la fecha que marca su hora en la zona del servidor.
 */
function dayKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** La celda de un día civil (YYYY-MM-DD). */
function cell(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}

/** Hoy en la zona del servidor, como celda del calendario. */
function today(timezone: string): Date {
  return cell(localClock(new Date(), timezone).date);
}

export function Calendar({ items, loaded, error, owner, timezone, onOpen, onCreate, onChanged, place, onPlace }: Props) {
  const mode: Mode = place.week ? 'semana' : 'mes';
  const cursor = place.day ? cell(place.day) : today(timezone);
  const profile = place.profile ?? '';
  const setCursor = (day: Date) => onPlace({ day: dayKey(day) });
  const [target, setTarget] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ item: ItemView; proposed: string | null } | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [slots, setSlots] = useState<Planning['slots']>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [agendaError, setAgendaError] = useState('');
  const agenda = mode === 'semana' ? profile : '';

  useEffect(() => {
    api<Profile[]>('/profiles').then(setProfiles).catch(() => {});
  }, []);
  useEffect(() => {
    setSlots([]);
    setPending([]);
    setAgendaError('');
  }, [agenda]);
  // Con cada refresco de las piezas se releen los pendientes del perfil.
  useEffect(() => {
    if (!agenda) return;
    let live = true;
    Promise.all([api<Planning>(`/profiles/${agenda}/planning`), api<Pending[]>(`/profiles/${agenda}/pending`)])
      .then(([planning, waiting]) => {
        if (!live) return;
        setSlots(planning.slots);
        setPending(waiting);
        setAgendaError('');
      })
      .catch((failure) => live && setAgendaError((failure as Error).message));
    return () => {
      live = false;
    };
  }, [agenda, items]);
  const [channel, setChannel] = useState('');
  const videoInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const [fromMaterial, setFromMaterial] = useState<{ busy: 'photo' | null; error: string }>({ busy: null, error: '' });

  const video = useVideoUpload();
  const videoLimit = useVideoLimit(profile || owner);
  const sendFromVideo = (file: File) =>
    video.send<ItemView>(profile || owner, file, { target: 'new-piece' }, (created) => {
      onChanged();
      onOpen(created.id, created.profile_id);
    });

  /** La pieza nace del video o de la foto, a nombre del perfil filtrado o, sin filtro, del activo: el planner la completa y se abre para seguirla. */
  async function sendMaterial(kind: 'photo', file: File) {
    setFromMaterial({ busy: kind, error: '' });
    try {
      const created = await createFromMaterial(kind, file, profile || owner);
      setFromMaterial({ busy: null, error: '' });
      onChanged();
      onOpen(created.id, created.profile_id);
    } catch (failure) {
      setFromMaterial({ busy: null, error: (failure as Error).message });
    }
  }
  const todayKey = dayKey(today(timezone));
  const options = useMemo(() => filterOptions(items), [items]);
  const shown = useMemo(() => {
    const [owner, network] = channel.split('/');
    const filter: GridFilter = channel ? { profile: owner, network: network as Network } : { profile: profile || undefined };
    return items.filter((item) => inGrid(item, filter));
  }, [items, profile, channel]);
  // Los canales con publicaciones esperando reconexión, con cuántas: el aviso para reconectarlos a tiempo.
  const waiting = new Map<string, { channel: ItemChannel; count: number }>();
  for (const entry of items.flatMap((item) => item.active_channels).filter((entry) => entry.status === WAITING)) {
    const current = waiting.get(channelId(entry));
    waiting.set(channelId(entry), { channel: entry, count: (current?.count ?? 0) + 1 });
  }

  const days = useMemo(() => {
    if (mode === 'semana') {
      const start = startOfWeek(cursor);
      return Array.from({ length: 7 }, (_, index) => addDays(start, index));
    }
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const start = startOfWeek(first);
    const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
    const weeks = Math.ceil((Math.round((last.getTime() - start.getTime()) / DAY_MS) + 1) / 7);
    return Array.from({ length: weeks * 7 }, (_, index) => addDays(start, index));
  }, [mode, cursor]);

  const byDay = useMemo(() => {
    const map = new Map<string, ItemView[]>();
    for (const item of shown) {
      if (!item.scheduled_at) continue;
      const key = localClock(new Date(item.scheduled_at), timezone).date;
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return map;
  }, [shown, timezone]);

  const unscheduled = shown.filter((item) => !item.scheduled_at);

  /** Los huecos de la planificación del perfil que ninguna de sus piezas ocupa, por día. */
  const taken = items.filter((item) => inGrid(item, { profile: agenda })).flatMap((item) => item.scheduled_at ?? []);
  const free = freeSlotsByDay(agenda ? slots : [], taken, new Date(), timezone);

  function move(step: number) {
    const next = new Date(cursor);
    if (mode === 'mes') next.setMonth(next.getMonth() + step, 1);
    else next.setDate(next.getDate() + step * 7);
    setCursor(next);
  }

  async function drop(event: DragEvent, day: Date) {
    event.preventDefault();
    setTarget(null);
    const item = items.find((entry) => entry.id === event.dataTransfer.getData('text/plain'));
    if (!item?.allowed.date) return;
    const time = item.scheduled_at ? localClock(new Date(item.scheduled_at), timezone).time : DEFAULT_TIME;
    setMoving({ item, proposed: zonedToUtc(dayKey(day), time, timezone).toISOString() });
  }

  function createOn(day: Date) {
    onCreate(zonedToUtc(dayKey(day), DEFAULT_TIME, timezone).toISOString(), profile || undefined);
  }

  const title =
    mode === 'mes'
      ? cursor.toLocaleDateString('es', { month: 'long', year: 'numeric' })
      : `${days[0].toLocaleDateString('es', { day: 'numeric', month: 'short' })} – ${days[6].toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })}`;

  return (
    <section className={`view${mode === 'semana' ? ' sq-agenda-semana' : ''}`}>
      <header className="toolbar">
        <h1 className="title">{title}</h1>
        <div className="spacer" />
        <Segmented
          value={mode}
          options={[
            { value: 'mes', label: 'Mes' },
            { value: 'semana', label: 'Semana' },
          ]}
          onChange={(next) => onPlace({ week: next === 'semana' })}
        />
        <div className="segmented">
          <button type="button" onClick={() => move(-1)} aria-label="Anterior">
            <Icon name="left" size={14} />
          </button>
          <button type="button" onClick={() => setCursor(today(timezone))}>
            Hoy
          </button>
          <button type="button" onClick={() => move(1)} aria-label="Siguiente">
            <Icon name="right" size={14} />
          </button>
        </div>
        <Selector
          label="Filtrar por perfil"
          value={profile}
          options={[
            { value: '', label: 'Todos los perfiles' },
            // Los que aparecen en las piezas y los que aún no tienen ninguna: también tienen huecos.
            ...[...new Map([...profiles.map(({ id, name }) => [id, name] as const), ...options.profiles])].map(([value, label]) => ({ value, label })),
          ]}
          onChange={(next) => {
            onPlace({ profile: next || undefined });
            setChannel('');
          }}
        />
        <Selector
          label="Filtrar por canal"
          value={channel}
          options={[
            { value: '', label: 'Todos los canales' },
            ...options.channels
              .filter((entry) => !profile || entry.profile_id === profile)
              .map((entry) => ({ value: channelId(entry), label: channelLabel(entry) })),
          ]}
          onChange={setChannel}
        />
        <input
          ref={videoInput}
          type="file"
          accept=".mp4,.mov,.m4v,.webm,video/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) sendFromVideo(file);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={fromMaterial.busy !== null || video.busy}
          title={`Sube un video grabado ${limitText(videoLimit)}: el planner completa la pieza y la ubica en la parrilla`}
          onClick={() => videoInput.current?.click()}
        >
          {video.busy ? 'Subiendo video…' : 'Desde video'}
        </button>
        <input
          ref={photoInput}
          type="file"
          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void sendMaterial('photo', file);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={fromMaterial.busy !== null}
          title="Sube una foto: el planner la mira, completa la pieza y la ubica en la parrilla"
          onClick={() => photoInput.current?.click()}
        >
          {fromMaterial.busy === 'photo' ? 'Subiendo foto…' : 'Desde foto'}
        </button>
        <button type="button" className="primary" onClick={() => onCreate(null)}>
          <Icon name="plus" size={14} />
          Nueva idea
        </button>
      </header>
      {fromMaterial.error && <p className="banner error flush">{fromMaterial.error}</p>}
      <VideoProgress upload={video} limit={videoLimit} />
      {[...waiting.values()].map(({ channel: entry, count }) => (
        <p key={channelId(entry)} className="banner warning flush">
          {count === 1 ? '1 publicación espera' : `${count} publicaciones esperan`} a que se reconecte {channelLabel(entry)}.
          Reconéctalo en Perfiles: lo que lleve más de 24 horas de atraso pasa a error.
        </p>
      ))}
      {unscheduled.length > 0 && (
        <div className="tray">
          <span className="tray-label">Sin fecha</span>
          {unscheduled.map((item) => (
            <Chip key={item.id} item={item} onOpen={onOpen} timezone={timezone} />
          ))}
        </div>
      )}
      {mode === 'semana' && !profile && <p className="sq-agenda-nota nota">Filtra por un perfil para ver sus huecos libres y sus pendientes.</p>}
      {agendaError && <p className="banner error flush">{agendaError}</p>}
      {!loaded && error && <Carga label="Cargando las piezas" error={error} onRetry={onChanged} />}
      {pending.length > 0 && (
        <div className="sq-agenda-pendientes">
          <span className="etiqueta">Pendientes</span>
          {pending.map(({ item, reason }) => (
            <Boton key={item.id} tone="texto" onClick={() => onOpen(item.id, item.profile_id)}>
              {item.title} · {reason}
            </Boton>
          ))}
        </div>
      )}
      <div className="weekdays">
        {WEEKDAYS.map((name) => (
          <div key={name}>{name}</div>
        ))}
      </div>
      <div className={`grid ${mode}`} aria-busy={!loaded && !error}>
        {days.map((day, index) => {
          const key = dayKey(day);
          const outside = mode === 'mes' && day.getMonth() !== cursor.getMonth();
          return (
            <div
              key={key}
              className={`day${outside ? ' outside' : ''}${target === key ? ' target' : ''}`}
              onDragOver={(event) => {
                event.preventDefault();
                setTarget(key);
              }}
              onDragLeave={() => setTarget((current) => (current === key ? null : current))}
              onDrop={(event) => drop(event, day)}
              onDoubleClick={() => createOn(day)}
            >
              <div className={`day-number${key === todayKey ? ' today' : ''}`}>
                {mode === 'semana' ? day.toLocaleDateString('es', { weekday: 'short', day: 'numeric' }) : day.getDate()}
              </div>
              {/* La rejilla ya se conoce: el esqueleto va solo donde van las piezas, y se anuncia una vez. */}
              {!loaded && !error && [0, 2, 4].includes(index % 7) && (
                <div aria-hidden={index > 0 || undefined}>
                  <Esqueleto label="Cargando las piezas" shape="chip" />
                </div>
              )}
              {(byDay.get(key) ?? []).map((item) => (
                <Fragment key={item.id}>
                  <Chip item={item} onOpen={onOpen} timezone={timezone} large={mode === 'semana'} />
                  {mode === 'semana' && item.allowed.date && (
                    <span className="sq-agenda-accion">
                      <Boton tone="texto" aria-label={`Reprogramar ${item.title}`} onClick={() => setMoving({ item, proposed: item.scheduled_at })}>
                        Reprogramar
                      </Boton>
                    </span>
                  )}
                </Fragment>
              ))}
              {(free.get(key) ?? []).map((iso) => (
                <Boton key={iso} onClick={() => onCreate(iso, profile)} aria-label={`Crear en el hueco del ${key} a las ${localClock(new Date(iso), timezone).time}`}>
                  Libre · {localClock(new Date(iso), timezone).time}
                </Boton>
              ))}
            </div>
          );
        })}
      </div>
      {moving && <Reprogramar {...moving} timezone={timezone} onClose={() => setMoving(null)} onMoved={onChanged} />}
    </section>
  );
}

function Chip({
  item,
  onOpen,
  timezone,
  large,
}: {
  item: ItemView;
  onOpen: (id: string, profile: string) => void;
  timezone: string;
  large?: boolean;
}) {
  const script = item.status === 'esperando-material' && item.spec ? guionText(item.spec) : '';
  return (
    <button
      type="button"
      draggable
      className={`chip s-${item.status}${large ? ' large' : ''}`}
      title={`${item.title} · ${STATUS_LABEL[item.status]} · ${FORMAT_LABEL[item.format]}${script ? '\n' + script : ''}`}
      onDragStart={(event) => event.dataTransfer.setData('text/plain', item.id)}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={() => onOpen(item.id, item.profile_id)}
    >
      <Thumb item={item} className="chip-thumb" />
      <span className="chip-text">
        <span className="chip-title">{item.title}</span>
        <span className="chip-meta">
          <span className="chip-dot" />
          {item.scheduled_at && localClock(new Date(item.scheduled_at), timezone).time}
          {large && ` · ${FORMAT_LABEL[item.format]}`}
          {(large || script) && ` · ${STATUS_LABEL[item.status]}`}
        </span>
        {large && script && <span className="chip-title">{item.spec?.guion?.beats[0]?.text ?? script}</span>}
        <span className="chip-channels">
          <span className="chip-owner">{item.owner}</span>
          {item.active_channels.map((channel) => (
            <ChannelAvatar key={channelId(channel)} channel={channel} />
          ))}
        </span>
      </span>
    </button>
  );
}

/** El avatar del canal (o la inicial del perfil); marcado si su publicación espera reconexión. */
function ChannelAvatar({ channel }: { channel: ItemChannel }) {
  const waiting = channel.status === WAITING;
  const title = `${channelLabel(channel)}${waiting ? ' · esperando reconexión' : ''}`;
  const className = `chip-avatar${waiting ? ' waiting' : ''}`;
  return channel.avatar ? (
    <img className={className} src={channel.avatar} alt={title} title={title} />
  ) : (
    <span className={className} title={title}>
      {channel.profile_name.charAt(0).toUpperCase()}
    </span>
  );
}
