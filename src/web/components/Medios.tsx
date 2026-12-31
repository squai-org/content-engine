import { appBase, isVideo } from '../api.ts';

/** Las láminas o el video de una pieza. */
export function Medios({ assets, count = true }: { assets: string[]; count?: boolean }) {
  if (!assets.length) return null;
  return (
    <>
      <div className="assets">
        {assets.map((asset, index) =>
          isVideo(asset) ? (
            <video key={asset} src={`${appBase}media/${asset}`} controls playsInline />
          ) : (
            <a key={asset} href={`${appBase}media/${asset}`} target="_blank" rel="noreferrer">
              <img src={`${appBase}media/${asset}`} alt={`Lámina ${index + 1}`} />
            </a>
          ),
        )}
      </div>
      {count && assets.length > 1 && <p className="muted note">{assets.length} láminas. Desliza para verlas.</p>}
    </>
  );
}
