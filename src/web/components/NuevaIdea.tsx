import { useEffect, useState } from 'react';
import { api, canActivate, channelId, type ChannelInfo, type ChannelKey, DEFAULT_TIME, type ItemView, localClock, NETWORK_LABEL, type Profile, readSchedule, toZonedInput } from '../api.ts';
import { newGuardado } from '../guardado.ts';
import { Boton } from './Boton.tsx';
import { Campo } from './Campo.tsx';
import { CampoFecha } from './CampoFecha.tsx';
import { Esqueleto } from './Esqueleto.tsx';
import { NETWORK_ICON } from './Ficha.tsx';
import { Icono } from './Icono.tsx';
import { Interruptor } from './Interruptor.tsx';
import { Mensaje } from './Mensaje.tsx';
import { PanelCentral } from './PanelCentral.tsx';
import { type Forma, FormatoDePieza } from './PiezaCampos.tsx';
import { Eleccion, Selector } from './Selector.tsx';
import { SelectorHora } from './SelectorHora.tsx';

type Owners = { profiles: Profile[]; connected: Record<string, ChannelKey[]> };

/** Los perfiles activos, que son los que pueden tener una pieza, y sus canales conectados. */
async function loadOwners(): Promise<Owners> {
  const profiles = (await api<Profile[]>('/profiles')).filter(({ active }) => active);
  const infos = await Promise.all(profiles.map(({ id }) => api<ChannelInfo[]>(`/profiles/${id}/channels`)));
  const connected = Object.fromEntries(profiles.map(({ id }, index) => [id, infos[index].filter((info) => info.connected).map(({ network }) => ({ profile_id: id, network }))]));
  return { profiles, connected };
}

type Props = {
  /** El perfil dueño con que empieza, si está activo. */
  profile: string;
  timezone: string;
  /** La fecha del hueco donde se creó, si salió de uno. */
  at: string | null;
  onCreated: (item: ItemView) => void;
  onClose: () => void;
};

/** Una idea en blanco, en el lugar donde después se ve la pieza. */
export function NuevaIdea({ profile, timezone, at, onCreated, onClose }: Props) {
  const [owners, setOwners] = useState<Owners | null>(null);
  const [failure, setFailure] = useState('');
  const [owner, setOwner] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  // Se leen al crear, después de que los campos guarden lo último que se escribió.
  const [texts] = useState({ title: '', message: '' });
  const [, redraw] = useState(0);
  const [form, setForm] = useState<Forma>({ format: 'post', story_material: 'foto', voiceover: false });
  const [[day = '', time = ''], setDate] = useState(() => toZonedInput(at, timezone).split('T'));
  const [guardado] = useState(newGuardado);
  const [creating, setCreating] = useState(false);
  const schedule = readSchedule(day, time, timezone, new Date(), null);

  const load = () => {
    setFailure('');
    loadOwners().then(
      (loaded) => {
        const first = loaded.profiles.find(({ id }) => id === profile) ?? loaded.profiles[0];
        setOwners(loaded);
        if (first) own(first.id, loaded);
      },
      (error: Error) => setFailure(error.message),
    );
  };
  useEffect(load, []);

  /** Sale por todos los canales del dueño hasta que se diga otra cosa. */
  function own(id: string, { connected }: Owners) {
    setOwner(id);
    setChosen(connected[id].map(channelId));
  }
  const write = (field: keyof typeof texts) => async (text: string) => {
    texts[field] = text;
    redraw((count) => count + 1);
  };

  const active = owners?.profiles.find(({ id }) => id === owner);
  // Una empresa también puede salir por los canales de personas, para amplificarla.
  const options = active && owners ? owners.profiles.filter((other) => canActivate(active, other)).flatMap((other) => owners.connected[other.id].map((channel) => ({ channel, key: channelId(channel) as string, name: `${other.name} en ${NETWORK_LABEL[channel.network]}` }))) : [];

  async function create() {
    setCreating(true);
    setFailure('');
    try {
      await guardado.settle();
      const channels = options.filter(({ key }) => chosen.includes(key)).map(({ channel }) => channel);
      onCreated(await api<ItemView>('/items', 'POST', { ...texts, ...form, scheduled_at: schedule.at, profile_id: owner, channels }));
    } catch (error) {
      setFailure((error as Error).message);
      setCreating(false);
    }
  }

  return (
    <PanelCentral
      title="Nueva idea"
      what="la idea nueva"
      onClose={onClose}
      actions={
        active && (
          <Boton tone="principal" disabled={creating || !!schedule.error} onClick={create}>
            Crear
          </Boton>
        )
      }
    >
      {failure && <Mensaje tone="error" action={owners ? undefined : { label: 'Reintentar', onAct: load }}>{failure}</Mensaje>}
      {!owners && !failure && <Esqueleto label="Cargando los perfiles" shape="filas" rows={4} />}
      {owners && !active && <Mensaje tone="info">Ningún perfil está activo. Conecta un canal en Ajustes, en Perfiles, para crear piezas.</Mensaje>}
      {owners && active && (
        <>
          <Campo kind="corto" label="Idea" placeholder="De qué trata la pieza" value={texts.title} guardado={guardado} onSave={write('title')} />
          <Campo kind="largo" label="Mensaje" placeholder="Qué se debe entender" value={texts.message} guardado={guardado} onSave={write('message')} />
          <FormatoDePieza value={form} onChange={(change) => setForm({ ...form, ...change })} />
          {owners.profiles.length > 1 && (
            <Eleccion label="Perfil">
              <Selector label="Perfil" value={owner} options={owners.profiles.map(({ id, name }) => ({ value: id, label: name }))} onChange={(id) => own(id, owners)} />
            </Eleccion>
          )}
          <section className="sq-renglones" aria-label="Canales">
            {options.map(({ channel, key, name }) => (
              <div key={key} className="sq-renglon">
                <Icono name={NETWORK_ICON[channel.network]} size={20} />
                <span>{name}</span>
                <Interruptor label={name} on={chosen.includes(key)} onChange={(on) => setChosen(on ? [...chosen, key] : chosen.filter((other) => other !== key))} />
              </div>
            ))}
          </section>
          <CampoFecha label="Se publica el" value={day || null} today={localClock(new Date(), timezone).date} onChange={(picked) => setDate([picked ?? '', picked ? time || DEFAULT_TIME : ''])} />
          <SelectorHora label="Hora" zone={timezone} value={time || null} onChange={(picked) => setDate([day, picked ?? ''])} warning={schedule.warning} error={schedule.error} />
        </>
      )}
    </PanelCentral>
  );
}
