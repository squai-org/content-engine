import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type Annotation,
  type AnnotationTarget,
  api,
  type FileLink,
  channelId,
  type ChannelOption,
  currentFigures,
  FORMAT_LABEL,
  FORMATS,
  type Format,
  type Propuesta,
  PROPUESTA_LABEL,
  fromZonedInput,
  graphicTexts,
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
  type SkillFormat,
  type Slide,
  STATUS_LABEL,
  type Status,
  type Taxonomy,
  toZonedInput,
  upload,
  uploadMaterial,
  uploadMusic,
  usd,
} from '../api.ts';
import type { Draft } from '../App.tsx';
import { Icon, Modal, Player, Segmented } from '../ui.tsx';
import { ItemRuns } from './ItemRuns.tsx';
import type { LogsScope } from './Logs.tsx';
import { type OwnerChoice, OwnerFields } from './OwnerFields.tsx';
import { SkillModes } from './SkillModes.tsx';

type Props = {
  itemId: string | null;
  /** La ejecución que se abre al entrar, si viene de la Cola. */
  runId: string | null;
  draft: Draft | null;
  taxonomy: Taxonomy;
  /** La zona horaria del servidor: la fecha se muestra y se edita en ella, no en la del navegador. */
  timezone: string;
  onClose: () => void;
  onChanged: () => void;
  onCreated: (id: string) => void;
  onShowLogs: (scope: LogsScope) => void;
  /** Abre una base o ficha de servicio en Archivos. */
  onShowFile: (file: FileLink) => void;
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
  scheduled_at: string;
  notes: Notes;
  keep_visible: string;
  conversions: string;
  /** La duración objetivo de una pieza de video, en segundos; vacía sin proponer. */
  target_seconds: string;
  /** La preproducción que la persona corrige antes de aprobar: guion, láminas y texto de cada beat. */
  script: string;
  tomas: string;
  propuesta: Propuesta;
  slides: Pick<Slide, 'kicker' | 'title' | 'body'>[];
  beats: string[];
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
    scheduled_at: toZonedInput(item?.scheduled_at ?? draft?.scheduled_at ?? null, timezone),
    notes: notesOf(item?.annotations ?? []),
    keep_visible: item?.keep_visible ?? '',
    conversions: item?.conversions == null ? '' : String(item.conversions),
    target_seconds: item?.target_seconds == null ? '' : String(item.target_seconds),
    script: item?.spec?.script ?? '',
    tomas: item?.spec?.tomas ?? '',
    propuesta: item?.spec?.propuesta ?? { visual: '', animaciones: '', recursos: '', sonido: '' },
    slides: (item?.spec?.slides ?? []).map(({ kicker, title, body }) => ({ kicker, title, body })),
    beats: (item?.spec?.guion?.beats ?? []).map((beat) => beat.text),
  };
}

export function ItemModal({
  itemId,
  runId,
  draft,
  taxonomy,
  timezone,
  onClose,
  onChanged,
  onCreated,
  onShowLogs,
  onShowFile,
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
  const musicInput = useRef<HTMLInputElement>(null);
  const [savingMusic, setSavingMusic] = useState(false);
  const [preview, setPreview] = useState<{ hash: string; html: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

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
    setDirty(true);
  }

  function setText(key: string, field: keyof Texts[string], value: string) {
    setTexts((current) => ({ ...current, [key]: { ...current[key], [field]: value } }));
    setDirty(true);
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

  /** Guarda todo lo editado: primero los canales, después la pieza (y su cambio de estado, si lo hay). */
  async function persist(status?: Status) {
    await saveTexts();
    await api(`/items/${itemId}`, 'PATCH', status ? { ...payload(), status } : payload());
  }

  async function run(action: () => Promise<unknown>, keepEdits = false) {
    setError('');
    try {
      await action();
      if (!keepEdits) {
        setDirty(false);
        dirtyRef.current = false;
      }
      await load();
      onChanged();
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  /** Cambiar música no descarta las correcciones pendientes del guion y del copy. */
  async function changeMusic(action: () => Promise<unknown>) {
    setSavingMusic(true);
    setError('');
    await run(action, true);
    setSavingMusic(false);
  }

  const payload = () => {
    const { notes, conversions, target_seconds, script, tomas, propuesta, slides, beats, ...rest } = fields;
    return {
      ...rest,
      annotations: annotationsOf(notes),
      scheduled_at: fromZonedInput(fields.scheduled_at, timezone),
      ...(can?.conversions && { conversions: conversions.trim() === '' ? null : Number(conversions) }),
      ...(item?.duration_range && { target_seconds: target_seconds.trim() === '' ? null : Number(target_seconds.replace(',', '.')) }),
      ...(preproducing && { script, slides, ...(item?.spec?.guion && { beats }), ...(proposes && { tomas, propuesta }) }),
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
      await api(`/items/${itemId}`, 'PATCH', {
        ...payload(),
        scheduled_at: new Date().toISOString(),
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
      if (at) set('scheduled_at', toZonedInput(at, timezone));
      else setError('No hay horarios definidos. Agrégalos en Automatización.');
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

  const sendFootage = (file: File) => {
    setUploading(true);
    const kind = item && takesBackdrop(item) ? 'photo' : item && takesVoice(item) ? 'voice' : 'footage';
    run(() => uploadMaterial(itemId as string, file, kind)).finally(() => setUploading(false));
  };

  const status = item?.status;
  /** La preproducción está lista para corregirla: el productor ya la escribió y nadie la está cambiando. */
  const preproducing = status === 'preproduccion' && item?.spec != null && !!item?.allowed.content;
  /** Su preproducción lleva propuesta de composición: se aprueba una sola vez, sin elegir nada más. */
  const proposes = !!item?.composition_proposal;
  const figures = item?.events ? currentFigures(item.events) : null;
  const can = item?.allowed;
  const locked = can ? !can.content : false;
  const lastJob = item?.jobs?.at(-1) ?? null;
  const activeJob = lastJob && isBusy(lastJob.status) ? lastJob : null;
  const sketch = item?.status === 'produciendo' && !proposes ? item.spec?.sketch : undefined;
  const animation = item?.spec?.animation;
  const decideAnimation = (accept: boolean) => run(() => api(`/items/${itemId}/animation`, 'PUT', {
    accept, hash: animation && 'hash' in animation ? animation.hash : null,
  }), true);
  const produced = item !== null && (item.iteration > 0 || !!sketch);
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
    // En un reel grabado se anota cada gráfico del plan: rehacerlo no toca los demás.
    ...(item?.spec?.edit?.graphics ?? []).map(
      (graphic, index): [AnnotationTarget, string, string] => [
        index + 1,
        `Gráfico ${index + 1}`,
        [graphic.kind, ...graphicTexts(graphic)].join(': ') || graphic.kind,
      ],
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
        {produced && !sketch && <span className="muted">Versión {item.iteration}</span>}
        {item?.cost && item.cost.cost_usd > 0 && <span className="muted">Costo {usd(item.cost.cost_usd)}</span>}
        <div className="spacer" />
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
            {sketch ? (
              <SceneSheet
                key={sketch.id}
                scenes={sketch.scenes}
                busy={!!activeJob || sketch.approved}
                review={annotations => run(() => api(`/items/${item.id}/sketch`, 'POST', {
                  id: sketch.id, approve: !annotations.length, annotations,
                }), true)}
              />
            ) : item.assets.length > 0 ? (
              <div className="assets">
                {item.assets.map((asset) =>
                  isVideo(asset) ? (
                    <video key={asset} ref={videoRef} src={`/media/${asset}`} controls playsInline />
                  ) : (
                    <a key={asset} href={`/media/${asset}`} target="_blank" rel="noreferrer">
                      <img src={`/media/${asset}`} alt="" />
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
                    if (file) run(() => upload(item.id, file));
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

          {!itemId && <OwnerFields onChange={setOwner} />}

          {item?.allowed.music && (
            <section className="sound-track glass" aria-label="Música de la pieza">
              <strong>Música de la pieza</strong>
              {!item.music_id && (
                <span>{item.iteration ? 'Elige un tema antes de volver a producir.' : item.music_choices.length ? 'Elige un tema antes de aprobar.' : 'Sube un tema y elígelo antes de aprobar.'}</span>
              )}
              {item.music_choices.map((track) => {
                const chosen = item.music_id === track.id;
                return (
                  <div className="field" key={track.id}>
                    <button
                      type="button"
                      className={chosen ? 'primary' : undefined}
                      aria-pressed={chosen}
                      disabled={savingMusic}
                      onClick={() => !chosen && changeMusic(() => api(`/items/${item.id}/music`, 'PUT', { music_id: track.id }))}
                    >
                      {chosen && <Icon name="check" size={14} />}
                      {track.title}{track.mood && ` · ${track.mood}`}{track.duration && ` · ${track.duration} s`}
                    </button>
                    <audio controls preload="none" aria-label={track.title} src={track.url} />
                  </div>
                );
              })}
              <input
                hidden
                type="file"
                ref={musicInput}
                accept=".mp3,.wav,.m4a,.ogg"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) changeMusic(() => uploadMusic(file, item.id));
                }}
              />
              <button type="button" disabled={savingMusic} onClick={() => musicInput.current?.click()}>
                <Icon name="upload" size={14} />
                Subir otro tema
              </button>
            </section>
          )}

          {item?.skills && (status === 'preproduccion' || item.approved_at) && (
            <section className="sound-track glass" aria-label="Skills de video de la pieza">
              <strong>Skills de video</strong>
              <span className="muted">
                {item.approved_at
                  ? 'Aprobadas en la preproducción: producir, bocetar y revisar parten de esta selección.'
                  : 'Lo que Claude eligió y por qué. Una excepción aquí vale solo para esta pieza.'}
              </span>
              <SkillModes
                format={item.format as SkillFormat}
                values={item.skill_overrides}
                inherit="Hereda (perfil y red)"
                choices={item.skills}
                customAnimation={!!animation && 'artifact' in animation && (animation.accepted || preproducing)}
                disabled={!item.allowed.skills}
                onChange={(category, mode) => run(() => api(`/items/${item.id}/skills`, 'PUT', { category, mode }), true)}
              />
            </section>
          )}

          {item && animation && !proposes && (
            <section className="sound-track glass" aria-label="Animación personalizada">
              <strong>Animación personalizada</strong>
              {'problem' in animation ? (
                <span role="alert">No se pudo validar la animación. {animation.problem}</span>
              ) : (
                <>
                  <span>{animation.reason}</span>
                  <span>Beat {animation.artifact.beat} · {animation.artifact.duration} s · Recursos del perfil · {animation.artifact.resources.join(', ') || 'ninguno'}</span>
                  <small className="muted" title={animation.hash}>
                    SHA-256 {animation.hash.slice(0, 12)}… · Máximo {animation.artifact.limits.layers} capas, {animation.artifact.limits.bytes / 1024} KiB y {animation.artifact.limits.seconds} s.
                    {' '}Validación de hasta {animation.artifact.limits.validationMs / 1000} s y render de hasta {animation.artifact.limits.renderMs / 60000} min.
                  </small>
                  {preview?.hash === animation.hash ? (
                    <Player html={preview.html} width={1080} height={1920} duration={animation.artifact.duration} fit={400} />
                  ) : (
                    <button type="button" onClick={() => run(async () => {
                      setPreview(await api(`/items/${item.id}/animation`));
                    }, true)}>Ver animación</button>
                  )}
                  {animation.accepted ? <strong>Animación aceptada</strong> : preproducing && (
                    <button type="button" onClick={() => decideAnimation(true)}>Aceptar animación</button>
                  )}
                  {item.iteration > 0 && !animation.accepted && <span>La próxima producción usará solo componentes.</span>}
                </>
              )}
              {(preproducing || (status === 'error' && lastJob?.status === 'failed' && 'accepted' in animation && animation.accepted)) && (
                <button type="button" onClick={() => decideAnimation(false)}>Usar solo componentes</button>
              )}
            </section>
          )}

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
              {fields.beats.map((text, index) => (
                <label key={`beat-${index}`} className="field">
                  <span>
                    Beat {index + 1} · {item?.spec?.guion?.beats[index]?.role}
                  </span>
                  <textarea
                    rows={2}
                    value={text}
                    onChange={(event) => set('beats', fields.beats.map((beat, at) => (at === index ? event.target.value : beat)))}
                  />
                </label>
              ))}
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
              {!item?.spec?.guion && (
                <label className="field">
                  <span>Guion</span>
                  <textarea rows={4} value={fields.script} onChange={(event) => set('script', event.target.value)} />
                </label>
              )}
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
            <div className="row">
              <span title={`Hora de ${timezone}`}>Fecha</span>
              <input
                type="datetime-local"
                value={fields.scheduled_at}
                disabled={locked}
                onChange={(event) => set('scheduled_at', event.target.value)}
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
                  src={`/media/${item.footage}?v=${encodeURIComponent(item.updated_at)}`}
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
                </span>
              </span>
              <button
                type="button"
                disabled={uploading || (takesBackdrop(item) && activeJob !== null)}
                onClick={() => footageInput.current?.click()}
              >
                <Icon name="upload" size={14} />
                {hasBackdrop(item) || hasRecordedVideo(item) || hasVoice(item)
                  ? 'Cambiar'
                  : takesBackdrop(item) ? 'Subir foto' : takesVoice(item) ? 'Subir voz' : 'Subir video'}
              </button>
            </div>
          )}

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
                <a key={asset} className="link" href={`/media/${asset}`} target="_blank" rel="noreferrer">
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
                {item?.spec?.edit && item.music_id && item.assets.length > 0 && (
                  <label className="row">
                    <span>Música</span>
                    <select value={fields.notes.musica ?? ''} onChange={event => note('musica', event.target.value)}>
                      <option value="">Conservar música</option>
                      {item.music_choices.filter(track => track.id !== item.music_id).map(track =>
                        <option key={track.id} value={track.id}>{track.title}</option>)}
                    </select>
                    {fields.notes.musica && <audio controls preload="none" src={item.music_choices.find(track => track.id === fields.notes.musica)?.url} />}
                  </label>
                )}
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
              <button type="button" className="primary" disabled={savingMusic || (can.music && !item?.music_id) ||
                !!item?.skills?.some((choice) => choice.problem) || (!proposes && !!animation && ('problem' in animation || !animation.accepted))} onClick={() => approve()}>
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

function SceneSheet({ scenes, busy, review }: {
  scenes: { number: number; asset: string; at: number }[];
  busy: boolean;
  review: (notes: Annotation[]) => Promise<void>;
}) {
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [sending, setSending] = useState(false);
  const annotations = scenes.flatMap(({ number }) => {
    const text = notes[number]?.trim();
    return text ? [{ target: number, text }] : [];
  });
  return (
    <>
      <strong>Boceto</strong>
      <p className="muted note">El borde marca la zona segura. Revisa la música y los efectos en el video final.</p>
      <div className="scene-sheet">
        {scenes.map(({ number, asset, at }) => (
          <div key={number} className="field">
            <a href={`/media/${asset}`} target="_blank" rel="noreferrer">
              <img src={`/media/${asset}`} alt={`Ampliar escena ${number}`} />
            </a>
            <label>
              Escena {number} · {at.toFixed(1)} s
              <textarea disabled={busy || sending} rows={2} placeholder="Pedir un cambio"
                value={notes[number] ?? ''} onChange={e => setNotes({ ...notes, [number]: e.target.value })} />
            </label>
          </div>
        ))}
      </div>
      <button type="button" className="primary" disabled={busy || sending} onClick={() => {
        setSending(true);
        void review(annotations).finally(() => setSending(false));
      }}>
        {annotations.length ? 'Enviar anotaciones' : 'Aprobar boceto y renderizar'}
      </button>
    </>
  );
}
