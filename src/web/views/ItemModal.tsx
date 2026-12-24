import { appBase } from '../api.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SelectorHora } from '../components/SelectorHora.tsx';
import {
  type Annotation,
  type AnnotationTarget,
  api,
  ApiError,
  type FileLink,
  channelId,
  type ChannelOption,
  currentFigures,
  durationKey,
  FORMAT_LABEL,
  FORMATS,
  type Format,
  type Propuesta,
  PROPUESTA_LABEL,
  DEFAULT_TIME,
  readSchedule,
  guionText,
  hasBackdrop,
  hasRecordedVideo,
  hasVoice,
  recordsVideo,
  STORY_MATERIALS,
  takesBackdrop,
  takesVoice,
  isBusy,
  instant,
  isVideo,
  isVideoFormat,
  missingMaterial,
  type ItemView,
  MAX_CAPTION,
  NETWORK_LABEL,
  ruleFile,
  requiresCtaWord,
  type Publication,
  type PublicationStatus,
  type Slide,
  STATUS_LABEL,
  type Status,
  type Taxonomy,
  localClock,
  toZonedInput,
  upload,
  uploadMaterial,
  usd,
} from '../api.ts';
import type { Draft } from '../App.tsx';
import { Icon, Modal, Segmented } from '../ui.tsx';
import { ItemRuns } from './ItemRuns.tsx';
import type { LogsScope } from './Logs.tsx';
import { CampoFecha } from '../components/CampoFecha.tsx';
import { Origen } from '../components/Origen.tsx';
import { limitText, useVideoUpload, VideoProgress } from '../components/CargaVideo.tsx';
import { useVideoLimit } from '../video-upload.ts';
import { isVideoFile } from '../../shared/video-upload.ts';
import { type OwnerChoice, OwnerFields } from './OwnerFields.tsx';

type Props = {
  itemId: string | null;
  /** La ejecución que se abre al entrar, si viene de la Cola. */
  runId: string | null;
  draft: Draft | null;
  /** El perfil activo: el dueño que se propone para una pieza nueva. */
  profile: string;
  taxonomy: Taxonomy;
  /** La zona horaria del servidor: la fecha se muestra y se edita en ella, no en la del navegador. */
  timezone: string;
  onClose: () => void;
  onChanged: () => void;
  onCreated: (id: string) => void;
  onShowLogs: (scope: LogsScope) => void;
  /** Abre una base o ficha de servicio en Archivos. */
  onShowFile: (file: FileLink) => void;
  /** Va al hilo que pidió la pieza. */
  onOpenThread: (profile: string, thread: string, message?: number) => void;
};

type Fields = {
  title: string;
  message: string;
  pillar: string;
  format: Format;
  /** El selector de la story: foto o video. */
  story_material: (typeof STORY_MATERIALS)[number];
  /** El motion con voz en off o sin voz. */
  voiceover: boolean;
  service: string;
  funnel: string;
  cta: string;
  cta_word: string;
  hook: string;
  situation: string;
  /** La fecha y la hora del reloj de la zona configurada, "YYYY-MM-DD" y "HH:MM", o vacías. */
  scheduled_date: string;
  scheduled_time: string;
  /** La fecha guardada de la que partió lo editado. */
  scheduled_base: string | null;
  notes: Notes;
  keep_visible: string;
  conversions: string;
  /** La duración objetivo de una pieza de video, en segundos; vacía sin proponer. */
  target_seconds: string;
  /** La preproducción que la persona corrige antes de aprobar: guion, tomas, propuesta y láminas. */
  script: string;
  tomas: string;
  propuesta: Propuesta;
  slides: Pick<Slide, 'kicker' | 'title' | 'body'>[];
};

/**
 * El texto de cada anotación por destino: 'general', 'copy', 'guion', `perfil/red`, el número de lámina (o de beat,
 * en un reel animado) o `@segundos` para un instante del video.
 */
type Notes = Record<string, string>;

const AT = /^@(\d+(?:\.\d+)?)$/;

function notesOf(annotations: Annotation[]): Notes {
  const notes: Notes = {};
  for (const { target, text, at } of annotations) {
    const key = at === undefined ? String(target) : `@${at}`;
    notes[key] = notes[key] ? `${notes[key]}
${text}` : text;
  }
  return notes;
}

function annotationsOf(notes: Notes): Annotation[] {
  return Object.entries(notes)
    .filter(([, text]) => text.trim())
    .map(([key, text]): Annotation => {
      const at = AT.exec(key);
      if (at) return { target: 'general', at: Number(at[1]), text };
      return { target: /^\d+$/.test(key) ? Number(key) : (key as AnnotationTarget), text };
    });
}

/** El copy y el primer comentario de cada canal activo, por `perfil/red`. */
type Texts = Record<string, Pick<Publication, 'copy' | 'first_comment'>>;


function textsOf(item: ItemView | null): Texts {
  return Object.fromEntries(
    (item?.publications ?? []).map((publication) => [
      channelId(publication),
      { copy: publication.copy, first_comment: publication.first_comment },
    ]),
  );
}

const PUBLICATION_LABEL: Record<PublicationStatus, string> = {
  programada: 'Programada',
  publicando: 'Publicando',
  publicada: 'Publicada',
  'esperando-reconexion': 'Esperando reconexión',
  error: 'Error',
};

/** Estados en los que se muestra que el agente o la publicación están en curso. */
const WORKING: Status[] = ['produciendo', 'ajustes', 'publicando'];

const PROPUESTA_PARTS = Object.keys(PROPUESTA_LABEL) as (keyof Propuesta)[];

function scheduleFields(at: string | null, timezone: string) {
  const [scheduled_date = '', scheduled_time = ''] = toZonedInput(at, timezone).split('T');
  return { scheduled_date, scheduled_time };
}

function fieldsOf(item: ItemView | null, draft: Draft | null, timezone: string): Fields {
  return {
    title: item?.title ?? '',
    message: item?.message ?? '',
    pillar: item?.pillar ?? '',
    format: item?.format ?? 'post',
    story_material: item?.story_material ?? 'foto',
    voiceover: item?.voiceover ?? false,
    service: item?.service ?? '',
    funnel: item?.funnel ?? '',
    cta: item?.cta ?? '',
    cta_word: item?.cta_word ?? '',
    hook: item?.hook ?? '',
    situation: item?.situation ?? '',
    ...scheduleFields(item?.scheduled_at ?? draft?.scheduled_at ?? null, timezone),
    scheduled_base: item?.scheduled_at ?? null,
    notes: notesOf(item?.annotations ?? []),
    keep_visible: item?.keep_visible ?? '',
    conversions: item?.conversions == null ? '' : String(item.conversions),
    target_seconds: item?.target_seconds == null ? '' : String(item.target_seconds),
    script: item?.spec?.script || (item?.spec?.guion?.beats ?? []).map((beat) => beat.text).join('\n\n'),
    tomas: item?.spec?.tomas ?? '',
    propuesta: item?.spec?.propuesta ?? { visual: '', animaciones: '', recursos: '', sonido: '' },
    slides: (item?.spec?.slides ?? []).map(({ kicker, title, body }) => ({ kicker, title, body })),
  };
}

export function ItemModal({
  itemId,
  runId,
  draft,
  profile,
  taxonomy,
  timezone,
  onClose,
  onChanged,
  onCreated,
  onShowLogs,
  onShowFile,
  onOpenThread,
}: Props) {
  const [item, setItem] = useState<ItemView | null>(null);
  const [fields, setFields] = useState<Fields>(() => fieldsOf(null, draft, timezone));
  const [texts, setTexts] = useState<Texts>({});
  const [tab, setTab] = useState('');
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  /** Al crear: el perfil dueño elegido, sus canales y su taxonomía. */
  const [owner, setOwner] = useState<OwnerChoice | null>(null);
  const offered = (itemId ? item?.taxonomy : owner?.taxonomy) ?? taxonomy;
  const fileInput = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const footageInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const video = useVideoUpload();
  const videoLimit = useVideoLimit(item?.profile_id ?? profile);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  /** Cuenta las ediciones: lo que se edita mientras se guarda sigue sin guardar. */
  const edits = useRef(0);
  const touch = () => {
    edits.current++;
    setDirty(true);
  };

  const load = useCallback(async () => {
    if (!itemId) return;
    const loaded = await api<ItemView>(`/items/${itemId}`);
    setItem(loaded);
    if (!dirtyRef.current) {
      setFields(fieldsOf(loaded, null, timezone));
      setTexts(textsOf(loaded));
    }
  }, [itemId, timezone]);

  useEffect(() => {
    load().catch((failure) => setError((failure as Error).message));
    const timer = setInterval(() => load().catch(() => {}), 4000);
    return () => clearInterval(timer);
  }, [load]);

  function set<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields((current) => ({ ...current, [key]: value }));
    touch();
  }

  function setText(key: string, field: keyof Texts[string], value: string) {
    setTexts((current) => ({ ...current, [key]: { ...current[key], [field]: value } }));
    touch();
  }

  const publicationPath = (profile: string, network: string) => `/items/${itemId}/publications/${profile}/${network}`;

  /** Guarda el copy y el primer comentario de los canales que cambiaron. */
  async function saveTexts() {
    for (const publication of item?.publications ?? []) {
      const text = texts[channelId(publication)];
      if (!text || (text.copy === publication.copy && text.first_comment === publication.first_comment)) continue;
      await api(publicationPath(publication.profile_id, publication.network), 'PATCH', text);
    }
  }

  /** Guarda la pieza. Si no entra porque la fecha cambió por otro lado, muestra la que quedó. */
  async function patch(body: Record<string, unknown>) {
    try {
      await api(`/items/${itemId}`, 'PATCH', body);
      // Lo recién guardado es la fecha de la que parte el siguiente cambio, aunque falle lo que venga después.
      if ('scheduled_at' in body) setFields((shown) => ({ ...shown, scheduled_base: body.scheduled_at as string | null }));
    } catch (failure) {
      const current = failure instanceof ApiError && failure.status === 409 ? await api<ItemView>(`/items/${itemId}`).catch(() => null) : null;
      if (current && current.scheduled_at !== fields.scheduled_base) {
        setFields((shown) => ({ ...shown, ...scheduleFields(current.scheduled_at, timezone), scheduled_base: current.scheduled_at }));
      }
      throw failure;
    }
  }

  /** Guarda todo lo editado: primero los canales, después la pieza (y su cambio de estado, si lo hay). */
  async function persist(status?: Status) {
    await saveTexts();
    await patch(status ? { ...payload(), status } : payload());
  }

  async function run(action: () => Promise<unknown>, keepEdits = false) {
    setError('');
    const edited = edits.current;
    try {
      await action();
      if (!keepEdits && edits.current === edited) {
        setDirty(false);
        dirtyRef.current = false;
      }
      await load();
      onChanged();
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  const schedule = readSchedule(fields.scheduled_date, fields.scheduled_time, timezone, new Date(), itemId ? fields.scheduled_base : undefined);

  const scheduledAt = () => {
    if (schedule.error) throw new Error(schedule.error);
    return schedule.at;
  };

  /** Lo editado, tal como lo guarda la API. Publicar ahora pone su propio instante en `scheduled_at`. */
  const payload = (scheduled_at = scheduledAt()) => {
    const { notes, conversions, target_seconds, script, tomas, propuesta, slides, scheduled_date, scheduled_time, scheduled_base, ...rest } = fields;
    // La fecha viaja solo si se cambió, con la que se veía: si otro la movió entretanto, no se pisa.
    const moved = !itemId || scheduled_at !== scheduled_base;
    return {
      ...rest,
      annotations: annotationsOf(notes),
      ...(moved && { scheduled_at, ...(itemId && { expected_scheduled_at: scheduled_base }) }),
      ...(can?.conversions && { conversions: conversions.trim() === '' ? null : Number(conversions) }),
      ...(item?.duration_range && { target_seconds: target_seconds.trim() === '' ? null : Number(target_seconds.replace(',', '.')) }),
      ...(preproducing && { script, slides, ...(proposes && { tomas, propuesta }) }),
    };
  };

  /**
   * Aprueba la preproducción tal como quedó, guardando antes lo editado. Tal cual, la story de foto pasa a revisión
   * con la foto sola, sin producirla.
   */
  const approve = (asIs = false) =>
    run(async () => {
      if (dirty) await persist();
      await api(`/items/${itemId}/${asIs ? 'approve-as-is' : 'approve'}`, 'POST');
    });
  const note = (target: AnnotationTarget, text: string) => set('notes', { ...fields.notes, [String(target)]: text });

  async function create() {
    setError('');
    try {
      if (!owner) return;
      const created = await api<ItemView>('/items', 'POST', { ...payload(), profile_id: owner.profile_id, channels: owner.channels });
      onCreated(created.id);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  const save = (status?: Status) => run(() => persist(status));

  const produce = () =>
    run(async () => {
      if (dirty) await persist();
      await api(`/items/${itemId}/run`, 'POST', { action: 'produce' });
    });

  /** Regenera solo esa parte con el revisor, con la anotación que tenga escrita. */
  const regenerate = (target: AnnotationTarget) =>
    run(async () => {
      if (dirty) await persist();
      await api(`/items/${itemId}/regenerate`, 'POST', { target });
    });

  const publishNow = () => {
    if (!window.confirm('¿Publicar esta pieza ahora en sus canales?')) return;
    run(async () => {
      await saveTexts();
      await patch({
        ...payload(new Date().toISOString()),
        status: 'aprobada',
      });
    });
  };

  /** Activa o desactiva la pieza en el canal, guardando antes lo editado para no perderlo. */
  const toggleChannel = (option: ChannelOption, on: boolean) => {
    run(async () => {
      if (dirty) await persist();
      await api(publicationPath(option.profile_id, option.network), on ? 'PUT' : 'DELETE');
    });
    if (on) setTab(channelId(option));
  };

  const retryPublication = (publication: Publication) =>
    run(() => api(`${publicationPath(publication.profile_id, publication.network)}/retry`, 'POST'));

  async function nextSlot() {
    setError('');
    try {
      const query = itemId ? `?except=${itemId}` : '';
      const { at } = await api<{ at: string | null }>(`/slots/next${query}`);
      if (at) {
        setFields((current) => ({ ...current, ...scheduleFields(at, timezone) }));
        touch();
      } else setError('No hay horarios definidos. Agrégalos en Automatización.');
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  async function remove() {
    if (!window.confirm('¿Eliminar esta pieza?')) return;
    await api(`/items/${itemId}`, 'DELETE');
    onChanged();
    onClose();
  }

  /** El video va por partes, con su avance; al terminar se relee la pieza. */
  const sendVideo = (file: File, target: 'footage' | 'asset') =>
    video.send(item?.profile_id ?? profile, file, { target, item: itemId as string }, () => void run(async () => {}));

  const sendFootage = (file: File) => {
    if (item && !takesBackdrop(item) && !takesVoice(item)) return sendVideo(file, 'footage');
    setUploading(true);
    const kind = item && takesBackdrop(item) ? 'photo' : item && takesVoice(item) ? 'voice' : 'footage';
    run(() => uploadMaterial(itemId as string, file, kind)).finally(() => setUploading(false));
  };

  const status = item?.status;
  /** La preproducción está lista para corregirla: el productor ya la escribió y nadie la está cambiando. */
  const preproducing = status === 'preproduccion' && item?.spec != null && !!item?.allowed.content;
  /** Un video: su preproducción lleva la propuesta de composición, que se aprueba una sola vez con el guion. */
  const proposes = item !== null && durationKey(item) !== null;
  const figures = item?.events ? currentFigures(item.events) : null;
  const can = item?.allowed;
  const locked = can ? !can.content : false;
  const lastJob = item?.jobs?.at(-1) ?? null;
  const activeJob = lastJob && isBusy(lastJob.status) ? lastJob : null;
  const produced = item !== null && (item.iteration > 0);
  const guion = item?.spec ? guionText(item.spec) : '';
  const publications = item?.publications ?? [];
  const channelName = (profile: string, network: Publication['network']) => {
    const name = item?.channels?.find((option) => option.profile_id === profile)?.profile_name ?? profile;
    return `${name} · ${NETWORK_LABEL[network]}`;
  };
  const shown = publications.find((publication) => channelId(publication) === tab) ?? publications[0];
  const shownText = shown ? (texts[channelId(shown)] ?? { copy: shown.copy, first_comment: shown.first_comment }) : null;
  /** Las partes de la pieza que la persona puede anotar en la revisión. */
  const targets: [AnnotationTarget, string, string][] = [
    ['general', 'General', 'Qué debe cambiar en toda la pieza'],
    ['copy', 'Copy', 'Qué cambiar en el copy'],
    // El copy de un solo destino: los demás conservan el suyo.
    ...(item?.publications ?? []).map((publication): [AnnotationTarget, string, string] => [
      channelId(publication),
      `Copy · ${publication.profile_id} en ${NETWORK_LABEL[publication.network]}`,
      'Qué cambiar solo en este destino',
    ]),
    ...(item?.spec?.guion?.beats ?? []).map(
      (beat, index): [AnnotationTarget, string, string] => [index + 1, `Beat ${index + 1}`, beat.text],
    ),
    ...(item?.spec?.slides ?? []).map(
      (slide, index): [AnnotationTarget, string, string] => [index + 1, `Lámina ${index + 1}`, slide.title],
    ),
    ...(guion ? [['guion', 'Guion', 'Qué cambiar en el guion'] as [AnnotationTarget, string, string]] : []),
  ];
  const options = (id: string, values: string[]) => (
    <datalist id={id}>
      {values.map((value) => (
        <option key={value} value={value} />
      ))}
    </datalist>
  );

  return (
    <Modal onClose={onClose} wide={produced}>
      <header className="sheet-head">
        {status ? (
          <span className={`pill s-${status}`}>{STATUS_LABEL[status]}</span>
        ) : (
          <span className="pill">Nueva idea</span>
        )}
        {produced && <span className="muted">Versión {item.iteration}</span>}
        {item?.cost && item.cost.cost_usd > 0 && <span className="muted">Costo {usd(item.cost.cost_usd)}</span>}
        <div className="spacer" />
        {item?.conversation_id && (
          <button
            type="button"
            className="plain"
            onClick={() => onOpenThread(item.profile_id, item.conversation_id as string, item.message_id ?? undefined)}
          >
            Ver conversación
          </button>
        )}
        {item && (
          <button type="button" className="plain" onClick={() => onShowLogs({ item: item.id })}>
            <Icon name="doc" size={14} />
            Ver registros
          </button>
        )}
        <button type="button" className="round" onClick={onClose} aria-label="Cerrar">
          <Icon name="close" size={14} />
        </button>
      </header>

      <div className={`sheet-body${produced ? ' columns' : ''}`}>
        {produced && (
          <div className="sheet-media">
            {item.assets.length > 0 ? (
              <div className="assets">
                {item.assets.map((asset) =>
                  isVideo(asset) ? (
                    <video key={asset} ref={videoRef} src={`${appBase}media/${asset}`} controls playsInline />
                  ) : (
                    <a key={asset} href={`${appBase}media/${asset}`} target="_blank" rel="noreferrer">
                      <img src={`${appBase}media/${asset}`} alt="" />
                    </a>
                  ),
                )}
              </div>
            ) : (
              <p className="empty">Esta pieza aún no tiene archivo.</p>
            )}
            {item.assets.length > 1 && (
              <p className="muted note">{item.assets.length} láminas. Desliza para verlas.</p>
            )}
            {guion && (
              <div className="field">
                <span>Guion</span>
                <pre className="script">{guion}</pre>
              </div>
            )}
            {can?.content && (
              <div>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".jpg,.jpeg,.mp4,.mov"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file && isVideoFile(file.name)) sendVideo(file, 'asset');
                    else if (file) run(() => upload(item.id, file));
                    event.target.value = '';
                  }}
                />
                <button type="button" onClick={() => fileInput.current?.click()}>
                  <Icon name="upload" size={14} />
                  {isVideoFormat(item.format) ? 'Subir video propio' : 'Reemplazar con archivo propio'}
                </button>
              </div>
            )}
          </div>
        )}

        <div className="sheet-form">
          {item?.error && <p className="banner error">{item.error}</p>}
          {figures && (
            <p className="banner warning">
              Cifras sin respaldo en la ficha del servicio ni en las bases: {figures}. Verifícalas antes de aprobar.
            </p>
          )}
          {item?.cleaned_at && (
            <p className="banner working">
              Terminada: el {item.cleaned_at.slice(0, 10)} se borraron sus insumos y archivos intermedios. Queda el archivo publicado; sus versiones ya no se reproducen.
            </p>
          )}
          {item?.perfil_actual && (
            <p className="banner working">
              Aprobada antes de conservar sus insumos: se produce y se ajusta con el perfil actual, y sus versiones no se reproducen igual.
            </p>
          )}
          {item?.missing_template && (
            <p className="banner working">
              Formato sin plantilla: la pieza no se produce hasta que haya una plantilla para este formato.
            </p>
          )}
          {error && <p className="banner error">{error}</p>}
          {status && WORKING.includes(status) && (
            <p className="banner working">
              <span className="typing">
                <i />
                <i />
                <i />
              </span>
              El agente está trabajando en esta pieza.
              <span className="spacer" />
              {!activeJob && can?.runs.includes('revise') && status === 'ajustes' && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => run(() => api(`/items/${itemId}/run`, 'POST', { action: 'revise' }))}
                >
                  <Icon name="refresh" size={12} />
                  Aplicar ajustes
                </button>
              )}
              {activeJob && (
                <button
                  type="button"
                  className="destructive"
                  onClick={() => run(() => api(`/jobs/${activeJob.id}/cancel`, 'POST'))}
                >
                  <Icon name="stop" size={12} />
                  Cancelar
                </button>
              )}
            </p>
          )}

          {status === 'esperando-material' && (
            <div className="field">
              <span>Guion aprobado para grabar</span>
              <pre className="script">{guion}</pre>
            </div>
          )}

          {item?.spec?.propuesta && !preproducing && (
            <details className="field" open={status === 'esperando-material'}>
              <summary>Propuesta de composición aprobada</summary>
              {status !== 'esperando-material' && !produced && guion && (
                <div className="field">
                  <span>Guion</span>
                  <pre className="script">{guion}</pre>
                </div>
              )}
              {item.spec.tomas && (
                <div className="field">
                  <span>Tomas</span>
                  <pre className="script">{item.spec.tomas}</pre>
                </div>
              )}
              {PROPUESTA_PARTS.map((part) => (
                <div key={part} className="field">
                  <span>{PROPUESTA_LABEL[part]}</span>
                  <pre className="script">{item.spec?.propuesta?.[part]}</pre>
                </div>
              ))}
            </details>
          )}

          {status === 'preproduccion' && (
            <p className="banner working">
              {activeJob ? (
                <>
                  <span className="typing">
                    <i />
                    <i />
                    <i />
                  </span>
                  El productor está escribiendo la preproducción: guion, copy y campos.
                </>
              ) : item && missingMaterial(item) ? (
                takesBackdrop(item)
                  ? 'Revisa el texto, el mensaje, el copy y los campos. Al aprobar, la story quedará esperando tu foto.'
                  : takesVoice(item)
                    ? 'Revisa el guion, el mensaje, el copy y los campos. Al aprobar, el motion quedará esperando tu voz en off leyendo el guion.'
                    : `Revisa el guion, el mensaje, el copy y los campos. Al aprobar, ${item.format === 'story' ? 'la story' : 'el reel'} quedará esperando tu grabación.`
              ) : (
                `Preproducción: revisa y corrige guion, ${proposes ? 'propuesta de composición, ' : ''}mensaje, copy y campos. Al aprobar, la pieza se produce con lo que dejes aquí.`
              )}
            </p>
          )}

          {!itemId && <OwnerFields profile={profile} onChange={setOwner} />}

          {item?.duration_range && (
            <label className="field">
              <span>
                Duración objetivo (s), de {item.duration_range.min} a {item.duration_range.max}
              </span>
              <input
                type="number"
                min={item.duration_range.min}
                max={item.duration_range.max}
                step="0.5"
                value={fields.target_seconds}
                disabled={locked}
                placeholder="Sin proponer: manda el rango"
                onChange={(event) => set('target_seconds', event.target.value)}
              />
            </label>
          )}

          {preproducing && (
            <details className="field" open>
              <summary>Guion de la preproducción</summary>
              {fields.slides.map((slide, index) => (
                <fieldset key={`slide-${index}`} className="field">
                  <legend>Lámina {index + 1}</legend>
                  {(['kicker', 'title', 'body'] as const).map((key) => (
                    <textarea
                      key={key}
                      rows={key === 'body' ? 3 : 1}
                      value={slide[key]}
                      aria-label={`${key} de la lámina ${index + 1}`}
                      onChange={(event) =>
                        set('slides', fields.slides.map((current, at) => (at === index ? { ...current, [key]: event.target.value } : current)))
                      }
                    />
                  ))}
                </fieldset>
              ))}
              <label className="field">
                <span>Guion</span>
                <textarea rows={4} value={fields.script} onChange={(event) => set('script', event.target.value)} />
              </label>
              {proposes && item && (recordsVideo(item) || fields.tomas) && (
                <label className="field">
                  <span>Tomas</span>
                  <textarea rows={3} value={fields.tomas} onChange={(event) => set('tomas', event.target.value)} />
                </label>
              )}
            </details>
          )}

          {preproducing && proposes && (
            <details className="field" open>
              <summary>Propuesta de composición</summary>
              {PROPUESTA_PARTS.map((part) => (
                <label key={part} className="field">
                  <span>{PROPUESTA_LABEL[part]}</span>
                  <textarea
                    rows={3}
                    value={fields.propuesta[part]}
                    onChange={(event) => set('propuesta', { ...fields.propuesta, [part]: event.target.value })}
                  />
                </label>
              ))}
            </details>
          )}

          <label className="field">
            <span>Idea</span>
            <input
              className="big"
              value={fields.title}
              disabled={locked}
              placeholder="De qué trata la pieza"
              onChange={(event) => set('title', event.target.value)}
            />
          </label>
          <label className="field">
            <span>Mensaje a transmitir</span>
            <textarea
              rows={2}
              value={fields.message}
              disabled={locked}
              onChange={(event) => set('message', event.target.value)}
            />
          </label>

          <div className="group">
            <label className="row">
              <span>Formato</span>
              <select
                value={fields.format}
                disabled={can ? !can.format : false}
                onChange={(event) => set('format', event.target.value as Format)}
              >
                {FORMATS.map((format) => (
                  <option key={format} value={format}>
                    {FORMAT_LABEL[format]}
                  </option>
                ))}
              </select>
            </label>
            {fields.format === 'story' && (
              <label className="row">
                <span>Story de</span>
                <select
                  value={fields.story_material}
                  disabled={can ? !can.format : false}
                  onChange={(event) => set('story_material', event.target.value as Fields['story_material'])}
                >
                  {STORY_MATERIALS.map((material) => (
                    <option key={material} value={material}>
                      {material === 'foto' ? 'Foto' : 'Video'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {fields.format === 'motion' && (
              <label className="row">
                <span>Voz en off</span>
                <select
                  value={fields.voiceover ? 'si' : 'no'}
                  disabled={can ? !can.format : false}
                  onChange={(event) => set('voiceover', event.target.value === 'si')}
                >
                  <option value="no">Sin voz: texto en pantalla, música y efectos</option>
                  <option value="si">Con voz: grabas tu voz leyendo el guion</option>
                </select>
              </label>
            )}
            <CampoFecha
              label="Fecha"
              value={fields.scheduled_date || null}
              today={localClock(new Date(), timezone).date}
              disabled={locked}
              onChange={(day) => {
                set('scheduled_date', day ?? '');
                set('scheduled_time', day ? fields.scheduled_time || DEFAULT_TIME : '');
              }}
            />
            <div className="row" style={{ paddingBlock: 8 }}>
              <SelectorHora
                label="Hora"
                zone={timezone}
                value={fields.scheduled_time || null}
                disabled={locked}
                onChange={(time) => set('scheduled_time', time ?? '')}
                warning={locked ? undefined : schedule.warning}
                error={locked ? undefined : schedule.error}
              />
              {!locked && (
                <button type="button" className="plain" onClick={nextSlot} title="Usar el siguiente horario libre">
                  <Icon name="clock" size={14} />
                  Siguiente libre
                </button>
              )}
            </div>
            {(
              [
                ['pillar', 'Pilar', 'pillars'],
                ['service', 'Servicio', 'services'],
                ['funnel', 'Etapa', 'funnel'],
                ['cta', 'CTA', 'ctas'],
                ['hook', 'Gancho', 'hooks'],
                ['situation', 'Situación', 'situations'],
              ] as const
            ).map(([key, label, list]) => (
              <label key={key} className="row">
                <span>{label}</span>
                <input
                  list={list}
                  value={fields[key]}
                  disabled={locked}
                  placeholder="Elegir"
                  onChange={(event) => set(key, event.target.value)}
                />
              </label>
            ))}
          </div>
          {options('pillars', offered.pillars)}
          {options('services', offered.services)}
          {options('funnel', offered.funnel)}
          {options('ctas', offered.ctas)}
          {options('hooks', offered.hooks)}
          {options('situations', offered.situations)}

          {item && can?.footage && (
            <div className="footage">
              <input
                ref={footageInput}
                type="file"
                accept={
                  takesBackdrop(item)
                    ? '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'
                    : takesVoice(item)
                      ? '.mp3,.wav,.m4a,.ogg,.aac,.flac,audio/*'
                      : '.mp4,.mov,.m4v,.webm,video/*'
                }
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) sendFootage(file);
                  event.target.value = '';
                }}
              />
              {hasBackdrop(item) ? (
                <img
                  className="footage-thumb"
                  src={`${appBase}media/${item.footage}?v=${encodeURIComponent(item.updated_at)}`}
                  alt="Foto de fondo"
                />
              ) : (
                <span className="nav-icon big" style={{ '--tone': 'var(--purple)' } as React.CSSProperties}>
                  <Icon name={takesBackdrop(item) ? 'image' : takesVoice(item) ? 'play' : 'video'} size={18} />
                </span>
              )}
              <span className="list-main">
                <b>
                  {takesBackdrop(item)
                    ? item.format === 'story' ? 'Foto de la story' : 'Foto de fondo'
                    : takesVoice(item)
                      ? hasVoice(item) ? 'Voz en off cargada' : 'Voz en off'
                      : hasRecordedVideo(item)
                        ? 'Video grabado cargado'
                        : 'Video grabado'}
                </b>
                <span className="muted">
                  {uploading
                    ? 'Subiendo. No cierres esta ventana.'
                    : takesVoice(item)
                      ? hasVoice(item)
                        ? 'Se nivela el volumen, se limpia el ruido y se transcribe: el motion sigue los tiempos de tu voz.'
                        : status === 'esperando-material'
                          ? 'Sube tu voz leyendo el guion (mp3, wav, m4a, ogg, aac o flac, hasta 50 MB). La producción empezará automáticamente.'
                          : 'El motion con voz requiere tu voz en off leyendo el guion. Puedes aprobar el guion antes de subirla.'
                    : item.format === 'story' && takesBackdrop(item)
                      ? hasBackdrop(item)
                        ? 'El productor pone el texto encima cuidando el contraste, las zonas seguras de la story y los rostros. Si la cambias en una pieza ya producida, vuelve a ajustes para recomponerla.'
                        : status === 'esperando-material'
                          ? 'Sube tu foto (jpg, png o webp, hasta 15 MB). La producción empezará automáticamente.'
                          : 'La story requiere tu foto. Puedes aprobar el texto antes de subirla.'
                    : item.format === 'post'
                      ? hasBackdrop(item)
                        ? 'El agente no busca otra: solo decide de qué lado va el texto y qué parte de la foto se ve. Si la cambias en una pieza ya producida, vuelve a ajustes para recomponerla sin tocar el copy.'
                        : 'Sube tu foto (jpg, png o webp, hasta 15 MB). Sin foto, el agente busca una en Pexels.'
                      : hasRecordedVideo(item)
                        ? 'El agente lo transcribe, le pone subtítulos y animaciones.'
                        : status === 'esperando-material'
                          ? 'Sube el video completo. La producción empezará automáticamente.'
                          : `${item.format === 'story' ? 'La story de video' : 'El reel'} requiere una grabación. Puedes aprobar el guion antes de subir el video.`}
                  {recordsVideo(item) && videoLimit ? ` Video ${limitText(videoLimit)}.` : ''}
                </span>
              </span>
              <button
                type="button"
                disabled={uploading || video.busy || (takesBackdrop(item) && activeJob !== null)}
                onClick={() => footageInput.current?.click()}
              >
                <Icon name="upload" size={14} />
                {hasBackdrop(item) || hasRecordedVideo(item) || hasVoice(item)
                  ? 'Cambiar'
                  : takesBackdrop(item) ? 'Subir foto' : takesVoice(item) ? 'Subir voz' : 'Subir video'}
              </button>
            </div>
          )}

          <VideoProgress upload={video} limit={videoLimit} />

          {item && can?.footage && recordsVideo(item) && (
            <label className="field">
              <span>Qué no tapar</span>
              <input
                placeholder="Opcional. Objetos del video que los textos no deben tapar, por ejemplo: la taza, la pantalla del laptop."
                value={fields.keep_visible}
                disabled={locked}
                onChange={(event) => set('keep_visible', event.target.value)}
              />
              <small className="muted">Los rostros se protegen siempre.</small>
            </label>
          )}

          {item && (
            <section className="field" aria-label="Canales">
              <span>Canales</span>
              <div className="group">
                {(item.channels ?? []).map((option) => {
                  const publication = publications.find(
                    (entry) => entry.profile_id === option.profile_id && entry.network === option.network,
                  );
                  const out = publication?.status === 'publicada' || publication?.status === 'publicando';
                  const fixed = publication ? out || publications.length === 1 : !option.connected;
                  return (
                    <div key={channelId(option)} className="row">
                      <b>{channelName(option.profile_id, option.network)}</b>
                      {option.username && <small className="muted">@{option.username}</small>}
                      {!option.connected && <small className="muted">Desconectado</small>}
                      <div className="spacer" />
                      <label className="switch" title={publication && publications.length === 1 ? 'La pieza necesita al menos un canal.' : undefined}>
                        <input
                          type="checkbox"
                          checked={Boolean(publication)}
                          disabled={locked || fixed}
                          onChange={(event) => toggleChannel(option, event.target.checked)}
                        />
                        <span />
                      </label>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {shown && shownText && (
            <section className="field" aria-label="Publicación por canal">
              {publications.length > 1 && (
                <Segmented
                  value={channelId(shown)}
                  options={publications.map((publication) => ({
                    value: channelId(publication),
                    label: channelName(publication.profile_id, publication.network),
                  }))}
                  onChange={setTab}
                />
              )}
              <p className="muted">
                {PUBLICATION_LABEL[shown.status]}
                {shown.error && `: ${shown.error}`}
              </p>
              <label className="field">
                <span>Copy</span>
                <textarea
                  rows={8}
                  value={shownText.copy}
                  disabled={locked}
                  onChange={(event) => setText(channelId(shown), 'copy', event.target.value)}
                />
                <small className="muted">
                  {shownText.copy.length} / {MAX_CAPTION}
                </small>
              </label>
              {item?.format !== 'story' && (
                <label className="field">
                  <span>Primer comentario</span>
                  <textarea
                    rows={2}
                    placeholder="Opcional. Se publica como comentario al salir la pieza, por ejemplo los hashtags."
                    value={shownText.first_comment}
                    disabled={locked}
                    onChange={(event) => setText(channelId(shown), 'first_comment', event.target.value)}
                  />
                </label>
              )}
              {shown.permalink && (
                <a className="link" href={shown.permalink} target="_blank" rel="noreferrer">
                  Ver en {NETWORK_LABEL[shown.network]}
                </a>
              )}
              {/* Este canal salió con una versión anterior: su video no es el que muestra la pieza. */}
              {shown.status === 'publicada' && shown.assets?.filter((asset) => isVideo(asset) && !item?.assets.includes(asset)).map((asset) => (
                <a key={asset} className="link" href={`${appBase}media/${asset}`} target="_blank" rel="noreferrer">
                  Ver el video que recibió este canal
                </a>
              ))}
              {shown.status === 'error' && (
                <button type="button" onClick={() => retryPublication(shown)}>
                  <Icon name="refresh" size={12} />
                  Reintentar
                </button>
              )}
            </section>
          )}

          {item && requiresCtaWord(offered, fields.cta) && (
            <label className="field">
              <span>Palabra de CTA</span>
              <input
                placeholder="Una palabra por mensaje directo"
                value={fields.cta_word}
                disabled={locked}
                onChange={(event) => set('cta_word', event.target.value)}
              />
            </label>
          )}

          {!!item?.spec?.rules?.length && (
            <section className="field rules" aria-label="Reglas aplicadas">
              <span>Reglas aplicadas</span>
              <ul>
                {item.spec.rules.map(({ base, rule }) => {
                  const link = ruleFile(base);
                  return (
                    <li key={`${base}:${rule}`}>
                      {link ? (
                        <button type="button" className="plain" onClick={() => onShowFile(link)}>
                          {base}
                        </button>
                      ) : (
                        <b>{base}</b>
                      )}{' '}
                      <span className="muted">{rule}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {can?.conversions && (
            <label className="field">
              <span>Conversaciones / inscripciones</span>
              <input
                type="number"
                min={0}
                step={1}
                placeholder="Se carga a mano"
                value={fields.conversions}
                onChange={(event) => set('conversions', event.target.value)}
              />
            </label>
          )}


          {!!item?.spec?.credits?.length && (
            <section className="field rules" aria-label="Sonidos del video">
              <span>Sonidos del video</span>
              <ul>
                {item.spec.credits.map(({ id, title, author, license, attribution, source }) => (
                  <li key={id}>
                    {source ? <a className="link" href={source} target="_blank" rel="noreferrer">{title}</a> : <b>{title}</b>}{' '}
                    <span className="muted">{[author, license || 'Licencia sin registrar', attribution].filter(Boolean).join(' · ')}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {can?.moves.includes('ajustes') && (
            <div className="field">
              <span>Anotaciones para el agente</span>
              <div className="group annotations">
                {item?.assets.some(isVideo) && (
                  <button
                    type="button"
                    title="Anotar el instante en que está detenido el video"
                    onClick={() => {
                      const at = Math.round((videoRef.current?.currentTime ?? 0) * 10) / 10;
                      if (!(`@${at}` in fields.notes)) set('notes', { ...fields.notes, [`@${at}`]: '' });
                    }}
                  >
                    Anotar este instante del video
                  </button>
                )}
                {Object.keys(fields.notes).filter((key) => AT.test(key)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).map((key) => (
                  <label key={key} className="row">
                    <span>En {instant(Number(key.slice(1)))}</span>
                    <textarea
                      rows={1}
                      placeholder="Qué cambiar en este momento del video"
                      value={fields.notes[key]}
                      onChange={(event) => set('notes', { ...fields.notes, [key]: event.target.value })}
                    />
                  </label>
                ))}
                {targets.map(([target, label, placeholder]) => (
                  <label key={target} className="row">
                    <span>{label}</span>
                    <textarea
                      rows={target === 'general' ? 2 : 1}
                      placeholder={placeholder}
                      value={fields.notes[String(target)] ?? ''}
                      onChange={(event) => note(target, event.target.value)}
                    />
                    {can.regenerate && (target === 'copy' || typeof target === 'number') && (
                      <button
                        type="button"
                        title={`Regenerar solo ${typeof target === 'number' ? `la lámina ${target}` : 'el copy'}`}
                        onClick={() => regenerate(target)}
                      >
                        <Icon name="refresh" size={12} />
                        Regenerar
                      </button>
                    )}
                  </label>
                ))}
              </div>
              <small className="muted">
                El agente cambia solo lo que anotes. La general vale para toda la pieza. Regenerar escribe de nuevo solo esa
                lámina o el copy, con su anotación si la escribiste.
              </small>
            </div>
          )}


          {item?.message_id && <Origen item={item.id} profile={item.profile_id} />}
          {item?.jobs && item.jobs.length > 0 && <ItemRuns jobs={item.jobs} initial={runId} onAct={run} onShowLogs={onShowLogs} />}

          {item?.events && item.events.length > 0 && (
            <details className="field">
              <summary>Historial</summary>
              <ul className="history">
                {item.events.map((event) => (
                  <li key={event.id}>
                    <time>
                      {new Date(event.at).toLocaleString('es', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                    <b>{event.kind}</b>
                    <span>{event.detail}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>

      <footer className="sheet-foot">
        {!item && !itemId && (
          <>
            <div className="spacer" />
            <button type="button" onClick={onClose}>
              Cancelar
            </button>
            <button type="button" className="primary" disabled={!owner} onClick={create}>
              Crear idea
            </button>
          </>
        )}
        {item && (
          <>
            <button type="button" className="destructive" onClick={remove}>
              <Icon name="trash" size={14} />
              Eliminar
            </button>
            <div className="spacer" />
            {!locked && dirty && (
              <button type="button" onClick={() => save()}>
                Guardar
              </button>
            )}
            {can?.runs.includes('produce') && !activeJob && (
              <button
                type="button"
                className={status === 'idea' ? 'primary' : undefined}
                onClick={produce}
                title={
                  status === 'revision'
                    ? 'El agente crea la propuesta otra vez desde cero'
                    : status === 'preproduccion'
                      ? 'El productor escribe la preproducción otra vez desde cero'
                      : undefined
                }
              >
                <Icon name={status === 'idea' ? 'sparkle' : 'refresh'} size={14} />
                {status === 'idea'
                  ? 'Preproducir'
                  : status === 'revision'
                    ? 'Regenerar'
                    : status === 'preproduccion'
                      ? 'Rehacer preproducción'
                      : 'Producir de nuevo'}
              </button>
            )}
            {can?.moves.includes('preproduccion') && (
              <button type="button" onClick={() => save('preproduccion')}>
                Volver a preproducción
              </button>
            )}
            {can?.approve && (
              <button type="button" className="primary" onClick={() => approve()}>
                <Icon name="check" size={14} />
                {can.as_is ? 'Producir la imagen' : 'Aprobar preproducción'}
              </button>
            )}
            {can?.as_is && (
              <button type="button" title="Se publica la foto tal cual, sin texto encima" onClick={() => approve(true)}>
                Solo refinar y aprobar
              </button>
            )}
            {can?.moves.includes('ajustes') && (
              <button type="button" onClick={() => save('ajustes')}>
                Pedir ajustes
              </button>
            )}
            {can?.moves.includes('revision') && (
              <button type="button" className={status === 'error' ? 'primary' : undefined} onClick={() => save('revision')}>
                Volver a revisión
              </button>
            )}
            {can?.moves.includes('aprobada') && (
              <>
                <button type="button" onClick={publishNow}>
                  <Icon name="send" size={14} />
                  Publicar ahora
                </button>
                <button type="button" className="primary" onClick={() => save('aprobada')}>
                  Aprobar
                </button>
              </>
            )}
          </>
        )}
      </footer>
    </Modal>
  );
}

