/**
 * Cómo va el envío de una pieza a cada destino, para mostrarlo igual en el hilo y en el detalle, y qué puede hacer la persona
 * con lo que no salió. Lo que ya salió nunca se repite: aquí solo se pide, y decide el servidor.
 */
import { api, type Card, type ItemChannel, NETWORK_LABEL, type PublicationStatus, type Recovery, type Status } from './api.ts';
import type { Tono } from './components/Insignia.tsx';
import { parsePlace, placeHref } from './place.ts';

export const DESTINATION_STATUS: Record<PublicationStatus, [string, Tono]> = {
  programada: ['Pendiente', 'neutra'],
  publicando: ['Publicando', 'acento'],
  publicada: ['Publicada', 'exito'],
  error: ['No salió', 'error'],
  'esperando-reconexion': ['Espera reconexión', 'advertencia'],
  'por-comprobar': ['Por comprobar', 'advertencia'],
};

export const RECOVERY_LABEL: Record<Recovery, string> = {
  reintentar: 'Reintentar',
  comprobar: 'Comprobar',
  reconectar: 'Reconectar',
  decidir: 'Indicar si salió',
  programar: 'Programar…',
};

/** Si ya se intentó enviar: hasta entonces todos sus destinos están como la pieza. */
export const attempted = (channels: ItemChannel[]): boolean => channels.some(({ status }) => status !== 'programada');

/** Si el envío de lo que muestra una tarjeta va a cambiar sin la persona: está saliendo, le toca salir o se está comprobando. */
export function underway(card: Card, now = new Date().toISOString()): boolean {
  if (!card.piece) return false;
  const { status, channels } = card.piece;
  const at = 'publication' in card ? card.publication?.at : null;
  const due = status === 'aprobada' && (attempted(channels) || (!!at && (at === 'ahora' || at <= now)));
  return channels.some((channel) =>
    channel.status === 'publicando' || channel.recovery === 'comprobar' || (channel.status === 'por-comprobar' && !channel.recovery) || (channel.status === 'programada' && due) || (channel.status === 'esperando-reconexion' && !channel.recovery && due));
}

/** Lo que la pieza sola no dice de su envío: que falta saber si salió, o que espera una cuenta. */
export function deliveryBadge(status: Status, channels: ItemChannel[]): [string, Tono] | null {
  const has = (wanted: PublicationStatus) => channels.some((channel) => channel.status === wanted);
  if (status === 'error' && !has('error') && has('por-comprobar')) return DESTINATION_STATUS['por-comprobar'];
  if (status === 'aprobada' && has('esperando-reconexion')) return DESTINATION_STATUS['esperando-reconexion'];
  return null;
}

/** Cómo se nombra un destino junto a los otros de su pieza: su red, y de quién es la cuenta si hay de varios perfiles. */
export const destinationName = ({ profile_id, profile_name, network }: ItemChannel, among: ItemChannel[]): string =>
  among.every((other) => other.profile_id === profile_id) ? NETWORK_LABEL[network] : `${profile_name} en ${NETWORK_LABEL[network]}`;

/** Primero lo que solo puede hacer la persona. */
const ORDER: Recovery[] = ['decidir', 'reconectar', 'reintentar', 'programar', 'comprobar'];
/** Lo que se repite de una vez en todos los destinos que lo esperan; una cuenta se reconecta, y se mira, por separado. */
const TOGETHER: Recovery[] = ['reintentar', 'comprobar', 'programar'];

export type Step = { recovery: Recovery; channels: ItemChannel[]; label: string };
/** Lo siguiente que puede hacer la persona para que la pieza termine de salir. */
export function nextStep(channels: ItemChannel[]): Step | null {
  const recovery = ORDER.find((each) => channels.some((channel) => channel.recovery === each));
  if (!recovery) return null;
  const waiting = channels.filter((channel) => channel.recovery === recovery);
  const chosen = TOGETHER.includes(recovery) ? waiting : waiting.slice(0, 1);
  const named = chosen.length === 1 && channels.length > 1 && recovery !== 'programar';
  return { recovery, channels: chosen, label: `${RECOVERY_LABEL[recovery]}${named ? `${recovery === 'decidir' ? ' en' : ''} ${destinationName(chosen[0], channels)}` : ''}` };
}

const path = (item: string, { profile_id, network }: ItemChannel) => `/items/${item}/publications/${profile_id}/${network}`;

/** Reintenta, comprueba o sale a reconectar la cuenta; de la red se vuelve a este mismo lugar. */
export async function recover(item: string, recovery: Recovery, channels: ItemChannel[]): Promise<void> {
  if (recovery === 'reconectar') {
    const [{ profile_id, network }] = channels;
    const back = placeHref(parsePlace(window.location.search), '');
    window.location.assign((await api<{ url: string }>(`/profiles/${profile_id}/channels/${network}/reconnect`, 'POST', { back })).url);
    return;
  }
  for (const channel of channels) await api(`${path(item, channel)}/${recovery === 'comprobar' ? 'check' : 'retry'}`, 'POST');
}

/** Lo que la persona vio en la cuenta, cuando desde aquí no se puede comprobar. */
export const tellOutcome = (item: string, channel: ItemChannel, sent: boolean) => api(`${path(item, channel)}/outcome`, 'POST', { sent });
