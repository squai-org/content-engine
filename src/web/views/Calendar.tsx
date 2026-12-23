import { type DragEvent, useMemo, useRef, useState } from 'react';
import {
  api,
  channelId,
  createFromMaterial,
  DAY_MS,
  FORMAT_LABEL,
  type GridFilter,
  guionText,
  inGrid,
  type ItemChannel,
  type ItemView,
  localClock,
  NETWORK_LABEL,
  type Network,
  STATUS_LABEL,
  zonedToUtc,
} from '../api.ts';
import { Icon, Segmented, Thumb } from '../ui.tsx';

type Mode = 'mes' | 'semana';
type Props = {
  items: ItemView[];
  /** El perfil activo: dueño de lo que se crea sin filtrar por otro. */
  owner: string;
  /** La zona horaria del servidor: los días y las horas de las piezas se leen y se fijan en ella. */
  timezone: string;
  onOpen: (id: string) => void;
  onCreate: (scheduledAt: string | null) => void;
  onChanged: () => void;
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
const DEFAULT_TIME = '12:00';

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

/** Hoy en la zona del servidor, como celda del calendario. */
function today(timezone: string): Date {
  const [year, month, day] = localClock(new Date(), timezone).date.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function Calendar({ items, owner, timezone, onOpen, onCreate, onChanged }: Props) {
  const [mode, setMode] = useState<Mode>('mes');
  const [cursor, setCursor] = useState(() => today(timezone));
  const [target, setTarget] = useState<string | null>(null);
  const [profile, setProfile] = useState('');
  const [channel, setChannel] = useState('');
  const videoInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const [fromMaterial, setFromMaterial] = useState<{ busy: 'video' | 'photo' | null; error: string }>({ busy: null, error: '' });

  /** La pieza nace del video o de la foto, a nombre del perfil filtrado o, sin filtro, del activo: el planner la completa y se abre para seguirla. */
  async function sendMaterial(kind: 'video' | 'photo', file: File) {
    setFromMaterial({ busy: kind, error: '' });
    try {
      const created = await createFromMaterial(kind, file, profile || owner);
      setFromMaterial({ busy: null, error: '' });
      onChanged();
      onOpen(created.id);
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
    await api(`/items/${item.id}`, 'PATCH', { scheduled_at: zonedToUtc(dayKey(day), time, timezone).toISOString() });
    onChanged();
  }

  function createOn(day: Date) {
    onCreate(zonedToUtc(dayKey(day), DEFAULT_TIME, timezone).toISOString());
  }

  const title =
    mode === 'mes'
      ? cursor.toLocaleDateString('es', { month: 'long', year: 'numeric' })
      : `${days[0].toLocaleDateString('es', { day: 'numeric', month: 'short' })} – ${days[6].toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })}`;

  return (
    <section className="view">
      <header className="toolbar">
        <h1 className="title">{title}</h1>
        <div className="spacer" />
        <Segmented
          value={mode}
          options={[
            { value: 'mes', label: 'Mes' },
            { value: 'semana', label: 'Semana' },
          ]}
          onChange={setMode}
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
        <select
          aria-label="Filtrar por perfil"
          value={profile}
          onChange={(event) => {
            setProfile(event.target.value);
            setChannel('');
          }}
        >
          <option value="">Todos los perfiles</option>
          {options.profiles.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="Filtrar por canal" value={channel} onChange={(event) => setChannel(event.target.value)}>
          <option value="">Todos los canales</option>
          {options.channels
            .filter((entry) => !profile || entry.profile_id === profile)
            .map((entry) => (
              <option key={channelId(entry)} value={channelId(entry)}>
                {channelLabel(entry)}
              </option>
            ))}
        </select>
        <input
          ref={videoInput}
          type="file"
          accept=".mp4,.mov,.m4v,.webm,video/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void sendMaterial('video', file);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={fromMaterial.busy !== null}
          title="Sube un video grabado: el planner completa la pieza y la ubica en la parrilla"
          onClick={() => videoInput.current?.click()}
        >
          {fromMaterial.busy === 'video' ? 'Subiendo video…' : 'Desde video'}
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
      <div className="weekdays">
        {WEEKDAYS.map((name) => (
          <div key={name}>{name}</div>
        ))}
      </div>
      <div className={`grid ${mode}`}>
        {days.map((day) => {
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
              <div className={`day-number${key === todayKey ? ' today' : ''}`}>{day.getDate()}</div>
              {(byDay.get(key) ?? []).map((item) => (
                <Chip
                  key={item.id}
                  item={item}
                  onOpen={onOpen}
                  timezone={timezone}
                  large={mode === 'semana'}
                />
              ))}
            </div>
          );
        })}
      </div>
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
  onOpen: (id: string) => void;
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
      onClick={() => onOpen(item.id)}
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
