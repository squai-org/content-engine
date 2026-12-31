import { useCallback, useEffect, useState } from 'react';
import { api, type Network, NETWORK_LABEL, type PublicationResults } from '../api.ts';
import { CIFRAS, spokenNumber, UNMEASURED } from '../cifras.ts';
import { Enlace } from './Enlace.tsx';
import './Esqueleto.css';
import { dayAndTime, NETWORK_ICON } from './Ficha.tsx';
import { Icono } from './Icono.tsx';
import { Mensaje } from './Mensaje.tsx';
import './PiezaResultados.css';
import { Segmentado } from './Segmentado.tsx';
import { Selector } from './Selector.tsx';

/** Una publicación de la pieza que ya está en su red. */
export type Publicada = {
  /** El canal, como `perfil/red`. */
  id: string;
  network: Network;
  /** El nombre del perfil, que con el ícono de la red dice la cuenta. */
  profile: string;
  /** La cuenta con todas sus letras, como «Squai en LinkedIn». */
  label: string;
  permalink: string | null;
  /** De una story la red solo cuenta quién la vio y cuántas veces se compartió. */
  story: boolean;
};

/** Con más cuentas que estas, el control segmentado no las deja leer. */
const FITS = 3;

/** La red no dio cifras y no hay nada que hacer al respecto: basta con decirlo. */
const silent = (reading?: PublicationResults) => !!reading && !reading.metrics && (reading.trouble === null || reading.trouble === 'retirada');
const whyNot = (network: Network, reading?: PublicationResults) => (reading?.trouble === 'retirada' ? `${NETWORK_LABEL[network]} ya no entrega sus cifras` : UNMEASURED);

/**
 * Lo que rindió la pieza en cada cuenta. Se lee al abrirla, aparte de la pieza, y cada cuenta se muestra apenas responde.
 * `channels`: las que ya salieron.
 */
export function useResultados(item: string, channels: string[]) {
  const [readings, setReadings] = useState<Record<string, PublicationResults | undefined>>({});
  const read = useCallback(async (channel: string, refresh = false) => {
    const reading = await api<PublicationResults>(`/items/${item}/publications/${channel}/results${refresh ? '?refresh=1' : ''}`)
      .catch((): PublicationResults => ({ metrics: null, readAt: null, trouble: 'red' }));
    setReadings((now) => ({ ...now, [channel]: reading }));
  }, [item]);
  const out = channels.join();
  useEffect(() => {
    for (const channel of out ? out.split(',') : []) void read(channel);
  }, [out, read]);
  return {
    of: (channel: string) => readings[channel],
    /** Si alguna cuenta tiene algo que mostrar, o todavía no responde. */
    any: channels.some((channel) => !silent(readings[channel])),
    /** Vuelve al esqueleto y pregunta otra vez. */
    retry: (channel: string) => {
      setReadings((now) => ({ ...now, [channel]: undefined }));
      void read(channel, true);
    },
  };
}
export type Resultados = ReturnType<typeof useResultados>;

/** Una cuenta: el ícono de su red y el nombre del perfil. */
export const Cuenta = ({ of: { network, profile, label } }: { of: Publicada }) => (
  <span className="sq-cuenta" role="img" aria-label={label}>
    <Icono name={NETWORK_ICON[network]} />
    <span>{profile}</span>
  </span>
);

/** En qué cuenta se mira la pieza. Con una sola se lee igual, sin nada que elegir. */
export function Cuentas({ all, value, onChange }: { all: Publicada[]; value: Publicada; onChange: (channel: string) => void }) {
  if (all.length === 1) return <Cuenta of={value} />;
  return (
    <div className="sq-cuentas">
      {all.length > FITS ? (
        <Selector label="Cuenta" value={value.id} options={all.map(({ id, network, label }) => ({ value: id, label, icon: NETWORK_ICON[network] }))} onChange={onChange} />
      ) : (
        <Segmentado label="Cuenta" value={value.id} options={all.map(({ id, network, profile, label }) => ({ value: id, label, icon: NETWORK_ICON[network], text: profile }))} onChange={onChange} />
      )}
    </div>
  );
}

export const VerPublicacion = ({ of: { permalink } }: { of: Publicada }) => permalink && <Enlace href={permalink}>Ver publicación</Enlace>;

type Props = {
  all: Publicada[];
  /** La que se mira. */
  value: Publicada;
  results: Resultados;
  timezone: string;
  onChange: (channel: string) => void;
  /** Lleva a las cuentas del perfil, para reconectarla. */
  onAccounts: (profile: string) => void;
};

/** Debajo de la pieza, lo que rindió en una cuenta. Sin cifras en ninguna, solo lo dice. */
export function PiezaResultados({ all, value, results, timezone, onChange, onAccounts }: Props) {
  const { id, network, story } = value;
  const reading = results.of(id);
  const red = NETWORK_LABEL[network];
  if (!results.any) return <p className="sq-publicado-nada cuerpo" role="status">{whyNot(network, reading)}</p>;

  const figures = [['reach', 'Alcance'] as const, ...CIFRAS[network]].filter(([metric]) => !story || metric === 'reach' || metric === 'views' || metric === 'shares');
  const shape = `sq-publicado-cifras${story ? ' sq-publicado-pocas' : ''}`;
  const { metrics, readAt, trouble } = reading ?? { metrics: null, readAt: null, trouble: null };
  const when = readAt !== null && dayAndTime(new Date(readAt).toISOString(), timezone);
  return (
    <section className="sq-publicado" aria-label="Resultados">
      <Cuentas all={all} value={value} onChange={onChange} />
      {!reading ? (
        <div className={`sq-esqueleto ${shape}`} role="status" aria-busy="true" aria-label={`Leyendo las cifras de ${red}`}>
          {figures.map(([metric]) => <div key={metric}><i /><i /></div>)}
        </div>
      ) : (
        <>
          {trouble === 'red' && (
            <Mensaje tone="advertencia" action={{ label: 'Reintentar', onAct: () => {
              // El botón desaparece al preguntar otra vez: el foco se queda en el panel, para seguir con el teclado.
              document.activeElement?.closest('dialog')?.focus({ preventScroll: true });
              results.retry(id);
            } }}>
              {red} no entregó las cifras.{when && ` Cifras del ${when}.`}
            </Mensaje>
          )}
          {trouble === 'cuenta' && (
            <Mensaje tone="advertencia" action={{ label: 'Reconectar', onAct: () => onAccounts(id.split('/')[0]) }}>
              La cuenta en que salió está desconectada.{when && ` Cifras del ${when}.`}
            </Mensaje>
          )}
          {metrics ? (
            <dl className={shape}>
              {figures.map(([metric, name]) => {
                const total = metrics[metric];
                return (
                  <div key={metric}>
                    <dt className="nota">{name}</dt>
                    {total === null ? <dd className="sq-publicado-sin cuerpo">Sin dato</dd> : <dd className="subtitulo">{spokenNumber(total)}</dd>}
                  </div>
                );
              })}
            </dl>
          ) : silent(reading) && <p className="sq-publicado-nada cuerpo">{whyNot(network, reading)}</p>}
          {trouble === 'retirada' && metrics && <p className="sq-publicado-nada nota">Últimas cifras, del {when}.</p>}
        </>
      )}
      <VerPublicacion of={value} />
    </section>
  );
}
