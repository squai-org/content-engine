import { useRef, useState } from 'react';
import { appBase, hasBackdrop, hasRecordedVideo, hasVoice, type ItemView, takesBackdrop, takesVoice, uploadMaterial } from '../api.ts';
import { useVideoLimit } from '../video-upload.ts';
import { Boton } from './Boton.tsx';
import { limitText, type VideoUpload } from './CargaVideo.tsx';
import { Icono } from './Icono.tsx';
import './PiezaMaterial.css';

type Need = {
  kind: 'photo' | 'voice' | 'video';
  accept: string;
  /** Lo que se sube, como «la grabación». */
  name: string;
  ready: boolean;
  /** Qué archivos sirven. */
  admits: string;
  /** Qué se hace con él. */
  use: string;
};

/** Qué material de la persona lleva esta pieza, si lleva alguno. */
export function materialOf(item: ItemView): Need {
  if (takesBackdrop(item)) {
    const story = item.format === 'story';
    return {
      kind: 'photo',
      accept: '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp',
      name: 'la foto',
      ready: hasBackdrop(item),
      admits: 'JPG, PNG o WebP, hasta 15 MB.',
      use: hasBackdrop(item)
        ? 'Si la cambias en una pieza ya hecha, se vuelve a componer sin tocar el texto.'
        : story ? 'El texto va encima de tu foto.' : 'Si no subes una, el productor busca una foto.',
    };
  }
  if (takesVoice(item)) {
    return { kind: 'voice', accept: '.mp3,.wav,.m4a,.ogg,.aac,.flac,audio/*', name: 'la voz', ready: hasVoice(item), admits: 'MP3, WAV, M4A, OGG, AAC o FLAC, hasta 50 MB.', use: 'El video sigue los tiempos de tu voz leyendo el guion.' };
  }
  return { kind: 'video', accept: '.mp4,.mov,.m4v,.webm,video/*', name: 'la grabación', ready: hasRecordedVideo(item), admits: 'MP4, MOV, M4V o WebM', use: 'Se transcribe y se le ponen los subtítulos y las animaciones.' };
}

type Props = {
  item: ItemView;
  upload: VideoUpload;
  /** La pieza está esperando esto para hacerse. */
  waited?: boolean;
  /** Ya se está usando: por ahora no se cambia. */
  disabled?: boolean;
  onUploaded: () => void;
};

/** Subir la foto, la voz o la grabación de una pieza, y cambiarla. El avance de un video lo muestra quien lo contiene. */
export function Material({ item, upload, waited, disabled, onUploaded }: Props) {
  const need = materialOf(item);
  const input = useRef<HTMLInputElement>(null);
  const limit = useVideoLimit(item.profile_id);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState('');
  const video = need.kind === 'video';

  async function send(file: File) {
    if (video) return upload.send<ItemView>(item.profile_id, file, { target: 'footage', item: item.id }, onUploaded);
    setSending(true);
    setFailure('');
    try {
      await uploadMaterial(item.id, file, need.kind === 'photo' ? 'photo' : 'voice');
      onUploaded();
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    setSending(false);
  }

  return (
    <section className={`sq-material${waited ? ' sq-material-esperado' : ''}`} aria-label={`Material: ${need.name}`}>
      {need.kind === 'photo' && need.ready ? (
        <img src={`${appBase}media/${item.footage}?v=${encodeURIComponent(item.updated_at)}`} alt="Foto de la pieza" />
      ) : (
        <Icono name={need.kind === 'photo' ? 'imagen' : need.kind === 'voice' ? 'microfono' : 'camara'} size={24} />
      )}
      <div className="sq-material-datos">
        <p className="cuerpo">{need.ready ? `Ya subiste ${need.name}.` : `Falta ${need.name}.`} {need.use}</p>
        <p className="nota">{video ? `${[need.admits, limitText(limit)].filter(Boolean).join(', ')}.` : need.admits}</p>
        {failure && <p className="sq-material-error nota" role="alert">{failure}</p>}
      </div>
      <Boton disabled={disabled || sending || upload.busy} tone={waited ? 'principal' : 'neutro'} onClick={() => input.current?.click()}>
        <Icono name="subir" />
        {sending ? 'Subiendo' : `${need.ready ? 'Cambiar' : 'Subir'} ${need.name}`}
      </Boton>
      <input
        ref={input}
        type="file"
        accept={need.accept}
        aria-label={`Archivo de ${need.name}`}
        hidden
        onChange={({ target }) => {
          const file = target.files?.[0];
          if (file) void send(file);
          target.value = '';
        }}
      />
    </section>
  );
}
