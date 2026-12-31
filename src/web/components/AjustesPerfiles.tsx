import { type FormEvent, useId, useState } from 'react';
import { accountName, api, type ChannelInfo, DAY_MS, NETWORK_LABEL, type Profile, type ProfileType } from '../api.ts';
import { Ajuste, Grupo, useGuardar } from './Ajuste.tsx';
import { AjustesPlanificacion } from './AjustesPlanificacion.tsx';
import './AjustesPerfiles.css';
import { Avatar } from './Avatar.tsx';
import { Boton } from './Boton.tsx';
import { BotonIcono } from './BotonIcono.tsx';
import './Campo.css';
import { Confirmar } from './Confirmar.tsx';
import { Dialogo } from './Dialogo.tsx';
import { Etiqueta, helpId } from './Etiqueta.tsx';
import { Icono } from './Icono.tsx';
import { Insignia } from './Insignia.tsx';
import { Mensaje } from './Mensaje.tsx';
import { Segmentado } from './Segmentado.tsx';
import { Selector } from './Selector.tsx';

/** Un perfil con cómo está cada una de sus redes. */
export type Cuentas = { profile: Profile; channels: ChannelInfo[] };

const TYPE_LABEL: Record<ProfileType, string> = { empresa: 'Empresa', persona: 'Persona' };
const TYPES = [
  { value: 'persona' as const, label: TYPE_LABEL.persona },
  { value: 'empresa' as const, label: TYPE_LABEL.empresa },
];

/** El acceso a la cuenta venció: no publica hasta reconectarla. */
const expired = ({ connected, username, expiresAt }: ChannelInfo) => !connected && username !== null && expiresAt !== null && expiresAt <= Date.now();
/** Cuántas cuentas hay que reconectar. */
export const porReconectar = (all: Cuentas[]) => all.flatMap(({ channels }) => channels).filter(expired).length;

/** Los perfiles, uno por fila. */
export const ListaDePerfiles = ({ all, onOpen }: { all: Cuentas[]; onOpen: (profile: string) => void }) => (
  <div className="sq-ajustes-grupo">
    {all.map(({ profile, channels }) => {
      const networks = channels.filter((channel) => channel.connected || expired(channel)).map(({ network }) => NETWORK_LABEL[network]);
      return (
        <button key={profile.id} type="button" className="sq-ajuste" onClick={() => onOpen(profile.id)}>
          <span aria-hidden="true">
            <Avatar name={profile.name} image={profile.avatar || null} />
          </span>
          <span className="sq-ajuste-texto cuerpo">
            <span>{profile.name}</span>
            <span>
              {TYPE_LABEL[profile.type]} · {networks.length ? new Intl.ListFormat('es').format(networks) : 'sin cuentas'}
            </span>
          </span>
          {channels.some(expired) && <Insignia tone="advertencia">Reconectar</Insignia>}
          <Icono name="derecha" />
        </button>
      );
    })}
  </div>
);

/** El alta de un perfil, en la misma ventana. */
export function NuevoPerfil({ profiles, onCreated, onClose }: { profiles: Profile[]; onCreated: (profile: Profile) => Promise<unknown>; onClose: () => void }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<ProfileType>('persona');
  const [copyFrom, setCopyFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onCreated(await api<Profile>('/profiles', 'POST', { name, type, copyFrom: copyFrom || undefined }));
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="sq-ajustes-alta" onSubmit={submit}>
      {error && <Mensaje tone="error">{error}</Mensaje>}
      <div className="sq-ajustes-grupo">
        <Ajuste wide name="Nombre">
          <div className="sq-campo">
            <input className="sq-campo-caja" type="text" autoComplete="off" aria-label="Nombre" autoFocus required value={name} onChange={(event) => setName(event.target.value)} />
          </div>
        </Ajuste>
        <Ajuste wide name="Tipo">
          <Segmentado label="Tipo" value={type} options={TYPES} onChange={setType} />
        </Ajuste>
        <Ajuste wide name="Copiar configuración de" detail="Copia sus plantillas, su sistema de diseño y sus skills. Editar la copia no cambia el perfil original.">
          <Selector
            label="Copiar configuración de"
            value={copyFrom}
            options={[{ value: '', label: 'Ninguno' }, ...profiles.map(({ id, name }) => ({ value: id, label: name }))]}
            onChange={setCopyFrom}
          />
        </Ajuste>
      </div>
      <div className="sq-ajustes-fin">
        <Boton tone="texto" onClick={onClose}>
          Cancelar
        </Boton>
        <Boton type="submit" tone="principal" disabled={busy || !name.trim()}>
          Crear perfil
        </Boton>
      </div>
    </form>
  );
}

/** Cómo está la cuenta: pendiente de la red, conectada (y cuándo vence), vencida o sin conectar. */
function channelState(channel: ChannelInfo): string {
  if (channel.pending) return 'Pendiente de aprobación de LinkedIn: todavía no se puede conectar ni activar.';
  const account = accountName(channel);
  if (channel.connected) {
    if (channel.expiresAt === null) return `${account} · sin vencimiento`;
    const days = Math.floor((channel.expiresAt - Date.now()) / DAY_MS);
    return `${account} · ${days < 1 ? 'vence hoy' : `vence en ${days} ${days === 1 ? 'día' : 'días'}`}`;
  }
  if (expired(channel)) return `${account} · venció`;
  return channel.configured ? 'Sin conectar' : channel.setup;
}

const PAGE_HELP = 'Escribe su número, o déjalo vacío si solo administras una página';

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
          <Etiqueta field={id} label="ID de la página" help={PAGE_HELP} />
          <input id={id} type="text" inputMode="numeric" className="sq-campo-caja" aria-describedby={helpId(id, PAGE_HELP)} value={page} onChange={(event) => setPage(event.target.value)} />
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

type PerfilProps = Cuentas & {
  timezone: string;
  /** Por qué no se conectó la cuenta de la que se vuelve. */
  notice: string;
  /** Se desconectó una cuenta. */
  onChanged: () => Promise<unknown>;
};

/** Un perfil: sus cuentas y su planificación. */
export function Perfil({ profile, channels, timezone, notice, onChanged }: PerfilProps) {
  /** La página de LinkedIn que falta decir, o la cuenta que se va a desconectar. */
  const [asking, setAsking] = useState(false);
  const [leaving, setLeaving] = useState<ChannelInfo | null>(null);
  const { save, failed } = useGuardar();
  const base = `/profiles/${profile.id}/channels`;

  async function start(network: ChannelInfo['network'], page = '') {
    const { url } = await api<{ url: string }>(`${base}/${network}/start?organization=${encodeURIComponent(page)}`, 'POST');
    window.location.href = url;
  }

  return (
    <>
      {notice && <Mensaje tone="error">{notice}</Mensaje>}
      {channels
        .filter(({ waiting }) => waiting > 0)
        .map(({ network, waiting }) => (
          <Mensaje key={network} tone="advertencia">
            {waiting === 1 ? '1 publicación espera' : `${waiting} publicaciones esperan`} a que se reconecte {NETWORK_LABEL[network]}. Al reconectar salen; las que lleven más de 24 horas de atraso pasan a error.
          </Mensaje>
        ))}
      <Grupo title="Canales">
        {channels.map((channel) => {
          const { network, connected, configured, pending, username } = channel;
          const label = NETWORK_LABEL[network];
          const verb = username === null ? 'Conectar' : 'Reconectar';
          return (
            <Ajuste key={network} name={label} detail={channelState(channel)} error={failed(network)} before={<span className="sq-ajuste-red"><Icono name={network} size={24} /></span>}>
              {!pending && (
                <Boton
                  tone={connected ? 'neutro' : 'principal'}
                  aria-label={`${verb} ${label}`}
                  disabled={!configured}
                  onClick={() => (network === 'linkedin' && profile.type === 'empresa' ? setAsking(true) : save(network, () => start(network), true))}
                >
                  {verb}
                </Boton>
              )}
              {connected && <BotonIcono icon="desconectar" label={`Desconectar ${label}`} onClick={() => setLeaving(channel)} />}
            </Ajuste>
          );
        })}
      </Grupo>
      <AjustesPlanificacion profile={profile} timezone={timezone} />
      {asking && <PaginaDeLinkedIn onConnect={(page) => start('linkedin', page)} onClose={() => setAsking(false)} />}
      {leaving && (
        <Confirmar
          title={`¿Desconectar ${NETWORK_LABEL[leaving.network]} de ${profile.name}?`}
          detail="Lo que tenga programado ahí espera hasta que lo reconectes."
          confirm="Desconectar"
          onConfirm={async () => {
            await api(`${base}/${leaving.network}`, 'DELETE');
            await onChanged();
          }}
          onClose={() => setLeaving(null)}
        />
      )}
    </>
  );
}
