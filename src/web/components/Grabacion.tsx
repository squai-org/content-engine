/** El video que graba la persona, subido desde la tarjeta de su guion con la carga reanudable de cualquier video. */
import { useRef } from 'react';
import type { ItemView } from '../api.ts';
import { useVideoLimit } from '../video-upload.ts';
import { Boton } from './Boton.tsx';
import { useVideoUpload, VideoProgress } from './CargaVideo.tsx';

const VIDEO = '.mp4,.mov,.m4v,.webm,video/*';

export function useGrabacion(profile: string, item: string, onDone: () => void) {
  const upload = useVideoUpload();
  const limit = useVideoLimit(profile);
  const input = useRef<HTMLInputElement>(null);
  return {
    /** Una carga que falló se ofrece otra vez solo mientras la pieza siga esperando su grabación. */
    progress: (wanted: boolean) => (wanted || upload.busy) && <VideoProgress upload={upload} limit={limit} />,
    button: (main: boolean) => (
      <>
        <Boton tone={main ? 'principal' : 'neutro'} disabled={upload.busy} onClick={() => input.current?.click()}>
          Subir grabación
        </Boton>
        <input
          ref={input}
          type="file"
          accept={VIDEO}
          hidden
          onChange={({ target }) => {
            const file = target.files?.[0];
            if (file) upload.send<ItemView>(profile, file, { target: 'footage', item }, onDone);
            target.value = '';
          }}
        />
      </>
    ),
  };
}
