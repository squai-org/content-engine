import type { ReactNode } from 'react';
import { type PublicationCard, shortDate, spokenNetworks, standing } from '../publicaciones.ts';
import { useAct } from '../useAct.ts';
import { Boton } from './Boton.tsx';
import { useEnvio } from './Destinos.tsx';
import { Progreso } from './Progreso.tsx';
import { Mosaico, Tarjeta } from './Tarjeta.tsx';
import type { OpenPiece } from './Tarjetas.tsx';
import { Miniatura } from './Trabajo.tsx';

type Props = {
  card: PublicationCard;
  profile: string;
  onOpen: OpenPiece;
  onDone: () => void;
};

/**
 * Una publicación en el hilo, de principio a fin: el nombre, dónde y cuándo sale y en qué va. El archivo, los textos y
 * la confirmación están en el detalle de la pieza: cuando no pide nada, toda la tarjeta lo abre. Desde que se intenta enviar
 * dice cómo quedó cada destino.
 */
export function Publicacion({ card, profile, onOpen, onDone }: Props) {
  const { act, busy, failure } = useAct(onDone);
  const sending = useEnvio(card.piece, onOpen, onDone);
  const { step, badge, lines, over } = standing(card);
  const { item, title, image, proposal } = card;
  const open = () => onOpen(item);
  const each = (action: 'cancel' | 'retry') => over.map(({ id }) => `/profiles/${profile}/assignments/${id}/${action}`);
  const shown = {
    title,
    badge,
    thumb: image ? <Miniatura image={image} /> : <Mosaico icon="publicar" />,
    // Con sus destinos a la vista, las redes ya se leen ahí.
    lead: card.piece && [sending ? '' : spokenNetworks(card), shortDate(card)].filter(Boolean).join(' · '),
  };
  const text = lines.join('\n');

  if (step === 'abrir' && !sending) return <Tarjeta {...shown} text={text} onPress={open} />;
  const actions: Partial<Record<typeof step, ReactNode>> = {
    abrir: (
      <>
        {sending?.button}
        <Boton tone={sending?.button ? 'texto' : 'neutro'} onClick={open}>
          Ver detalle
        </Boton>
      </>
    ),
    reintentar: (
      <Boton disabled={busy} onClick={() => act(each('retry'))}>
        Reintentar
      </Boton>
    ),
    confirmar: proposal && (
      <>
        <Boton tone="principal" onClick={open}>
          Revisar
        </Boton>
        <Boton disabled={busy} onClick={() => act([`/profiles/${profile}/proposals/${proposal.id}/discard`])}>
          Descartar
        </Boton>
      </>
    ),
  };
  const failed = step === 'reintentar' || step === 'confirmar';
  return (
    <Tarjeta {...shown} text={step === 'abrir' ? text : null} notes={step === 'quieta' ? lines : []} error={[failure, failed && text].filter(Boolean).join(' ')} actions={actions[step]}>
      {sending?.rows}
      {step === 'trabajando' && (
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
      )}
    </Tarjeta>
  );
}
