import { useEffect, useState } from 'react';
import { api, type Card } from '../api.ts';
import { Usados } from './Tarjetas.tsx';

type Origin = Extract<Card, { type: 'encargo' }>;

/** De qué encargo del chat salió una pieza, con lo que se usó. Nada si no nació de uno. */
export function Origen({ item, profile }: { item: string; profile: string }) {
  const [origin, setOrigin] = useState<Origin | null>(null);
  useEffect(() => {
    let live = true;
    api<Origin | null>(`/profiles/${profile}/assignments?item=${item}`)
      .then((found) => live && setOrigin(found))
      // Es un dato de más: sin él, la pieza se trabaja igual.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [item, profile]);
  if (!origin) return null;
  // De un plan importa por qué se propuso esta idea, no el resumen de todas.
  const planned = origin.plan?.ideas.find(({ piece }) => piece?.id === item);
  return (
    <details className="field">
      <summary>Origen de la idea</summary>
      <p>{planned ? planned.reason : origin.note}</p>
      {origin.used.length > 0 && <Usados used={origin.used} />}
    </details>
  );
}
