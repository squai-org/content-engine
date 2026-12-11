import type { Config } from './config.ts';
import * as credentials from './credentials.ts';
import type { Store } from './db.ts';
import { type Account, type Channel, InputError } from './domain.ts';
import { ChannelDisconnected, type NetworkClient, type PublishRequest, type Published } from './networks.ts';

const AUTHORIZE_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const API_URL = 'https://api.linkedin.com';
/** Share on LinkedIn para publicar y OpenID para saber quién es la cuenta (su `sub`, nombre y foto). */
const SCOPE = 'openid profile w_member_social';
/** La versión de la API de LinkedIn: cada una dura al menos un año desde su mes. Revisar antes de 2027-11. */
const VERSION = '202611';
const APP = 'linkedin';

type Payload = Record<string, unknown>;
type Deps = { config: Pick<Config, 'publicUrl'>; store: Store; now: () => Date; fetch?: typeof fetch };

/**
 * LinkedIn personal sobre Share on LinkedIn y la Posts API. Las credenciales de la app salen de Ajustes;
 * cada publicación usa la cuenta y el token del canal que recibe. Los tokens duran 60 días y no se refrescan:
 * al vencer, el canal se reconecta.
 */
export function shareOnLinkedIn(deps: Deps): NetworkClient {
  const { config, store, now } = deps;
  const request = deps.fetch ?? fetch;

  /**
   * El único cliente HTTP de LinkedIn: un error llega como `LinkedIn: <mensaje>`. Un 401 es un token vencido o
   * revocado: el canal se desconectó.
   */
  async function call(url: string, init: RequestInit): Promise<{ body: Payload; headers: Headers }> {
    const response = await request(url, init);
    const body = (await response.json().catch(() => ({}))) as Payload;
    if (!response.ok) {
      const text = String(body.message ?? body.error_description ?? body.error ?? `HTTP ${response.status}`);
      if (response.status === 401) throw new ChannelDisconnected(`LinkedIn: ${text}`);
      throw new Error(`LinkedIn: ${text}`);
    }
    return { body, headers: response.headers };
  }

  function rest(channel: Channel, path: string, body: Payload) {
    return call(`${API_URL}/rest/${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${channel.token}`,
        'Content-Type': 'application/json',
        'LinkedIn-Version': VERSION,
        'X-Restli-Protocol-Version': '2.0.0',
      },
      body: JSON.stringify(body),
    });
  }

  const configured = () => credentials.complete(store, APP);
  const callbackUrl = () => `${config.publicUrl}/api/connections/linkedin/callback`;

  async function publish(channel: Channel, publication: PublishRequest): Promise<Published> {
    if (publication.format !== 'texto') throw new Error(`LinkedIn todavía no publica ${publication.format}.`);
    const author = `urn:li:person:${channel.accountId}`;
    const created = await rest(channel, 'posts', {
      author,
      commentary: publication.caption,
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    });
    const id = created.headers.get('x-restli-id') ?? '';
    if (!id) throw new Error('LinkedIn no entregó el id de la publicación.');
    const result: Published = { id, permalink: `https://www.linkedin.com/feed/update/${id}/` };
    const comment = publication.firstComment?.trim();
    if (comment) {
      await rest(channel, `socialActions/${encodeURIComponent(id)}/comments`, {
        actor: author,
        object: id,
        message: { text: comment },
      }).catch((error: Error) => {
        result.warning = `No se publicó el primer comentario. ${error.message}`;
      });
    }
    return result;
  }

  return {
    configured,
    redirectUri: callbackUrl,

    authorizeUrl(state) {
      if (!configured()) throw new InputError('Falta configurar el Client ID y el Client Secret de LinkedIn en Ajustes.');
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: credentials.read(store, APP).clientId,
        redirect_uri: callbackUrl(),
        state,
        scope: SCOPE,
      });
      return `${AUTHORIZE_URL}?${query}`;
    },

    async connect(code): Promise<Account> {
      const app = credentials.read(store, APP);
      const exchange = await call(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: app.clientId ?? '',
          client_secret: app.clientSecret ?? '',
          redirect_uri: callbackUrl(),
        }).toString(),
      });
      const token = String(exchange.body.access_token ?? '');
      if (!token) throw new Error('LinkedIn no entregó un token.');
      const expiresIn = Number(exchange.body.expires_in ?? 0);
      const { body: member } = await call(`${API_URL}/v2/userinfo`, { headers: { Authorization: `Bearer ${token}` } });
      if (!member.sub) throw new Error('LinkedIn no entregó la cuenta conectada.');
      return {
        accountId: String(member.sub),
        username: String(member.name ?? ''),
        avatar: String(member.picture ?? ''),
        token,
        // El reloj del servidor manda: el token vence `expires_in` segundos después de entregarse.
        expiresAt: expiresIn > 0 ? now().getTime() + expiresIn * 1000 : null,
      };
    },

    publish,

    async insights() {
      throw new Error('LinkedIn no entrega métricas de perfiles personales.');
    },
  };
}
