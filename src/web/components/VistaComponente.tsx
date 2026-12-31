import { useEffect, useState } from 'react';
import { api, type Card } from '../api.ts';
import { Player } from '../ui.tsx';
import { Esqueleto } from './Esqueleto.tsx';

type Component = NonNullable<Extract<Card, { type: 'propuesta' }>['summary']['components']>[number];

/** Un componente propuesto en un marco aislado, con los tokens y recursos de su perfil. */
export function VistaComponente({ name, profile, content }: Component) {
  const [preview, setPreview] = useState<{ html: string; duration: number } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ html: string; duration: number }>('/componentes/preview', 'POST', { content, profile }).then(
      (loaded) => {
        setPreview(loaded);
        setError('');
      },
      (failure: Error) => setError(failure.message),
    );
  }, [content, profile]);

  if (error) return <p className="sq-muestra-error nota" role="alert">No se pudo cargar la vista previa de {name}. {error}</p>;
  if (!preview) return <Esqueleto label={`Cargando la vista previa de ${name}`} shape="pieza" />;
  return <Player html={preview.html} width={1080} height={1920} fit={360} duration={preview.duration} />;
}
