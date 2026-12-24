import { useEffect, useState } from 'react';
import { api, appBase, type Card } from '../api.ts';
import { placeHref } from '../place.ts';
import { Usados } from './Tarjetas.tsx';

type Origin = Extract<Card, { type: 'encargo' }> & { conversation_id: string };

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
  return (
    <details className="field">
      <summary>Origen de la idea</summary>
      <p>{origin.note}</p>
      {origin.used.length > 0 && <Usados used={origin.used} />}
      <a className="link" href={placeHref({ view: 'chat', profile, thread: origin.conversation_id }, appBase)}>Ver en el chat</a>
    </details>
  );
}
