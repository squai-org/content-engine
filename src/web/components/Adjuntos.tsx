import { type ClipboardEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { api, ApiError, ATTACHMENT_MAX_MB, attachmentPath, type AttachmentUse, type AttachmentView, LINK_NOTICE, MAX_ATTACHMENTS, uploadAttachment } from '../api.ts';
import type { Draft, DraftAttachment, useDraft } from '../drafts.ts';
import { isVideoFile } from '../../shared/video-upload.ts';
import { cancelUpload, forgetUpload, newId, uploadId, uploadVideo, useVideoLimit } from '../video-upload.ts';
import { limitText } from './CargaVideo.tsx';
import { Icono } from './Icono.tsx';
import { Selector } from './Selector.tsx';
import './Adjuntos.css';

const USE_LABEL: Record<AttachmentUse, string> = {
  referencia: 'Referencia',
  publicar: 'Para publicar',
  recurso: 'Para la Biblioteca',
};

/** Los archivos elegidos, por id: el borrador se guarda en la pestaña, pero un archivo no sobrevive a recargarla. */
const chosen = new Map<string, File>();

const sizeText = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toLocaleString('es', { maximumFractionDigits: 1 })} MB`;

/** Las direcciones de un texto que solo tiene direcciones; en cualquier otro caso, ninguna. */
function linksIn(text: string): string[] {
  const words = text.trim().split(/\s+/);
  return words.every((word) => /^https?:\/\//i.test(word) && URL.canParse(word)) ? words : [];
}

/** `text/uri-list` admite comentarios que empiezan por `#`. */
const dropped = (data: DataTransfer) => linksIn(data.getData('text/uri-list').replace(/^#.*$/gm, ''));

type Args = {
  profile: string;
  draft: Draft;
  change: ReturnType<typeof useDraft>['change'];
  /** La caja: lo que se suelta en cualquier parte de su chat se adjunta. */
  box: RefObject<HTMLElement | null>;
  locked: boolean;
};
export type Attachments = ReturnType<typeof useAttachments>;

/** Los adjuntos de un borrador: elegir, pegar o arrastrar, subir, reintentar y quitar. */
export function useAttachments({ profile, draft, change, box, locked }: Args) {
  const uploads = useRef(new Map<string, AbortController>());
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState('');
  const videoLimit = useVideoLimit(profile);

  const patch = (id: string, changes: Partial<DraftAttachment>) =>
    change(({ attachments }) => ({ attachments: attachments.map((each) => (each.id === id ? { ...each, ...changes } : each)) }));

  async function start(id: string, file: File) {
    const video = isVideoFile(file.name);
    if (!video && file.size > ATTACHMENT_MAX_MB * 1024 * 1024) return patch(id, { state: 'error', error: `El archivo pesa más de ${ATTACHMENT_MAX_MB} MB.` });
    const upload = new AbortController();
    uploads.current.set(id, upload);
    try {
      const onProgress = (percent: number) => setProgress((all) => ({ ...all, [id]: percent }));
      const { size, uses, notice } = video
        ? await uploadVideo<AttachmentView>(profile, file, { target: 'attachment' }, { id, signal: upload.signal, onProgress })
        : await uploadAttachment(profile, id, file, onProgress, upload.signal);
      chosen.delete(id);
      patch(id, { state: 'listo', size, uses, notice });
    } catch (failure) {
      if (upload.signal.aborted) return;
      const { message, status = 401 } = failure as ApiError;
      // Un 4xx es del propio archivo: repetirlo daría lo mismo. Sin sesión, sí sirve tras volver a entrar.
      patch(id, { state: 'error', error: message, retry: status < 400 || status === 401 || status >= 500 });
    } finally {
      if (uploads.current.get(id) === upload) uploads.current.delete(id);
    }
  }

  function add(files: File[], links: string[] = []) {
    const found: DraftAttachment[] = [
      ...files.map((file) => {
        // Un video que se cortó antes de recargar sigue con su id; repetido en el mismo mensaje sería otro adjunto.
        const saved = isVideoFile(file.name) ? uploadId(profile, file, { target: 'attachment' }) : '';
        const id = saved && !chosen.has(saved) && !draft.attachments.some((each) => each.id === saved && each.state !== 'error') ? saved : newId();
        chosen.set(id, file);
        return { id, kind: 'archivo' as const, name: file.name, size: file.size, use: 'referencia' as const, uses: [], notice: null, state: 'subiendo' as const };
      }),
      ...links.map((name) => ({
        id: newId(), kind: 'enlace' as const, name, size: 0, use: 'referencia' as const, uses: ['referencia', 'publicar', 'recurso'] as AttachmentUse[], notice: LINK_NOTICE, state: 'listo' as const,
      })),
    ];
    const room = Math.max(0, MAX_ATTACHMENTS - draft.attachments.length);
    setProblem(found.length > room ? `Un mensaje admite hasta ${MAX_ATTACHMENTS} adjuntos. ${found.length - room === 1 ? 'Uno quedó' : `${found.length - room} quedaron`} fuera.` : '');
    for (const { id } of found.slice(room)) chosen.delete(id);
    const kept = found.slice(0, room);
    if (!kept.length) return;
    // El video que se volvió a elegir toma el lugar de su fila cortada.
    change(({ attachments }) => ({ attachments: [...attachments.filter(({ id }) => !kept.some((each) => each.id === id)), ...kept] }));
    for (const { id } of kept) {
      const file = chosen.get(id);
      if (file) start(id, file);
    }
  }

  function remove({ id, kind, name }: DraftAttachment) {
    uploads.current.get(id)?.abort();
    uploads.current.delete(id);
    chosen.delete(id);
    setProblem('');
    change(({ attachments }) => ({ attachments: attachments.filter((each) => each.id !== id) }));
    // Si no llega, el servidor lo borra al caducar.
    if (kind !== 'archivo') return;
    if (isVideoFile(name)) cancelUpload(profile, id);
    api(`/profiles/${profile}/attachments/${id}`, 'DELETE').catch(() => {});
  }

  function retry(id: string) {
    const file = chosen.get(id);
    if (!file) return;
    patch(id, { state: 'subiendo', error: undefined, retry: undefined });
    start(id, file);
  }

  // Al volver a la vista sigue lo que quedó a medias. Tras recargar, el navegador ya no tiene el archivo.
  useEffect(() => {
    const running = uploads.current;
    for (const { id, name, state, retry: again } of draft.attachments) {
      const file = chosen.get(id);
      if (state === 'subiendo' && file) start(id, file);
      else if (!file && (state === 'subiendo' || (state === 'error' && again))) patch(id, { state: 'error', error: isVideoFile(name) ? 'La carga se cortó. Vuelve a elegir el video para seguir.' : 'La carga se cortó. Quítalo y vuelve a elegirlo.', retry: false });
    }
    return () => {
      for (const upload of running.values()) upload.abort();
      running.clear();
    };
  }, []);

  const latest = useRef({ add, locked });
  latest.current = { add, locked };
  useEffect(() => {
    const surface = box.current?.closest<HTMLElement>('.sq-chat');
    if (!surface) return;
    const over = (event: DragEvent) => {
      const types = event.dataTransfer?.types ?? [];
      if (latest.current.locked || !(types.includes('Files') || types.includes('text/uri-list'))) return;
      event.preventDefault();
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (!surface.contains(event.relatedTarget as Node | null)) setDragging(false);
    };
    const drop = (event: DragEvent) => {
      setDragging(false);
      const data = event.dataTransfer;
      if (!data || latest.current.locked) return;
      const files = [...data.files];
      const links = files.length ? [] : dropped(data);
      if (!files.length && !links.length) return;
      event.preventDefault();
      latest.current.add(files, links);
    };
    surface.addEventListener('dragover', over);
    surface.addEventListener('dragleave', leave);
    surface.addEventListener('drop', drop);
    return () => {
      surface.removeEventListener('dragover', over);
      surface.removeEventListener('dragleave', leave);
      surface.removeEventListener('drop', drop);
    };
  }, [box]);

  return {
    videoLimit,
    progress,
    dragging,
    problem,
    add,
    remove,
    retry,
    setUse: (id: string, use: AttachmentUse) => patch(id, { use }),
    onPaste: (event: ClipboardEvent) => {
      if (locked) return;
      const text = event.clipboardData.getData('text/plain');
      // Una hoja de cálculo copia a la vez su texto y una imagen: manda el texto.
      const files = text ? [] : [...event.clipboardData.files];
      const links = text ? linksIn(text) : [];
      if (!files.length && !links.length) return;
      event.preventDefault();
      add(files, links);
    },
    toSend: () => draft.attachments.map(({ id, kind, name, use }) => (kind === 'enlace' ? { url: name, use } : { id, use })),
  };
}

export function AttachButton({ files, disabled }: { files: Attachments; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="sq-adjuntos-elegir" aria-label="Adjuntar archivos" disabled={disabled} onClick={() => input.current?.click()}>
        <Icono name="adjuntar" size={20} />
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          files.add([...(event.target.files ?? [])]);
          // Elegir otra vez el mismo archivo también cuenta como un cambio.
          event.target.value = '';
        }}
      />
    </>
  );
}

function detail({ state, error, size, notice, name }: DraftAttachment, percent = 0, videoLimit: number | null): string {
  if (state === 'error') return error ?? 'No se pudo subir.';
  if (state === 'subiendo') {
    const video = isVideoFile(name) ? [`de ${sizeText(size)}`, limitText(videoLimit) && `video ${limitText(videoLimit)}`].filter(Boolean).join(' · ') : '';
    return [`Subiendo… ${percent}%`, video].filter(Boolean).join(' ');
  }
  return [size ? sizeText(size) : '', notice].filter(Boolean).join(' · ');
}

type DraftProps = { files: Attachments; attachments: DraftAttachment[]; locked: boolean; onRemoved: () => void };

/** Cada adjunto por enviar, con su estado y su uso. Uno que falla no toca el texto ni los demás. */
export function DraftAttachments({ files, attachments, locked, onRemoved }: DraftProps) {
  if (!attachments.length && !files.problem) return null;
  return (
    <>
      {files.problem && (
        <p className="sq-adjuntos-problema nota" role="alert">
          {files.problem}
        </p>
      )}
      <ul className="sq-adjuntos" aria-label="Adjuntos">
        {attachments.map((attachment) => {
          const { id, name, state, use, uses, retry } = attachment;
          return (
            <li key={id} className={`sq-adjuntos-fila sq-adjuntos-${state}`}>
              <span className="sq-adjuntos-estado">
                {state === 'subiendo' ? <span className="sq-adjuntos-giro" /> : <Icono name={state === 'listo' ? 'check' : 'alerta'} size={20} />}
              </span>
              <span className="sq-adjuntos-datos">
                <span className="sq-adjuntos-nombre cuerpo" title={name}>
                  {name}
                </span>
                <span className="sq-adjuntos-detalle nota" role={state === 'error' ? 'alert' : undefined}>
                  {detail(attachment, files.progress[id], files.videoLimit)}
                </span>
              </span>
              {state === 'listo' && (
                <fieldset className="sq-adjuntos-uso" disabled={locked}>
                  <Selector label={`Uso de ${name}`} value={use} options={uses.map((value) => ({ value, label: USE_LABEL[value] }))} onChange={(value) => files.setUse(id, value as AttachmentUse)} />
                </fieldset>
              )}
              {state === 'error' && retry && (
                <button type="button" className="sq-adjuntos-reintentar" aria-label={`Reintentar ${name}`} onClick={() => files.retry(id)}>
                  Reintentar
                </button>
              )}
              <button
                type="button"
                className="sq-adjuntos-quitar"
                aria-label={`Quitar ${name}`}
                disabled={locked}
                onClick={() => {
                  files.remove(attachment);
                  onRemoved();
                }}
              >
                <Icono name="cerrar" />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Los adjuntos de un mensaje enviado, cada uno con el uso que se le dio; de lo que entregó el agente, lo que pesa. */
export function SentAttachments({ profile, attachments }: { profile: string; attachments: AttachmentView[] }) {
  if (!attachments.length) return null;
  return (
    <ul className="sq-adjuntos-enviados" aria-label="Adjuntos">
      {attachments.map(({ id, kind, name, use, size }) => (
        <li key={id}>
          <a className="sq-adjuntos-enviado nota" href={kind === 'enlace' ? name : attachmentPath(profile, id)} target="_blank" rel="noreferrer">
            <span className="sq-adjuntos-nombre">{name}</span>
            <span className="sq-adjuntos-detalle">{use === 'entregado' ? sizeText(size) : USE_LABEL[use]}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
