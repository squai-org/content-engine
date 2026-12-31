import type { Account, Channel, Format, Insights } from './domain.ts';

export type PublishRequest = {
  format: Format;
  caption: string;
  mediaUrls: string[];
  /** Los mismos archivos en el disco del servidor, para la red que recibe los bytes y no una URL. */
  files: string[];
  firstComment?: string;
  /** El título de la pieza: el de un documento en LinkedIn. */
  title?: string;
};
export type Published = { id: string; permalink: string | null; warning?: string };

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
  publish(channel: Channel, publication: PublishRequest): Promise<Published>;
  insights(channel: Channel, previous?: Insights | null): Promise<Insights>;
};

/** La red rechazó el token del canal (vencido o revocado): hay que reconectarlo para seguir publicando. */
export class ChannelDisconnected extends Error {}
