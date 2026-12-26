import type { Ref } from 'react';
import { appBase, isVideo } from '../api.ts';

/** Las láminas o el video de una pieza. `video` da acceso al reproductor, para saber en qué instante está. */
export function Medios({ assets, video }: { assets: string[]; video?: Ref<HTMLVideoElement> }) {
  if (!assets.length) return null;
  return (
    <>
      <div className="assets">
        {assets.map((asset, index) =>
          isVideo(asset) ? (
            <video key={asset} ref={video} src={`${appBase}media/${asset}`} controls playsInline />
          ) : (
            <a key={asset} href={`${appBase}media/${asset}`} target="_blank" rel="noreferrer">
              <img src={`${appBase}media/${asset}`} alt={`Lámina ${index + 1}`} />
            </a>
          ),
        )}
      </div>
      {assets.length > 1 && <p className="muted note">{assets.length} láminas. Desliza para verlas.</p>}
    </>
  );
}
