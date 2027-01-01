import type { Account, Channel, Format, Insights, MetricCounts, Publication } from './domain.ts';

export type PublishRequest = {
  format: Format;
  caption: string;
  mediaUrls: string[];
  /** Los mismos archivos en el disco del servidor, para la red que recibe los bytes y no una URL. */
  files: string[];
  /** El PDF aprobado de un carrusel, para la red que lo recibe en lugar de las láminas. */
  document?: Buffer;
  firstComment?: string;
  /** El título de la pieza: el de un documento en LinkedIn. */
  title?: string;
};
export type Published = { id: string; permalink: string | null; warning?: string };
/** Un envío del que no llegó la respuesta. `ref`: lo que se anotó justo antes de pedirle a la red que lo publicara. */
export type Sent = { at: string; ref: string | null; format: Format; caption: string };
/** Cómo está ese envío en la red. `ilegible`: con esa cuenta la red no lo dice. */
export type Found = { state: 'salio'; id: string | null; permalink: string | null } | { state: 'no-salio' } | { state: 'ilegible' };

/** Una publicación que ya está en la red. `external_id` falta en las de antes de guardarlo. */
export type Posted = Pick<Publication, 'external_id' | 'permalink'> & { format: Format };

/**
 * Seam de una red social: cómo se conecta una cuenta, cómo se publica en un canal y de dónde sale su
 * analítica. No guarda nada: la cuenta conectada vive en el canal. En producción el adapter de la API
 * de la red (graphInstagram); en tests una red en memoria.
 */
export type NetworkClient = {
  /** El servidor tiene la app de la red: se pueden conectar cuentas. */
  configured(company?: boolean): boolean;
  /** Qué configurar para que el servidor pueda conectar cuentas de la red: lo que se muestra mientras no lo esté. */
  setup: string;
  /** Qué puede hacer la app con una cuenta y los permisos de la red que necesita cada cosa. `company`: la de un perfil de empresa. */
  grants?(company?: boolean): { name: string; needs: string[] }[];
  /** Qué clase de cuenta se conecta, si la red distingue entre perfiles y páginas. */
  holder?(company?: boolean): string;
  /** A dónde vuelve la red después de autorizar. */
  redirectUri(): string;
  /** URL de la red para conectar una cuenta. Falla si el servidor no tiene la app de la red. */
  authorizeUrl(state: string, company?: boolean): string;
  /** Completa la autorización con el código que devolvió la red y entrega las cuentas que autorizó la persona: al menos una. */
  connect(code: string, company?: boolean, organization?: string): Promise<Account[]>;
  /** `sending` se llama justo antes de pedir que se publique, con lo que la red ya le dio para reconocerlo. */
  publish(channel: Channel, publication: PublishRequest, sending?: (ref: string | null) => void): Promise<Published>;
  /** Busca un envío sin publicar nada. null si la red todavía lo está procesando. */
  find(channel: Channel, sent: Sent): Promise<Found | null>;
  insights(channel: Channel, previous?: Insights | null): Promise<Insights>;
  /** Las cifras de una sola publicación, de cualquier fecha; null si la red todavía no dio ninguna. */
  measure(channel: Channel, posted: Posted): Promise<MetricCounts | null>;
};

/** La red rechazó el token del canal (vencido o revocado): hay que reconectarlo para seguir publicando. */
export class ChannelDisconnected extends Error {}

/** Cuánto antes del envío puede decir el reloj de la red que salió. */
const CLOCK_MS = 60_000;
/** De lo publicado en la cuenta, lo que pudo salir de un envío. */
export const since = <T extends { at: number }>(posts: T[], sent: Pick<Sent, 'at'>): T[] =>
  posts.filter(({ at }) => at >= Date.parse(sent.at) - CLOCK_MS);

/** La red ya no muestra esa publicación: se borró, o es una story de hace más de un día. */
export class Gone extends Error {}

/** La red no contestó, o falló de su lado: si ya se le había pedido publicar, no se sabe si lo hizo. */
export class NoAnswer extends Error {}
