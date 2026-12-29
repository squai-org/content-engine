import { useState } from 'react';
import { appBase } from '../api.ts';
import './Muestra.css';

/** Cómo se ve un diseño: sus láminas en una tira que se desliza con el dedo o, con el foco en ella, con las flechas. */
export function Muestra({ images }: { images: string[] }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="sq-muestra-error nota" role="alert">No se pudo cargar la vista previa.</p>;
  return (
    <div className="sq-muestra" role="group" aria-label="Vista previa" tabIndex={images.length > 1 ? 0 : undefined}>
      {images.map((image, index) => (
        <img key={image} src={`${appBase}${image}`} alt={`Lámina ${index + 1} del diseño`} onError={() => setFailed(true)} />
      ))}
    </div>
  );
}
