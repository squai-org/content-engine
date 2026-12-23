import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Config } from './config.ts';
import { DAY_MS } from './domain.ts';

type Access = Pick<Config, 'publicUrl' | 'sessionSecret'>;

/** Tiempo de sobra para que la red descargue lo publicado; cada reintento firma direcciones nuevas. */
const SHARED_MS = DAY_MS;

const signature = (secret: string, expires: string, asset: string) =>
  createHmac('sha256', secret).update(`media:${expires}:${asset}`).digest('base64url');

/**
 * La dirección con la que una red social descarga `asset` sin sesión. La firma va antes del archivo para que la
 * dirección siga terminando en su nombre: Instagram distingue foto y video por la extensión.
 */
export function sharedMediaUrl(config: Access, asset: string, now: Date): string {
  const expires = String(now.getTime() + SHARED_MS);
  return `${config.publicUrl}/media/publica/${expires}.${signature(config.sessionSecret, expires, asset)}/${asset}`;
}

/** El archivo que abre una dirección firmada y vigente (sin `/media/`); null si no lo es. */
export function sharedAsset(config: Access, path: string, now: Date): string | null {
  const [, expires, signed, asset] = /^publica\/(\d+)\.([\w-]+)\/(.+)$/.exec(path) ?? [];
  if (!asset || Number(expires) <= now.getTime()) return null;
  const expected = Buffer.from(signature(config.sessionSecret, expires, asset));
  const received = Buffer.from(signed);
  return received.length === expected.length && timingSafeEqual(received, expected) ? asset : null;
}
