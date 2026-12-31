import type { ReactNode } from 'react';
import { appBase, type Format, FORMAT_LABEL, isVideo, type ItemView, type Network, NETWORK_LABEL, type Status } from '../api.ts';
import { deliveryBadge } from '../envios.ts';
import './Ficha.css';
import { Icono, IconoEstado, type IconoName } from './Icono.tsx';
import type { Tono } from './Insignia.tsx';
import { Giro } from './Progreso.tsx';

export const FORMAT_ICON: Record<Format, IconoName> = { post: 'imagen', carrusel: 'laminas', motion: 'video', reel: 'camara', story: 'celular', texto: 'texto' };
export const NETWORK_ICON: Record<Network, IconoName> = { instagram: 'instagram', linkedin: 'linkedin' };

/** Un día y su hora, como «mié 30 dic, 12:00». */
export const dayAndTime = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('es', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).replace(', ', ' ');
const dayOnly = (iso: string, timeZone: string) => new Intl.DateTimeFormat('es', { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso)).replace(', ', ' ');

/** Cada estado: su palabra, su tono y su ícono. */
const STATE: Record<Status, [string, Tono, ReactNode]> = {
  idea: ['Idea', 'neutra', <Icono name="idea" />],
  preproduccion: ['Guion por aprobar', 'advertencia', <Icono name="guion" />],
  'esperando-material': ['Falta material', 'advertencia', <Icono name="subir" />],
  produciendo: ['En curso', 'acento', <Giro />],
  revision: ['Por aprobar', 'advertencia', <Icono name="ojo" />],
  ajustes: ['Cambios por aplicar', 'advertencia', <Icono name="repetir" />],
  aprobada: ['Programada', 'programada', <Icono name="reloj" />],
  publicando: ['Publicando', 'acento', <Giro />],
  publicada: ['Publicada', 'exito', <IconoEstado name="exito" />],
  error: ['Con error', 'error', <IconoEstado name="advertencia" />],
};

/** Cómo va una pieza. Lo que falta saber de su envío va antes que su estado. */
export function stateOf({ status, active_channels }: Pick<ItemView, 'status' | 'active_channels'>): [string, Tono, ReactNode] {
  const delivery = deliveryBadge(status, active_channels);
  return delivery ? [...delivery, <IconoEstado name="advertencia" />] : STATE[status];
}

/** Cómo va una pieza, en un ícono. */
export function EstadoDePieza({ item }: { item: Pick<ItemView, 'status' | 'active_channels'> }) {
  const [word, tone, icon] = stateOf(item);
  return (
    <span className={`sq-estado sq-tono-${tone}`}>
      {icon}
      <span className="sq-chat-oculto">{word}</span>
    </span>
  );
}

/** Si la fecha de algo que todavía no sale ya pasó. */
export const isLate = (iso: string | null) => iso !== null && Date.parse(iso) < Date.now();

/** Cómo se ve algo, en pequeño; mientras no tiene imagen, el ícono de lo que es. Un video enseña un cuadro quieto. */
export function Cuadro({ image, icon }: { image: string | null; icon: IconoName }) {
  const source = `${appBase}media/${image}`;
  return (
    <span className={`sq-cuadro${image ? '' : ' sq-cuadro-sin'}`} aria-hidden="true">
      {!image ? <Icono name={icon} size={20} /> : isVideo(image) ? <video src={`${source}#t=2.5`} muted playsInline preload="metadata" /> : <img src={source} alt="" loading="lazy" />}
    </span>
  );
}

type MetaProps = {
  icon: IconoName;
  /** Qué es: el formato de una pieza o la clase de encargo. */
  kind: string;
  networks?: Network[];
  /** Cuándo sale. */
  at?: string | null;
  timezone: string;
  /** Lo que ya salió no llega tarde. */
  sent?: boolean;
};

/** Qué es algo, en qué redes sale y cuándo, en una línea. */
export function Meta({ icon, kind, networks = [], at, timezone, sent }: MetaProps) {
  const late = !!at && !sent && isLate(at);
  return (
    <span className="sq-meta nota">
      <span className="sq-meta-tipo">
        <Icono name={icon} />
        {kind}
      </span>
      {networks.length > 0 && (
        <span className="sq-meta-redes">
          {networks.map((network) => (
            <span key={network}>
              <Icono name={NETWORK_ICON[network]} />
              <span className="sq-chat-oculto">{NETWORK_LABEL[network]}</span>
            </span>
          ))}
        </span>
      )}
      {at && <span className={late ? 'sq-tono-advertencia' : undefined}>{late ? `Era el ${dayOnly(at, timezone)}` : dayAndTime(at, timezone)}</span>}
    </span>
  );
}

/** Las redes donde sale una pieza, sin repetir. */
export const networksOf = ({ active_channels }: Pick<ItemView, 'active_channels'>): Network[] => [...new Set(active_channels.map(({ network }) => network))];

/** La línea de datos de una pieza. */
export const MetaDePieza = ({ item, timezone, dated = true }: { item: ItemView; timezone: string; dated?: boolean }) => (
  <Meta icon={FORMAT_ICON[item.format]} kind={FORMAT_LABEL[item.format]} networks={networksOf(item)} at={dated ? item.scheduled_at : null} timezone={timezone} sent={item.status === 'publicada'} />
);
