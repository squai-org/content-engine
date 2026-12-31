import { type PublicationCard, shortDate, spokenNetworks, standing } from '../publicaciones.ts';
import { useAct } from '../useAct.ts';
import { Avatar } from './Avatar.tsx';
import { Boton } from './Boton.tsx';
import { useEnvio } from './Destinos.tsx';
import { Icono } from './Icono.tsx';
import { Insignia } from './Insignia.tsx';
import { Marco } from './Marco.tsx';
import { Progreso } from './Progreso.tsx';
import type { OpenPiece } from './Tarjetas.tsx';
import './Publicacion.css';

type Props = {
  card: PublicationCard;
  profile: string;
  onOpen: OpenPiece;
  onDone: () => void;
};

/**
 * Una publicación en el hilo, de principio a fin: el nombre, dónde y cuándo sale y en qué va. El archivo, los textos y
 * la confirmación están en el detalle de la pieza. Tarjeta en línea del kit (`IATarjetas`) o, cuando no pide nada, la
 * clicable (`Tarjeta`). Desde que se intenta enviar dice cómo quedó cada destino.
 */
export function Publicacion({ card, profile, onOpen, onDone }: Props) {
  const { act, busy, failure } = useAct(onDone);
  const sending = useEnvio(card.piece, onOpen, onDone);
  const { step, badge: [word, tone], lines, over } = standing(card);
  const { item, title, image, proposal } = card;
  const when = shortDate(card);
  const where = spokenNetworks(card);
  const open = () => onOpen(item);
  const each = (action: 'cancel' | 'retry') => over.map(({ id }) => `/profiles/${profile}/assignments/${id}/${action}`);

  if (step === 'abrir' && !sending) {
    return (
      <Marco className="sq-publicacion" label={title}>
        <button type="button" className="sq-tarjeta sq-tarjeta-clicable" onClick={open}>
          <span className="sq-tarjeta-titulo">
            <Avatar name={title} image={image} />
            <span className="titulo-3">{title}</span>
            <Insignia tone={tone}>{word}</Insignia>
          </span>
          <span className="cuerpo">{[where, when].filter(Boolean).join(' · ')}</span>
          {lines.map((line) => <span key={line} className="cuerpo">{line}</span>)}
          <span className="sq-tarjeta-flecha">
            <Icono name="flecha" size={20} />
          </span>
        </button>
      </Marco>
    );
  }
  return (
    <Marco className="sq-tarjeta sq-publicacion" label={title}>
      <div className="sq-tarjeta-titulo">
        <Avatar name={title} image={image} />
        <h3 className="titulo-3">{title}</h3>
        <Insignia tone={tone}>{word}</Insignia>
      </div>
      {(when || (where && !sending)) && card.piece && (
        <dl className="sq-tarjeta-datos">
          {where && !sending && (
            <div>
              <dt className="nota">{card.networks.length > 1 ? 'Redes' : 'Red'}</dt>
              <dd>{where}</dd>
            </div>
          )}
          {when && (
            <div>
              <dt className="nota">{card.piece.status === 'publicada' ? 'Se publicó el' : 'Se publica el'}</dt>
              <dd>{when}</dd>
            </div>
          )}
        </dl>
      )}
      {sending?.rows}
      {step === 'trabajando' ? (
        <div className="sq-tarjeta-ahora">
          <div className="sq-tarjeta-paso">
            <div role="status">
              {lines.map((line) => <p key={line} className="cuerpo">{line}</p>)}
            </div>
            {over.length > 0 && (
              <Boton tone="texto" disabled={busy} onClick={() => act(each('cancel'))}>
                Detener
              </Boton>
            )}
          </div>
          <Progreso />
        </div>
      ) : (
        lines.map((line) => <p key={line} className={step === 'quieta' || step === 'abrir' ? 'cuerpo' : 'sq-tarjeta-error cuerpo'}>{line}</p>)
      )}
      {failure && (
        <p className="sq-tarjeta-error cuerpo" role="alert">
          {failure}
        </p>
      )}
      {step === 'abrir' && sending && (
        <div className="sq-tarjeta-acciones">
          {sending.button}
          <Boton tone={sending.button ? 'texto' : 'neutro'} onClick={open}>
            Ver detalle
          </Boton>
        </div>
      )}
      {step === 'reintentar' && (
        <div className="sq-tarjeta-acciones">
          <Boton disabled={busy} onClick={() => act(each('retry'))}>
            Reintentar
          </Boton>
        </div>
      )}
      {step === 'confirmar' && proposal && (
        <div className="sq-tarjeta-acciones">
          <Boton tone="principal" onClick={open}>
            Revisar
          </Boton>
          <Boton disabled={busy} onClick={() => act([`/profiles/${profile}/proposals/${proposal.id}/discard`])}>
            Descartar
          </Boton>
        </div>
      )}
    </Marco>
  );
}
