import { useCallback, useId, useState } from 'react';
import { accountName, api, type ChannelInfo, DAY_MS, NETWORK_LABEL, type Profile } from '../api.ts';
import { useCarga } from '../carga.ts';
import { Boton } from '../components/Boton.tsx';
import { Carga } from '../components/Carga.tsx';
import { Confirmar } from '../components/Confirmar.tsx';
import { Dialogo } from '../components/Dialogo.tsx';
import { Icon } from '../ui.tsx';
import '../components/Campo.css';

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
  const account = accountName(channel);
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

/** Qué página de LinkedIn se conecta. Quien administra solo una no necesita decirlo. */
function PaginaDeLinkedIn({ onConnect, onClose }: { onConnect: (page: string) => Promise<void>; onClose: () => void }) {
  const id = useId();
  const [page, setPage] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  return (
    <Dialogo title="Conectar LinkedIn" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setFailure('');
          onConnect(page.trim()).catch((problem: Error) => {
            setFailure(problem.message);
            setBusy(false);
          });
        }}
      >
        <div className="sq-campo">
          <label className="etiqueta" htmlFor={id}>ID de la página</label>
          <input id={id} type="text" inputMode="numeric" className="sq-campo-caja" aria-describedby={`${id}-ayuda`} value={page} onChange={(event) => setPage(event.target.value)} />
          <span id={`${id}-ayuda`} className="sq-campo-pie nota">Un número. Si solo administras una página, déjalo vacío.</span>
        </div>
        {failure && <p className="sq-dialogo-error cuerpo" role="alert">{failure}</p>}
        <div className="sq-dialogo-acciones">
          <Boton tone="texto" onClick={onClose}>Cancelar</Boton>
          <Boton type="submit" tone="principal" disabled={busy}>Conectar</Boton>
        </div>
      </form>
    </Dialogo>
  );
}

/** Pestaña Canales del perfil: conectar cada red, ver su estado y desconectarla. */
export function Channels({ profile, notice, onChanged }: Props) {
  const [error, setError] = useState(notice);
  /** La página de LinkedIn que falta decir, o el canal que se va a desconectar. */
  const [asking, setAsking] = useState(false);
  const [leaving, setLeaving] = useState<ChannelInfo | null>(null);
  const base = `/profiles/${profile.id}/channels`;

  const load = useCallback(() => api<ChannelInfo[]>(base), [base]);
  const { value: channels, error: loadError, reload, retry } = useCarga(load);

  async function start(network: ChannelInfo['network'], page = '') {
    const { url } = await api<{ url: string }>(`${base}/${network}/start?organization=${encodeURIComponent(page)}`, 'POST');
    window.location.href = url;
  }

  function connect({ network }: ChannelInfo) {
    setError('');
    if (network === 'linkedin' && profile.type === 'empresa') setAsking(true);
    else start(network).catch((failure: Error) => setError(failure.message));
  }

  async function disconnect(channel: ChannelInfo) {
    await api(`${base}/${channel.network}`, 'DELETE');
    await reload();
    onChanged();
  }

  const instagram = channels?.find((channel) => channel.network === 'instagram');
  const linkedin = channels?.find((channel) => channel.network === 'linkedin');

  return (
    <div className="scroll">
      {(error || (channels && loadError)) && <p className="banner error">{error || loadError}</p>}
      {asking && <PaginaDeLinkedIn onConnect={(page) => start('linkedin', page)} onClose={() => setAsking(false)} />}
      {leaving && (
        <Confirmar
          title={`¿Desconectar ${NETWORK_LABEL[leaving.network]} de ${profile.name}?`}
          detail="Lo que tenga programado ahí espera hasta que lo reconectes."
          confirm="Desconectar"
          onConfirm={() => disconnect(leaving)}
          onClose={() => setLeaving(null)}
        />
      )}
      <div className="list-section">
        <h2>Canales</h2>
        {!channels && <Carga label="Cargando los canales" error={loadError} onRetry={retry} shape="lista" rows={2} />}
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
                <button type="button" className="destructive" onClick={() => setLeaving(channel)}>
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
