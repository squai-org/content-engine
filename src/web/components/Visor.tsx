import { useCallback, useEffect, useRef, useState } from 'react';
import { channelId, composesOnPhoto, type CopyRef, currentFigures, formatIn, isSent, isUnresolved, type Look, NETWORK_LABEL, type Slide, slideLines } from '../../server/domain.ts';
import { api, appBase, type Card, type ChannelKey, type FileLink, FORMAT_LABEL, inProfile, isBusy, isVideo, isVideoFormat, type ItemChannel, type ItemView, missingMaterial, spokenDate, type Status, takesBackdrop, upload } from '../api.ts';
import { attempted, deliveryBadge, RECOVERY_LABEL, recover } from '../envios.ts';
import { useChanges } from '../cambios.ts';
import { leftBehind } from '../copy-drafts.ts';
import { newGuardado } from '../guardado.ts';
import type { Proposal } from '../publicaciones.ts';
import { useWorkDetail } from '../trabajo.ts';
import { useVideoLimit } from '../video-upload.ts';
import { isVideoFile } from '../../shared/video-upload.ts';
import { Boton } from './Boton.tsx';
import { BotonIcono } from './BotonIcono.tsx';
import { useVideoUpload, VideoProgress } from './CargaVideo.tsx';
import { Confirmar } from './Confirmar.tsx';
import { EstadoDeDestino, SalioONo } from './Destinos.tsx';
import { Enlace } from './Enlace.tsx';
import { Esqueleto } from './Esqueleto.tsx';
import { dayAndTime, FORMAT_ICON, isLate, NETWORK_ICON } from './Ficha.tsx';
import { Icono } from './Icono.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import { Informe } from './Informe.tsx';
import { Interruptor } from './Interruptor.tsx';
import { Laminas } from './Laminas.tsx';
import { Medios } from './Medios.tsx';
import { Mensaje } from './Mensaje.tsx';
import { type Accion, MenuAcciones } from './MenuAcciones.tsx';
import { PanelCentral } from './PanelCentral.tsx';
import { DetallesAvanzados } from './PiezaAvanzado.tsx';
import { CamposDePieza, type Forma } from './PiezaCampos.tsx';
import { Guion, GuionEditable } from './PiezaGuion.tsx';
import { Material, materialOf } from './PiezaMaterial.tsx';
import { Cuenta, Cuentas, PiezaResultados, type Publicada, useResultados, VerPublicacion } from './PiezaResultados.tsx';
import { Programar } from './Programar.tsx';
import { Progreso } from './Progreso.tsx';
import { Reprogramar } from './Reprogramar.tsx';
import { Salida } from './Salida.tsx';
import { Segmentado } from './Segmentado.tsx';
import { Selector } from './Selector.tsx';
import type { Momento } from './Tarjetas.tsx';
import type { Cita } from './Tareas.tsx';
import { TextoDeCanal } from './TextoDeCanal.tsx';
import { type Toma, Tomas } from './Tomas.tsx';
import { Avance } from './Trabajo.tsx';
import { Comparacion, Versiones } from './Versiones.tsx';
import './Visor.css';

const POLL_MS = 4000;

type Props = {
  item: string;
  /** El perfil del chat: la pieza de otro no se muestra. */
  profile: string;
  timezone: string;
  /** La versión que se vino a ver; sin ella, la que está en uso. */
  target?: CopyRef | null;
  /** La lámina que se vino a ver, desde 1. */
  slide?: number;
  /** El instante del video que se vino a ver, en la versión en que se señaló. */
  moment?: Momento;
  /** La ejecución que se vino a ver. */
  run?: string;
  /** Lo que el hilo propone publicar de esta pieza y espera a la persona: se ve completo y se confirma aquí. */
  proposal?: Proposal | null;
  /** Se confirmó, o no se pudo: el hilo se vuelve a leer. */
  onConfirmed: () => void;
  /** Cambia cuando algo del hilo avanza: el visor vuelve a leer la pieza. */
  pulse: string;
  /** Algo de la pieza cambió: lo demás de la app se vuelve a leer. */
  onChanged: () => void;
  onClose: () => void;
  /** Abre su chat al lado con lo que se mira citado: la versión del texto y, si hay varias, la lámina, o un instante del video. */
  onAsk: (about: Cita) => void;
  /** Abre su chat al lado, para escribirle a quien la está haciendo. */
  onWork: () => void;
  /** Va a la conversación donde se pidió. */
  onThread: (thread: string, message?: number) => void;
  /** Abre en la Biblioteca el archivo de una regla. */
  onFile: (file: FileLink) => void;
  /** Lleva a las cuentas de un perfil, para reconectar una. */
  onAccounts: (profile: string) => void;
};

const STATE: Record<Status, [string, Tono]> = {
  idea: ['Idea', 'neutra'],
  preproduccion: ['Guion por aprobar', 'advertencia'],
  'esperando-material': ['Falta material', 'advertencia'],
  produciendo: ['En curso', 'acento'],
  revision: ['Por aprobar', 'advertencia'],
  ajustes: ['Cambios por aplicar', 'advertencia'],
  aprobada: ['Programada', 'programada'],
  publicando: ['Publicando', 'acento'],
  publicada: ['Publicada', 'exito'],
  error: ['Con error', 'error'],
};

/** Lo que dice la imagen de una story, para leerlo sin mirarla. */
function TextoDeStory({ slides }: { slides: Slide[] }) {
  const lines = slides.flatMap(slideLines);
  return (
    <section className="sq-visor-texto cuerpo" aria-label="Texto de la story">
      <p>{lines.join('\n') || 'La foto va sola, sin texto.'}</p>
    </section>
  );
}

/** Qué se le está haciendo ahora mismo y cuánto lleva. */
function EnMarcha({ item, profile, pulse }: { item: string; profile: string; pulse: string }) {
  const { value } = useWorkDetail(profile, `pieza-${item}`, pulse);
  return (
    <div className="sq-visor-marcha" role="status">
      {value ? <Avance work={value} /> : <><p className="cuerpo">Empieza en un momento.</p><Progreso /></>}
    </div>
  );
}

type Ventana = 'programar' | 'ahora' | 'mover' | 'eliminar';

/** Una pieza en el centro, en el lugar del chat, con todos sus datos: se mira, se corrige, se aprueba y se programa aquí. */
export function Visor({ item: id, profile, timezone, target, slide, moment, run, proposal, onConfirmed, pulse, onChanged, onClose, onAsk, onWork, onThread, onFile, onAccounts }: Props) {
  const [item, setItem] = useState<ItemView | null>(null);
  const [failure, setFailure] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [channel, setChannel] = useState(target ? channelId(target) : '');
  /** La versión elegida para mirar; null sigue a la que está en uso. */
  const [picked, setPicked] = useState<number | null>(target?.number ?? null);
  const [against, setAgainst] = useState<number | null>(null);
  /** Lo mismo con las láminas o el video, que tienen sus propias versiones. */
  const [pickedLook, setPickedLook] = useState<number | null>(moment?.version ?? null);
  const [againstLook, setAgainstLook] = useState<number | null>(null);
  /** La lámina que se mira, desde 0. */
  const [current, setCurrent] = useState((slide ?? 1) - 1);
  const [open, setOpen] = useState<Ventana | null>(null);
  /** El destino del que la persona va a decir si salió. */
  const [asking, setAsking] = useState<ItemChannel | null>(null);
  /** Con una propuesta se ve primero lo que va a salir; desde ahí se pueden mirar las otras versiones. */
  const [comparing, setComparing] = useState(false);
  /** La pieza sola, sin sus datos al lado. */
  const [wide, setWide] = useState(false);
  const [guardado] = useState(newGuardado);
  const own = useRef<HTMLInputElement>(null);
  const video = useVideoUpload();
  const limit = useVideoLimit(profile);
  const results = useResultados(id, (item?.publications ?? []).filter(({ status }) => status === 'publicada').map(channelId));

  /** Solo cuenta la última lectura que se pidió: una de antes de guardar traería lo viejo. */
  const reading = useRef(0);
  const load = useCallback(async () => {
    const turn = ++reading.current;
    const loaded = await api<ItemView>(`/items/${id}`);
    if (turn !== reading.current) return;
    if (loaded.profile_id !== profile) throw new Error('Esa pieza no está en este perfil.');
    // Si se vino a ver la que está en uso, se sigue en ella cuando llegue otra.
    setPicked((current) => {
      const inUse = target && loaded.publications?.find((entry) => channelId(entry) === channelId(target))?.copy_version;
      return target && current === target.number && inUse === current ? null : current;
    });
    setItem(loaded);
    setFailure('');
  }, [id, profile, target]);

  useEffect(() => {
    let live = true;
    const read = () => load().catch((error: Error) => live && setFailure(error.message));
    read();
    const timer = setInterval(read, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [load, pulse]);

  // Lo que se cambia en otra ventana se ve sin esperar a la próxima lectura.
  useChanges(profile, id, () => void load().catch(() => {}));

  // Al confirmar o al cambiar de vista desaparece el botón que tenía el foco: sigue en el panel, para el teclado.
  useEffect(() => {
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('dialog.sq-central')?.focus({ preventScroll: true });
  }, [proposal?.id, comparing]);

  if (!item) {
    return (
      <PanelCentral title="Pieza" what="la pieza" onClose={onClose}>
        {failure ? <Mensaje tone="error" action={{ label: 'Reintentar', onAct: () => load().catch((error: Error) => setFailure(error.message)) }}>{failure}</Mensaje> : <Esqueleto label="Cargando la pieza" shape="pieza" />}
      </PanelCentral>
    );
  }

  const { allowed, status, spec, final_file: file } = item;
  const publications = item.publications ?? [];
  const publication = publications.find((entry) => channelId(entry) === channel) ?? publications[0];
  const here = publication ? channelId(publication) : '';
  /** Los canales de la pieza: los que puede tener y los que ya tiene, aunque su cuenta ya no esté. */
  const options = [...(item.channels ?? []), ...item.active_channels.filter((entry) => !item.channels?.some((option) => channelId(option) === channelId(entry))).map((entry) => ({ ...entry, connected: false }))];
  const profileOf = (entry: ChannelKey) => options.find((option) => channelId(option) === channelId(entry))?.profile_name ?? entry.profile_id;
  const nameOf = (entry: ChannelKey) => `${profileOf(entry)} en ${NETWORK_LABEL[entry.network]}`;
  const published = publications.filter((entry) => entry.status === 'publicada').map((entry): Publicada => ({
    id: channelId(entry), profile_id: entry.profile_id, network: entry.network, profile: profileOf(entry), label: nameOf(entry), permalink: entry.permalink, story: formatIn(item, entry) === 'story',
  }));
  /** Ya salió en todas partes: sus canales no se eligen y se mira cuenta por cuenta. */
  const over = published.length > 0 && published.length === publications.length;
  const seen = published.find((entry) => entry.id === here);
  const path = `/items/${id}/publications/${here}`;
  const versions = (item.copy_versions ?? []).filter((entry) => channelId(entry) === here);
  const shown = versions.find(({ number }) => number === (picked ?? publication?.copy_version)) ?? versions.find(({ number }) => number === publication?.copy_version);
  const compared = versions.find(({ number }) => number === against && number !== shown?.number);
  /** Una story sale sin copy: lo que dice está en la imagen, y no hay versiones de un texto que mirar. */
  const story = publication ? formatIn(item, publication) === 'story' : item.format === 'story';
  const cited = !story && shown ? { profile_id: shown.profile_id, network: shown.network, number: shown.number } : undefined;
  /** Un canal recién activado todavía no tiene ninguna versión: lo que se escriba es la primera. */
  const inUse = story || !shown || shown.number === publication?.copy_version;
  const looks = item.looks ?? [];
  const lookInUse = looks.find(({ assets }) => assets.join() === item.assets.join()) ?? looks.at(-1);
  /** Lo que se veía en una versión: entre `from` e `iteration` solo cambió el copy. */
  const lookOf = (version: number | null | undefined) => looks.find(({ from, iteration }) => version != null && from <= version && version <= iteration);
  const look = lookOf(pickedLook) ?? lookInUse;
  const comparedLook = looks.find(({ iteration }) => iteration === againstLook && iteration !== look?.iteration);
  const film = item.assets.some(isVideo);
  /** Un video solo ya ocupa todo el alto: ampliarlo no lo haría más grande, salvo que lleve debajo sus resultados. */
  const widenable = film ? comparedLook !== undefined || seen !== undefined : item.assets.length > 0 || looks.length > 0;
  const nameOfLook = (iteration: number) => `Versión ${iteration}${iteration === lookInUse?.iteration ? ' · en uso' : ''}`;
  const filmOf = (entry: Look): Toma => ({ label: nameOfLook(entry.iteration), src: entry === lookInUse ? `${appBase}media/${item.assets.find(isVideo)}` : `${appBase}api/items/${id}/composicion/video?version=${entry.iteration}` });
  /** Se miran láminas o un video que no son las que saldrían: no se pide un cambio ni se programa sobre ellas. */
  const oldLook = look !== lookInUse;
  /** Solo del texto en uso: una versión anterior no es la que se revisó. */
  const report = inUse && !oldLook && (story || shown) ? item.copy_reports?.[here] : undefined;
  const slides = oldLook && look ? look.assets : item.assets;
  const at = Math.min(current, Math.max(0, slides.length - 1));
  const several = item.assets.length > 1;
  const redrawable = status === 'revision' || status === 'error';
  const sent = !!publication && isSent(publication);
  const pending = publications.filter((entry) => !isSent(entry));
  /** Todo lo que falta por salir ya se confirmó: solo se puede mover. */
  const confirmed = status === 'aprobada' && !pending.some(({ withdrawn }) => withdrawn);
  /** Mirando una versión que no está en uso no se programa: no es la que saldría. */
  const schedulable = !oldLook && inUse && pending.length > 0 && (status === 'aprobada' || allowed.moves.includes('aprobada'));
  const output = proposal?.summary.output;
  const offered = proposal && output && !comparing ? { ...proposal, output } : null;
  const hasVersions = versions.length > 1 || looks.length > 1;
  const lastJob = item.jobs?.at(-1);
  const working = lastJob && isBusy(lastJob.status) ? lastJob : null;
  /** La última corrección del video no se pudo hacer: se repite con lo que se pidió, o se vuelve a otra versión. */
  const failed = film && status === 'error' && lastJob?.action === 'revise' && lastJob.status === 'failed';
  /** El video de ahora se corrige por instantes; el que hizo la persona sale como está. */
  const annotatable = film && !oldLook && !sent && allowed.moves.includes('ajustes');
  /** Desde que se intentó enviar, cada canal dice cómo quedó. */
  const told = attempted(item.active_channels);
  /** Algún canal no terminó de salir: se resuelve en su fila, y no se rehace la pieza. */
  const unsent = status === 'error' && item.active_channels.some(isUnresolved);
  const editing = status === 'preproduccion' && spec !== null && allowed.content;
  const waited = status === 'esperando-material';
  /** La foto, la voz o la grabación. De un post la foto es opcional: se deja con lo demás que se consulta. */
  const material = allowed.footage && !file && (
    <Material item={item} upload={video} waited={waited} disabled={takesBackdrop(item) && working !== null} onUploaded={() => void act(async () => {})} />
  );
  const materialFirst = waited || missingMaterial(item);
  /** Lo que sale es de otra versión: se cambió después de aprobarla. */
  const approvedLook = status === 'aprobada' ? looks.find((entry) => entry !== lookInUse && pending.some(({ assets }) => assets?.join() === entry.assets.join())) : undefined;

  async function act(what: () => Promise<unknown>) {
    // El botón se desactiva o desaparece: el foco se queda en el panel, para seguir con el teclado.
    document.activeElement?.closest('dialog')?.focus({ preventScroll: true });
    setBusy(true);
    setProblem('');
    try {
      await guardado.settle();
      await what();
      setPicked(null);
      setPickedLook(null);
    } catch (error) {
      setProblem((error as Error).message);
    }
    // También tras un fallo: pudo cambiar por otro lado.
    await load().catch(() => {});
    setBusy(false);
    onChanged();
  }
  /** Guarda un dato de la pieza. Quien lo llama espera a que se vuelva a leer. */
  async function save(changes: Record<string, unknown>) {
    await api(`/items/${id}`, 'PATCH', changes);
    await load();
    onChanged();
  }
  const change = (changes: Record<string, unknown>) => act(() => api(`/items/${id}`, 'PATCH', changes));
  const produce = () => act(() => api(`/items/${id}/run`, 'POST', { action: 'produce' }));
  /** Lo que se decide en una ventana parte de lo que ya se guardó. */
  const show = (window: Ventana) =>
    guardado.settle().then(
      () => setOpen(window),
      (error: Error) => setProblem(error.message),
    );
  const ask = (more: Partial<Cita> = {}) => onAsk({ id, title: item.title, ...more });

  const nextFree = () =>
    act(async () => {
      const { at } = await api<{ at: string | null }>(inProfile(`/slots/next?except=${id}`, item.profile_id));
      if (!at) throw new Error('No hay horarios definidos. Agrégalos en Ajustes, en el perfil.');
      await api(`/items/${id}`, 'PATCH', { scheduled_at: at, expected_scheduled_at: item.scheduled_at });
    });
  const toggleChannel = (option: ChannelKey, on: boolean) => {
    act(() => api(`/items/${id}/publications/${channelId(option)}`, on ? 'PUT' : 'DELETE'));
    if (on) setChannel(channelId(option));
  };
  const replace = (chosen: File) =>
    isVideoFile(chosen.name) ? video.send<ItemView>(item.profile_id, chosen, { target: 'asset', item: id }, () => void act(async () => {})) : act(() => upload(id, chosen));

  /** Confirma exactamente lo que se está viendo: si algo cambió, el servidor no la ejecuta y lo dice. */
  const confirmOffer = (id: string) =>
    act(async () => {
      try {
        const { error } = (await api(`/profiles/${profile}/proposals/${id}/confirm`, 'POST')) as Extract<Card, { type: 'propuesta' }>;
        if (error) throw new Error(error);
      } finally {
        onConfirmed();
      }
    });

  const done = () => {
    onConfirmed();
    onChanged();
    load().catch(() => {});
  };
  /** Lo que se puede hacer con un canal que no salió. */
  const settle = (destination: ItemChannel) => {
    const { recovery } = destination;
    if (recovery === 'programar') void show('programar');
    else if (recovery === 'decidir') setAsking(destination);
    else if (recovery) void act(() => recover(id, recovery, [destination]));
  };
  const dialog =
    asking ? (
      <SalioONo item={id} channel={asking} onClose={() => setAsking(null)} onTold={done} />
    ) : open === 'programar' || open === 'ahora' ? (
      <Programar item={id} scheduled={confirmed} now={open === 'ahora'} onClose={() => setOpen(null)} onScheduled={done} />
    ) : open === 'mover' ? (
      <Reprogramar item={item} proposed={item.scheduled_at} timezone={timezone} onClose={() => setOpen(null)} onMoved={done} />
    ) : open === 'eliminar' ? (
      <Confirmar
        title="¿Eliminar esta pieza?"
        detail={publications.some((entry) => entry.status === 'publicada') ? 'Se borra de la app con sus versiones. Lo que ya salió sigue en sus redes.' : 'Se borra con sus versiones y sus textos. No se puede deshacer.'}
        confirm="Eliminar"
        onClose={() => setOpen(null)}
        onConfirm={async () => {
          await api(`/items/${id}`, 'DELETE');
          onChanged();
          onClose();
        }}
      />
    ) : null;

  /** Solo lo que se puede hacer con la pieza como está. */
  const menu: Accion[] = [
    ...(item.conversation_id ? [{ icon: 'chat' as const, label: 'Ver la conversación', onAct: () => onThread(item.conversation_id as string, item.message_id ?? undefined) }] : []),
    ...(allowed.content && !file && item.iteration > 0 && item.format !== 'texto' ? [{ icon: 'subir' as const, label: 'Reemplazar con mi archivo…', disabled: busy || video.busy, onAct: () => own.current?.click() }] : []),
    ...(allowed.runs.includes('produce') && !working && status !== 'idea' && status !== 'error'
      ? [{ icon: 'rehacer' as const, label: item.iteration > 0 ? 'Rehacer desde cero' : 'Escribir otro guion', disabled: busy, onAct: produce }]
      : []),
    ...(allowed.renew && !working ? [{ icon: 'rehacer' as const, label: 'Renovar instrucciones', disabled: busy, onAct: () => act(() => api(`/items/${id}/renew-instructions`, 'POST')) }] : []),
    ...(allowed.moves.includes('preproduccion') ? [{ icon: 'deshacer' as const, label: 'Volver al guion', disabled: busy, onAct: () => change({ status: 'preproduccion' }) }] : []),
    ...(allowed.moves.includes('revision') ? [{ icon: 'deshacer' as const, label: 'Volver a revisión', disabled: busy, onAct: () => change({ status: 'revision' }) }] : []),
    ...(schedulable ? [{ icon: 'publicar' as const, label: 'Publicar ahora…', disabled: busy, onAct: () => show('ahora') }] : []),
    { icon: 'borrar', label: 'Eliminar la pieza…', destructive: true, disabled: busy, onAct: () => show('eliminar') },
  ];
  const tools = (
    <>
      {widenable && !offered && (
        <span className="sq-central-solo-al-lado">
          <BotonIcono icon="ampliar" label={wide ? 'Ver los datos' : 'Ampliar la pieza'} aria-pressed={wide} onClick={() => setWide(!wide)} />
        </span>
      )}
      <MenuAcciones label="Más acciones" actions={menu} />
      <input
        ref={own}
        type="file"
        accept=".jpg,.jpeg,.mp4,.mov"
        aria-label={isVideoFormat(item.format) ? 'Tu video' : 'Tu archivo'}
        hidden
        onChange={({ target }) => {
          const chosen = target.files?.[0];
          if (chosen) void replace(chosen);
          target.value = '';
        }}
      />
    </>
  );
  const trouble = (problem || failure) && <Mensaje tone="error">{problem || failure}</Mensaje>;

  if (offered) {
    const { at, timezone: zone } = offered.publication ?? { at: null, timezone };
    const [only, ...rest] = offered.output.destinations;
    const asked = !rest.length && only?.copy_version ? { profile_id: only.profile_id, network: only.network, number: only.copy_version } : undefined;
    return (
      <>
        <PanelCentral
          title={item.title}
          what="la pieza"
          tools={tools}
          onClose={onClose}
          actions={
            <>
              <Boton disabled={busy} onClick={() => ask({ copy: asked })}>
                Pedir un cambio
              </Boton>
              <Boton tone="principal" disabled={busy} onClick={() => confirmOffer(offered.id)}>
                {offered.summary.confirm}
              </Boton>
            </>
          }
        >
          {trouble}
          <div className="sq-visor-linea">
            <Insignia tone="advertencia">Por confirmar</Insignia>
          </div>
          <div className="sq-renglon">
            <span>Se publica el</span>
            {at === 'ahora' || !at ? 'Al confirmar' : spokenDate(at, zone)}
          </div>
          <p className="sq-visor-detalle nota">{offered.summary.detail}</p>
          <Salida output={offered.output} />
          <div className="sq-visor-mas">
            {schedulable && (
              <Boton tone="texto" onClick={() => show('programar')}>
                Elegir otra fecha
              </Boton>
            )}
            <Boton tone="texto" onClick={() => setComparing(true)}>
              {hasVersions ? 'Ver versiones y datos' : 'Ver todos los datos'}
            </Boton>
          </div>
        </PanelCentral>
        {dialog}
      </>
    );
  }

  const laminas = looks.some(({ assets }) => assets.length > 1);
  const kind = film ? 'del video' : laminas ? 'de las láminas' : 'de la imagen';
  const media = slides.length > 0 || looks.length > 0;
  // Mirando un canal que todavía no sale no hay cifras que mostrar: serían de otra cuenta.
  const figures = seen && (
    <PiezaResultados all={published} value={seen} results={results} timezone={timezone} onChange={chooseChannel} onAccounts={onAccounts} />
  );
  const work =
    status === 'idea' ? undefined : media ? (
      <>
        {film && look ? (
          <Tomas
            key={look.iteration}
            shown={filmOf(look)}
            against={comparedLook && filmOf(comparedLook)}
            start={look === lookOf(moment?.version) ? moment?.at : undefined}
            onMark={annotatable ? (second) => ask({ version: item.iteration, second }) : undefined}
          />
        ) : slides.some(isVideo) ? (
          <Medios assets={slides} />
        ) : (
          <Laminas
            label={look ? nameOfLook(look.iteration) : ''}
            assets={slides}
            current={at}
            onCurrent={setCurrent}
            against={comparedLook && { label: nameOfLook(comparedLook.iteration), assets: comparedLook.assets }}
          />
        )}
        {!film && comparedLook && comparedLook.assets.length !== slides.length && (
          <p className="sq-visor-detalle nota">
            La versión {comparedLook.iteration} tiene {comparedLook.assets.length} láminas y la {look?.iteration}, {slides.length}.
          </p>
        )}
      </>
    ) : spec ? (
      <div className="sq-visor-hoja sq-central-desplaza">
        {editing ? <GuionEditable item={item} spec={spec} guardado={guardado} onSave={save} /> : <Guion spec={spec} />}
      </div>
    ) : working ? (
      <Esqueleto label="La pieza todavía no está lista" shape="pieza" />
    ) : undefined;

  const [word, tone] = working && status !== 'publicando' ? (['En curso', 'acento'] as const) : waited ? ([`Falta ${materialOf(item).name.replace(/^la /, 'tu ')}`, 'advertencia'] as const) : (deliveryBadge(status, item.active_channels) ?? STATE[status]);
  const primary = working ? null : !inUse && !sent ? (
    <Boton tone="principal" disabled={busy} onClick={() => act(() => api(`${path}/versions/${shown.number}/restore`, 'POST', { revision: publication?.revision }))}>
      Usar esta versión
    </Boton>
  ) : oldLook ? (
    look?.usable && redrawable && (
      <Boton tone="principal" disabled={busy} onClick={() => act(() => api(`/items/${id}/versions/${look.iteration}/reproduce`, 'POST'))}>
        Usar esta versión
      </Boton>
    )
  ) : allowed.approve ? (
    <Boton tone="principal" disabled={busy} onClick={() => act(() => api(`/items/${id}/approve`, 'POST'))}>
      {allowed.as_is ? 'Producir la imagen' : missingMaterial(item) ? 'Aprobar el guion' : 'Aprobar y producir'}
    </Boton>
  ) : status === 'ajustes' && allowed.runs.includes('revise') ? (
    <Boton tone="principal" disabled={busy} onClick={() => act(() => api(`/items/${id}/run`, 'POST', { action: 'revise' }))}>
      Aplicar los cambios
    </Boton>
  ) : (status === 'idea' || (status === 'error' && !unsent)) && allowed.runs.includes('produce') ? (
    <Boton tone="principal" disabled={busy} onClick={produce}>
      {status === 'idea' ? 'Producir' : 'Reintentar'}
    </Boton>
  ) : null;
  const schedule = schedulable && !working && (
    <Boton tone={confirmed || primary || unsent ? 'neutro' : 'principal'} disabled={busy} onClick={() => show('programar')}>
      {confirmed ? 'Cambiar horario' : 'Programar…'}
    </Boton>
  );
  const askable = !working && !oldLook && !sent && status !== 'ajustes';
  const writing = {
    item: id,
    guardado,
    onSaved: ({ publications }: ItemView) => {
      // El canal queda con su revisión nueva desde ya: lo que se siga escribiendo parte de ella.
      setItem((current) => current && { ...current, publications });
      done();
    },
    onRejected: () => void load().catch(() => {}),
  };
  const copyHere = !publication ? null : story ? (
    <>
      {!oldLook && !file && composesOnPhoto(item) && item.assets.length > 0 && <TextoDeStory slides={spec?.slides ?? []} />}
      <p className="sq-visor-detalle nota">La story sale sin texto aparte.</p>
    </>
  ) : inUse && !compared && allowed.content && !sent && (shown || !(status === 'idea' || working)) ? (
    <TextoDeCanal key={here} {...writing} publication={publication} editable>
      {!publication.copy.trim() && item.iteration > 0 && (
        <div className="sq-visor-mas">
          <Boton onClick={() => ask({ text: `Escribe el texto para ${nameOf(publication)}.` })}>Pedir el texto</Boton>
        </div>
      )}
    </TextoDeCanal>
  ) : shown ? (
    <>
      <section className="sq-visor-texto cuerpo" aria-label="Texto">
        {compared ? <Comparacion before={compared.copy} after={shown.copy} /> : <p>{shown.copy}</p>}
      </section>
      {(shown.first_comment || compared?.first_comment) && (
        <section className="sq-visor-texto cuerpo" aria-label="Primer comentario">
          <h4 className="etiqueta">Primer comentario</h4>
          {compared ? <Comparacion before={compared.first_comment} after={shown.first_comment} /> : <p>{shown.first_comment}</p>}
        </section>
      )}
      {shown.request && !inUse && <p className="sq-visor-detalle nota">Se pidió: «{shown.request}»</p>}
    </>
  ) : (
    <p className="sq-visor-detalle cuerpo">{status === 'idea' || working ? 'El texto se escribe al producirla.' : 'Este canal todavía no tiene texto.'}</p>
  );
  const received = publication?.status === 'publicada' ? (publication.assets?.filter((asset) => isVideo(asset) && !item.assets.includes(asset)) ?? []) : [];
  const receivedFile = publication && file?.versions?.[channelId(publication)];

  return (
    <>
      <PanelCentral
        title={item.title || 'Pieza sin título'}
        what="la pieza"
        tools={tools}
        main={work && <>{work}{figures}</>}
        wide={wide && widenable}
        onClose={onClose}
        actions={
          <>
            {working && (
              <>
                <Boton onClick={onWork}>Escribir al productor</Boton>
                <Boton disabled={busy} onClick={() => act(() => api(`/jobs/${working.id}/cancel`, 'POST'))}>
                  Detener
                </Boton>
              </>
            )}
            {askable && (
              <Boton disabled={busy} onClick={() => ask({ copy: cited, ...(several && { slide: at + 1 }) })}>
                Pedir un cambio
              </Boton>
            )}
            {allowed.as_is && !working && (
              <Boton disabled={busy} onClick={() => act(() => api(`/items/${id}/approve-as-is`, 'POST'))}>
                Usar la foto sola
              </Boton>
            )}
            {schedule}
            {primary}
          </>
        }
      >
        {trouble}
        {!work && figures}
        <div className="sq-visor-linea">
          <Insignia tone={tone}>{word}</Insignia>
          <span className="sq-visor-tipo cuerpo">
            <Icono name={FORMAT_ICON[item.format]} />
            {FORMAT_LABEL[item.format]}
          </span>
          {item.iteration > 0 && looks.length < 2 && <span className="sq-visor-version cuerpo">Versión {item.iteration}</span>}
        </div>
        {looks.length > 1 && look && (
          <Versiones
            label={`Versión ${kind}`}
            againstLabel={film ? 'Comparar video con' : laminas ? 'Comparar láminas con' : 'Comparar imagen con'}
            versions={looks.map(({ iteration }) => ({ number: iteration, label: nameOfLook(iteration) }))}
            shown={look.iteration}
            onShow={(number) => {
              setPickedLook(number === lookInUse?.iteration ? null : number);
              setPicked(null);
            }}
            against={comparedLook?.iteration ?? null}
            onAgainst={setAgainstLook}
          />
        )}
        {oldLook && !sent && (
          <p className="sq-visor-detalle nota">
            {!look?.usable
              ? 'Esta versión se puede ver, pero ya no se puede volver a ella.'
              : redrawable
                ? `Si la usas, vuelven también sus textos${story ? '' : ' y su copy'}.`
                : 'Se puede volver a ella cuando la pieza esté en revisión.'}
          </p>
        )}
        {working && <EnMarcha item={id} profile={profile} pulse={`${pulse}/${working.id}/${working.status}`} />}
        <VideoProgress upload={video} limit={limit} />
        {failed && !oldLook ? (
          <Mensaje tone="error">No se pudo corregir el video: {item.error} Lo que ves es la versión anterior.</Mensaje>
        ) : (
          // Lo que falló en un canal se lee con ese canal.
          item.error && !working && !unsent && <Mensaje tone="error">{item.error}</Mensaje>
        )}
        {approvedLook && (
          <Mensaje tone="advertencia" action={{ label: 'Programar…', onAct: () => show('programar'), disabled: busy }}>
            Sale la versión {approvedLook.iteration}, que es la que aprobaste. Para que salga la que ves, apruébala otra vez.
          </Mensaje>
        )}
        {allowed.approve && missingMaterial(item) && <p className="sq-visor-detalle cuerpo">Al aprobarlo queda esperando {materialOf(item).name.replace(/^la /, 'tu ')}.</p>}
        {status === 'idea' && <CamposDePieza item={item} guardado={guardado} onSave={save} onFormat={change as (changes: Partial<Forma>) => void} />}
        {materialFirst && material}
        <div className="sq-renglon">
          <span>{status === 'publicada' ? 'Se publicó el' : 'Se publica el'}</span>
          {allowed.date ? (
            <button type="button" className="sq-visor-fecha" disabled={busy} onClick={() => show(status === 'aprobada' ? 'programar' : 'mover')}>
              <Icono name={status === 'aprobada' ? 'reloj' : 'calendario'} />
              {item.scheduled_at ? dayAndTime(item.scheduled_at, timezone) : 'Sin fecha'}
            </button>
          ) : (
            item.scheduled_at && dayAndTime(item.scheduled_at, timezone)
          )}
        </div>
        {allowed.date && status !== 'aprobada' && (isLate(item.scheduled_at) ? (
          <Mensaje tone="advertencia" action={{ label: 'Usar la siguiente libre', onAct: nextFree, disabled: busy }}>Esa hora ya pasó.</Mensaje>
        ) : !item.scheduled_at && (
          <div className="sq-visor-mas">
            <Boton tone="texto" disabled={busy} onClick={nextFree}>Usar la siguiente libre</Boton>
          </div>
        ))}
        {!over && (
          <section className="sq-renglones" aria-label="Canales">
            {options.map((option) => {
              const active = publications.find((entry) => channelId(entry) === channelId(option));
              const out = !!active && isSent(active);
              const destination = told && item.active_channels.find((entry) => channelId(entry) === channelId(option));
              const fixed = active ? out || publications.length === 1 : !option.connected;
              const row = (
                <div key={channelId(option)} className="sq-renglon">
                  <Icono name={NETWORK_ICON[option.network]} size={20} />
                  <span>
                    {nameOf(option)}
                    {!option.connected ? <span className="nota">Sin conectar</span> : active && publications.length === 1 && !out && <span className="nota">Necesita al menos un canal</span>}
                  </span>
                  <Interruptor label={nameOf(option)} on={!!active} disabled={busy || !allowed.content || fixed} onChange={(on) => toggleChannel(option, on)} />
                </div>
              );
              if (!destination) return row;
              const { status: state, reason, recovery } = destination;
              return (
                <div key={channelId(option)} className="sq-renglon-destino" role="group" aria-label={nameOf(option)}>
                  {row}
                  <EstadoDeDestino channel={destination} />
                  {reason && (
                    <Mensaje tone={state === 'error' ? 'error' : 'advertencia'} action={recovery ? { label: RECOVERY_LABEL[recovery], onAct: () => settle(destination), disabled: busy } : undefined}>
                      {reason}
                    </Mensaje>
                  )}
                </div>
              );
            })}
          </section>
        )}
        {publication && (
          <section className="sq-visor-canal" aria-label="Publicación">
            <div className="sq-visor-linea">
              <h3 className="subtitulo">Texto</h3>
              {/* Con las cifras a la vista la cuenta se cambia allí, y aquí solo se lee cuál es. */}
              {over && seen && (results.any ? published.length > 1 && <Cuenta of={seen} /> : <Cuentas all={published} value={seen} onChange={chooseChannel} />)}
            </div>
            {!over && publications.length > 1 &&
              (publications.length < 4 && new Set(publications.map(({ profile_id }) => profile_id)).size === 1 ? (
                <Segmentado label="Canal" value={here} options={publications.map((entry) => ({ value: channelId(entry), label: NETWORK_LABEL[entry.network] }))} onChange={chooseChannel} />
              ) : (
                <Selector label="Canal" value={here} options={publications.map((entry) => ({ value: channelId(entry), label: nameOf(entry), icon: NETWORK_ICON[entry.network] }))} onChange={chooseChannel} />
              ))}
            {publications.filter((entry) => entry !== publication && leftBehind(id, entry)).map((entry) => (
              <Mensaje key={channelId(entry)} tone="advertencia" action={{ label: 'Ver', onAct: () => chooseChannel(channelId(entry)) }}>
                Quedó un borrador tuyo sin guardar en {nameOf(entry)}.
              </Mensaje>
            ))}
            {publication.withdrawn && !sent && publication.status !== 'error' && <Mensaje tone="advertencia">Cambió después de aprobarse. En este canal no sale hasta que lo apruebes otra vez.</Mensaje>}
            {receivedFile && (
              <>
                <p className="sq-visor-detalle nota">Este canal recibe esta versión del video:</p>
                <Medios assets={[receivedFile.asset]} />
              </>
            )}
            {file && formatIn(item, publication) !== item.format && <p className="sq-visor-detalle nota">Sale como {FORMAT_LABEL[formatIn(item, publication)].toLowerCase()}.</p>}
            {shown && !story && (
              <Versiones
                label="Versión del texto"
                versions={versions.map(({ number }) => ({ number, label: `Versión ${number}${number === publication.copy_version ? ' · en uso' : ''}` }))}
                shown={shown.number}
                onShow={(number) => {
                  setPicked(number === publication.copy_version ? null : number);
                  setPickedLook(null);
                }}
                against={compared?.number ?? null}
                onAgainst={setAgainst}
              />
            )}
            {copyHere}
            {seen?.permalink && !results.any && <p className="sq-visor-enlaces cuerpo"><VerPublicacion of={seen} /></p>}
            {(!allowed.content || sent) && inUse && !compared && <TextoDeCanal key={`${here}-pendiente`} {...writing} publication={publication} editable={false} />}
            {!sent && inUse && !oldLook && <Informe reports={[{ report }]} figures={currentFigures(item.events ?? [])} />}
            {(received.length > 0 || (item.format === 'carrusel' && publication.network === 'linkedin' && !oldLook && item.assets.length > 0)) && (
              <p className="sq-visor-enlaces cuerpo">
                {received.map((asset) => (
                  <Enlace key={asset} href={`${appBase}media/${asset}`}>Ver el video que recibió este canal</Enlace>
                ))}
                {item.format === 'carrusel' && publication.network === 'linkedin' && !oldLook && item.assets.length > 0 && (
                  <Enlace href={`${appBase}api/items/${id}/documento.pdf`}>Documento PDF de {item.assets.length} páginas</Enlace>
                )}
              </p>
            )}
          </section>
        )}
        {item.cleaned_at && <p className="sq-visor-detalle nota">Terminó: el {spokenDate(item.cleaned_at, timezone)} se borraron sus archivos intermedios. Queda lo que se publicó.</p>}
        {item.perfil_actual && <p className="sq-visor-detalle nota">Se aprobó antes de guardar con qué se hizo: si la cambias, usa el perfil como está ahora.</p>}
        <DetallesAvanzados
          item={item}
          timezone={timezone}
          guardado={guardado}
          run={run}
          material={materialFirst ? undefined : material || undefined}
          fieldsShown={status === 'idea'}
          onSave={save}
          onFormat={change as (changes: Partial<Forma>) => void}
          onAct={(what) => void act(what)}
          onFile={onFile}
        />
        {proposal && comparing && (
          <div className="sq-visor-mas">
            <Boton tone="texto" onClick={() => setComparing(false)}>
              Ver lo que sale
            </Boton>
          </div>
        )}
      </PanelCentral>
      {dialog}
    </>
  );

  function chooseChannel(value: string) {
    setChannel(value);
    setPicked(null);
    setAgainst(null);
  }
}
