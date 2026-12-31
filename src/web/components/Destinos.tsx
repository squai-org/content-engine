import { type ReactNode, useState } from 'react';
import { type CardPiece, type ItemChannel, NETWORK_LABEL } from '../api.ts';
import { attempted, DESTINATION_STATUS, destinationName, nextStep, recover, tellOutcome } from '../envios.ts';
import { useAct } from '../useAct.ts';
import { Boton } from './Boton.tsx';
import './Destinos.css';
import { Dialogo } from './Dialogo.tsx';
import { Enlace } from './Enlace.tsx';
import { NETWORK_ICON } from './Ficha.tsx';
import { Icono } from './Icono.tsx';
import { Insignia } from './Insignia.tsx';

/** El estado de un destino y, si salió, su enlace. */
export function EstadoDeDestino({ channel: { status, permalink, network } }: { channel: ItemChannel }) {
  const [word, tone] = DESTINATION_STATUS[status];
  return (
    <span className="sq-destino-estado cuerpo">
      <Insignia tone={tone}>{word}</Insignia>
      {permalink && <Enlace href={permalink}>Ver en {NETWORK_LABEL[network]}</Enlace>}
    </span>
  );
}

/** La persona mira la cuenta y dice si salió. De eso depende que se pueda reintentar. */
export function SalioONo({ item, channel, onClose, onTold }: { item: string; channel: ItemChannel; onClose: () => void; onTold: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const network = NETWORK_LABEL[channel.network];
  async function tell(sent: boolean) {
    setBusy(true);
    setFailure('');
    try {
      await tellOutcome(item, channel, sent);
      onClose();
    } catch (problem) {
      setFailure((problem as Error).message);
      setBusy(false);
    }
    onTold();
  }
  return (
    <Dialogo title={`¿Salió en ${network}?`} onClose={onClose}>
      <form onSubmit={(event) => event.preventDefault()}>
        <p className="cuerpo">Búscala en la cuenta de {network}{channel.username && ` de ${channel.username}`}. Si no salió, se puede reintentar.</p>
        {failure && (
          <p className="sq-dialogo-error cuerpo" role="alert">
            {failure}
          </p>
        )}
        <div className="sq-dialogo-acciones">
          <Boton tone="texto" onClick={onClose}>
            Cancelar
          </Boton>
          <Boton disabled={busy} onClick={() => tell(false)}>
            No salió
          </Boton>
          <Boton disabled={busy} onClick={() => tell(true)}>
            Ya salió
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

/** Cómo quedó cada destino, dentro de la tarjeta de su pieza. */
function Destinos({ channels }: { channels: ItemChannel[] }) {
  return (
    <ul className="sq-destinos" aria-label="Destinos">
      {channels.map((channel) => (
        <li key={`${channel.profile_id}/${channel.network}`} className="sq-destino">
          <Icono name={NETWORK_ICON[channel.network]} size={20} />
          <span className="sq-destino-nombre">{destinationName(channel, channels)}</span>
          <EstadoDeDestino channel={channel} />
          {channel.reason && <p className="cuerpo">{channel.reason}</p>}
        </li>
      ))}
    </ul>
  );
}

/**
 * Las publicaciones de una pieza en su tarjeta del hilo: cómo quedó cada destino y lo siguiente que se puede hacer. Null mientras no
 * se haya intentado enviar. La tarjeta pone cada parte en su lugar.
 */
export function useEnvio(piece: CardPiece | null | undefined, onOpen: (item: string) => void, onDone: () => void): { rows: ReactNode; button: ReactNode } | null {
  const { act, busy, failure } = useAct(onDone);
  const [asking, setAsking] = useState<ItemChannel | null>(null);
  if (!piece || !attempted(piece.channels)) return null;
  const { id, channels } = piece;
  const step = nextStep(channels);
  const take = ({ recovery, channels: chosen }: NonNullable<typeof step>) => {
    if (recovery === 'programar') onOpen(id);
    else if (recovery === 'decidir') setAsking(chosen[0]);
    else void act(() => recover(id, recovery, chosen));
  };
  return {
    rows: (
      <>
        <Destinos channels={channels} />
        {failure && (
          <p className="sq-tarjeta-error cuerpo" role="alert">
            {failure}
          </p>
        )}
        {asking && <SalioONo item={id} channel={asking} onClose={() => setAsking(null)} onTold={onDone} />}
      </>
    ),
    button: step && (
      <Boton disabled={busy} onClick={() => take(step)}>
        {step.label}
      </Boton>
    ),
  };
}
