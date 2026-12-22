import { useCallback, useEffect, useState } from 'react';
import { api, type ChannelInfo, DAY_MS, NETWORK_LABEL, type Profile } from '../api.ts';
import { Icon } from '../ui.tsx';

type Props = { profile: Profile; notice: string; onChanged: () => void };

/** Los permisos de la app de Meta que usa cada función de un canal de Instagram. */
const INSTAGRAM_PERMISSIONS = [
  ['Publicar piezas', 'instagram_basic, instagram_content_publish'],
  ['Analítica', 'instagram_manage_insights'],
  ['Primer comentario', 'instagram_manage_comments'],
];

/** Cómo está el canal: pendiente de la red, conectado (y cuándo vence), vencido para reconectar o sin conectar. */
function channelState(channel: ChannelInfo): string {
  if (channel.pending) return 'Pendiente de aprobación de LinkedIn: todavía no se puede conectar ni activar';
  const handle = channel.network === 'instagram' ? `@${channel.username}` : channel.username;
  const account = channel.username ? handle : 'Cuenta conectada';
  if (channel.connected) {
    if (channel.expiresAt === null) return `${account} · sin vencimiento`;
    const days = Math.floor((channel.expiresAt - Date.now()) / DAY_MS);
    return `${account} · vence en ${days} días, luego hay que reconectar`;
  }
  if (channel.username !== null && channel.expiresAt !== null && channel.expiresAt <= Date.now()) {
    return `${account} · venció: reconecta para seguir publicando`;
  }
  return 'Sin conectar';
}

/** Pestaña Canales del perfil: conectar cada red, ver su estado y desconectarla. */
export function Channels({ profile, notice, onChanged }: Props) {
  const [channels, setChannels] = useState<ChannelInfo[] | null>(null);
  const [error, setError] = useState(notice);
  const base = `/profiles/${profile.id}/channels`;

  const load = useCallback(async () => {
    setChannels(await api<ChannelInfo[]>(base));
  }, [base]);

  useEffect(() => {
    load().catch((failure) => setError((failure as Error).message));
  }, [load]);

  async function connect(channel: ChannelInfo) {
    setError('');
    try {
      const page = channel.network === 'linkedin' && profile.type === 'empresa'
        ? window.prompt('ID numérico de la página de LinkedIn. Si solo administras una, puedes dejarlo en blanco.', '')
        : '';
      if (page === null) return;
      const { url } = await api<{ url: string }>(`${base}/${channel.network}/start?organization=${encodeURIComponent(page.trim())}`, 'POST');
      window.location.href = url;
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  async function disconnect(channel: ChannelInfo) {
    if (!window.confirm(`¿Desconectar ${NETWORK_LABEL[channel.network]} de ${profile.name}?`)) return;
    await api(`${base}/${channel.network}`, 'DELETE');
    await load();
    onChanged();
  }

  const instagram = channels?.find((channel) => channel.network === 'instagram');
  const linkedin = channels?.find((channel) => channel.network === 'linkedin');

  return (
    <div className="scroll">
      {error && <p className="banner error">{error}</p>}
      <div className="list-section">
        <h2>Canales</h2>
        <div className="list">
          {channels?.map((channel) => (
            <div key={channel.network} className="list-row static">
              {channel.avatar ? (
                <img className="channel-avatar" src={channel.avatar} alt="" />
              ) : (
                <span className="nav-icon big" style={{ '--tone': 'var(--pink)' } as React.CSSProperties}>
                  <Icon name="image" size={18} />
                </span>
              )}
              <span className="list-main">
                <b>{NETWORK_LABEL[channel.network]}</b>
                <span className="muted">{channelState(channel)}</span>
              </span>
              {channel.connected && (
                <button type="button" className="destructive" onClick={() => disconnect(channel)}>
                  Desconectar
                </button>
              )}
              {!channel.pending && (
                <button
                  type="button"
                  className="primary"
                  disabled={!channel.configured && channel.network === 'instagram'}
                  onClick={() => connect(channel)}
                >
                  {channel.username !== null ? 'Reconectar' : 'Conectar'}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
      {channels
        ?.filter((channel) => channel.waiting > 0)
        .map((channel) => (
          <p key={channel.network} className="banner warning">
            {channel.waiting === 1 ? '1 publicación espera' : `${channel.waiting} publicaciones esperan`} a que se reconecte{' '}
            {NETWORK_LABEL[channel.network]}. Al reconectar salen; las que lleven más de 24 horas de atraso pasan a error.
          </p>
        ))}
      {channels
        ?.filter((channel) => !channel.configured && !channel.pending)
        .map((channel) => (
          <p key={channel.network} className="banner">
            {channel.setup}
          </p>
        ))}
      {instagram && (
        <div className="list-section">
          <h2>URL de redirección para la app de Meta</h2>
          <pre className="script">{instagram.redirectUri}</pre>
        </div>
      )}
      {linkedin && !linkedin.pending && (
        <div className="list-section">
          <h2>URL de redirección para la app de LinkedIn</h2>
          <pre className="script">{linkedin.redirectUri}</pre>
          <p className="muted note">
            {profile.type === 'empresa'
              ? 'La app requiere Community Management API con r_basicprofile, rw_organization_admin, w_organization_social y r_organization_social. Debe autorizar un superadministrador de la página.'
              : 'La app requiere Community Management API, Sign In with LinkedIn using OpenID Connect y Share on LinkedIn.'}{' '}
            El token dura 60 días. Al vencer hay que reconectar.
          </p>
        </div>
      )}
      {instagram && (
        <div className="list-section">
          <h2>Permisos de Instagram que usa cada función</h2>
          <div className="list">
            {INSTAGRAM_PERMISSIONS.map(([feature, permissions]) => (
              <div key={feature} className="list-row static">
                <span className="list-main">
                  <b>{feature}</b>
                  <span className="muted">{permissions}</span>
                </span>
              </div>
            ))}
          </div>
          <p className="muted note">
            Se agregan en la configuración de inicio de sesión de la app de Meta. Después hay que reconectar.
          </p>
        </div>
      )}
    </div>
  );
}
