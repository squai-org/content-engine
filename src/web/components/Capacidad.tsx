import { type CSSProperties, type PointerEvent, useState } from 'react';
import { DAY_MS, localClock, type ServerSnapshot } from '../api.ts';
import { Ajuste } from './Ajuste.tsx';
import './Capacidad.css';

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const TB = 1024 ** 4;
const decimals = (value: number, most: number) => value.toLocaleString('es', { maximumFractionDigits: most });
const amount = (bytes: number) => decimals(bytes / GB, 1);
const size = (bytes: number) => (bytes >= TB ? `${decimals(bytes / TB, 2)} TB` : bytes >= GB ? `${amount(bytes)} GB` : `${decimals(bytes / MB, 0)} MB`);
const percent = (share: number) => (share > 0 && share < 0.01 ? '<1 %' : `${Math.round(share * 100)} %`);

const RADIUS = 18;
const ROUND = 2 * Math.PI * RADIUS;

/** Cuánto se usa de algo que tiene tope: el circular del kit con su cifra al lado. */
function Medida({ name, share, detail }: { name: string; share: number; detail: string }) {
  return (
    <div className="sq-medida">
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r={RADIUS} />
        {/* Sin uso, el extremo redondo dejaría un punto. */}
        {share > 0 && <circle cx="20" cy="20" r={RADIUS} strokeDasharray={`${ROUND * Math.min(1, share)} ${ROUND}`} transform="rotate(-90 20 20)" />}
      </svg>
      <div>
        <span className="cuerpo">
          {name} <b>{percent(share)}</b>
        </span>
        <span className="nota">{detail}</span>
      </div>
    </div>
  );
}

const WIDE = 280;
const HIGH = 40;
/** Lo que se aparta de los lados, para que el primer momento y el último no queden cortados. */
const SIDE = 4;
/** Entre dos tramos seguidos hay 15 minutos; con más, la app estuvo apagada y la curva se corta. */
const GAP_MS = 20 * 60 * 1000;

/** El procesador en las últimas 24 horas, de 0 a 100 %. Con el cursor encima dice cada momento. */
function Curva({ history, timezone }: { history: ServerSnapshot['history']; timezone: string }) {
  const [at, setAt] = useState<number | null>(null);
  if (!history.length) return null;
  const end = history[history.length - 1].at;
  const x = (instant: number) => SIDE + ((instant - (end - DAY_MS)) / DAY_MS) * (WIDE - 2 * SIDE);
  const y = (cpu: number) => HIGH - 1 - Math.min(1, cpu) * (HIGH - 2);
  const pieces = history.reduce<ServerSnapshot['history'][]>((all, sample) => {
    const last = all.at(-1);
    if (last && sample.at - last[last.length - 1].at <= GAP_MS) last.push(sample);
    else all.push([sample]);
    return all;
  }, []);
  const line = (piece: ServerSnapshot['history']) => piece.map((sample) => `${x(sample.at).toFixed(1)},${y(sample.cpu).toFixed(1)}`).join(' L');
  const time = (instant: number) => localClock(new Date(instant), timezone).time;
  const said = (sample: ServerSnapshot['history'][number]) => `${percent(sample.cpu)} a las ${time(sample.at)}`;
  const seen = history.find((sample) => sample.at === at);
  const most = history.reduce((top, sample) => (sample.cpu > top.cpu ? sample : top));
  // El primer día la curva está casi vacía: se dice por qué.
  const since = end - history[0].at < DAY_MS - GAP_MS ? `. Hay datos desde las ${time(history[0].at)}` : '';
  const point = ({ currentTarget, clientX }: PointerEvent<SVGSVGElement>) => {
    const { left, width } = currentTarget.getBoundingClientRect();
    const instant = end - DAY_MS + ((clientX - left) / width) * DAY_MS;
    setAt(history.reduce((near, sample) => (Math.abs(sample.at - instant) < Math.abs(near.at - instant) ? sample : near)).at);
  };
  return (
    <Ajuste wide name="Procesador, últimas 24 horas" detail={seen ? said(seen) : `Máximo ${said(most)}${since}`}>
      <svg className="sq-curva" viewBox={`0 0 ${WIDE} ${HIGH}`} preserveAspectRatio="none" aria-hidden="true" onPointerMove={point} onPointerDown={point} onPointerLeave={() => setAt(null)}>
        {pieces.map((piece) => (
          <g key={piece[0].at}>
            <path className="sq-curva-area" d={`M${x(piece[0].at).toFixed(1)},${HIGH} L${line(piece)} L${x(piece[piece.length - 1].at).toFixed(1)},${HIGH} Z`} />
            <path d={`M${line(piece)}${piece.length === 1 ? ' h0' : ''}`} />
          </g>
        ))}
        {seen && <path className="sq-curva-aqui" d={`M${x(seen.at).toFixed(1)},0 V${HIGH}`} />}
      </svg>
    </Ajuste>
  );
}

/** En qué se va el disco. Cada parte ocupa lo que pesa; la que casi no pesa deja una marca. */
function Disco({ disk }: Pick<ServerSnapshot, 'disk'>) {
  const parts = [
    { label: 'Piezas y videos', bytes: disk.media, color: 'var(--acento-texto)' },
    { label: 'Documentos', bytes: disk.workspace, color: 'var(--teal-10)' },
    { label: 'Base de datos', bytes: disk.database, color: 'var(--gold-10)' },
    { label: 'Sistema y otros', bytes: Math.max(0, disk.used - disk.media - disk.workspace - disk.database), color: 'var(--neutro-9)' },
  ];
  return (
    <>
      <Ajuste name="Espacio en disco">
        <span className="cuerpo sq-ajustes-dato">{size(disk.total - disk.used)} libres</span>
      </Ajuste>
      <div className="sq-disco">
        <div className="sq-disco-barra" aria-hidden="true">
          {parts.map(({ label, bytes, color }) => (
            <i key={label} style={{ width: `${(bytes / disk.total) * 100}%`, background: color }} />
          ))}
        </div>
        <ul className="nota" aria-label="En qué se usa el disco">
          {parts.map(({ label, bytes, color }) => (
            <li key={label} style={{ '--sq-parte': color } as CSSProperties}>
              {label} <b>{size(bytes)}</b>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/** Lo que tiene la máquina y cuánto se usa, medido en ella. El tráfico no tiene tope en la máquina: va sin porcentaje. */
export function Capacidad({ cpu, memory, disk, egress, history, timezone }: ServerSnapshot & { timezone: string }) {
  return (
    <>
      <div className="sq-medidas">
        <Medida name="Procesador" share={cpu.used} detail={`${cpu.cores} núcleos`} />
        <Medida name="Memoria" share={memory.used / memory.total} detail={`${amount(memory.used)} de ${amount(memory.total)} GB`} />
        <Medida name="Disco" share={disk.used / disk.total} detail={`${amount(disk.used)} de ${amount(disk.total)} GB`} />
      </div>
      <Curva history={history} timezone={timezone} />
      <Disco disk={disk} />
      <Ajuste name="Tráfico de salida del mes">
        <span className="cuerpo sq-ajustes-dato">{size(egress.bytes)}</span>
      </Ajuste>
    </>
  );
}
