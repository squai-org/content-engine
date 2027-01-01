import { useState } from 'react';
import { miniature } from '../api.ts';
import './Avatar.css';

/** Hasta dos iniciales de un nombre, sin lo que no sea letra o número. */
const initials = (name: string) => (name.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 2).map(([first]) => first.toUpperCase()).join('');

/** Avatar del kit para una cosa: cuadrado, de 40 px, con su imagen o con sus iniciales. `image` es un archivo de la app o, como la foto de una cuenta, una dirección de fuera, que puede vencer: la que no carga deja las iniciales. */
export function Avatar({ name, image }: { name: string; image: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!image || image === broken) {
    return (
      <span className="sq-avatar" role="img" aria-label={name}>
        {initials(name)}
      </span>
    );
  }
  return <img className="sq-avatar" src={/^https?:/.test(image) ? image : miniature(image)} alt={name} onError={() => setBroken(image)} />;
}
