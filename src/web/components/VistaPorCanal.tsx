import { useEffect, useState } from 'react';
import { channelId, NETWORK_LABEL, type Output, type OutputDestination, spokenDate } from '../../server/domain.ts';
import { api, appBase, FORMAT_LABEL } from '../api.ts';
import { Enlace } from './Enlace.tsx';
import { Esqueleto } from './Esqueleto.tsx';
import { Medios } from './Medios.tsx';
import { Mensaje } from './Mensaje.tsx';
import './Salida.css';

/** Lo que recibe una cuenta: sus archivos de verdad, sus textos y lo que le impide salir. */
function Destino({ destination }: { destination: OutputDestination }) {
  const { network, format, username, document, files = [], comment, problems = [] } = destination;
  return (
    <li>
      <h3 className="etiqueta">
        {destination.profile_name} en {NETWORK_LABEL[network]}
        {username && ` · ${username}`}
      </h3>
      <p className="nota">{FORMAT_LABEL[format]}</p>
      {!destination.connected && <p className="sq-salida-aviso nota">Cuenta sin conectar.</p>}
      {problems.map((problem) => <Mensaje key={problem} tone="error">{problem}</Mensaje>)}
      {document ? <p><Enlace href={`${appBase}media/${document}`}>PDF de {files.length} páginas</Enlace></p> : <Medios assets={files} count={false} />}
      {format !== 'story' && (
        <>
          <p className="cuerpo">{destination.copy || 'Sin texto.'}</p>
          {destination.first_comment && (
            <>
              <h4 className="nota">Primer comentario{comment === 'sin-comprobar' && ' · permiso sin comprobar'}</h4>
              <p className="cuerpo">{destination.first_comment}</p>
            </>
          )}
        </>
      )}
    </li>
  );
}

/** Lo que recibiría cada cuenta si se confirma ahora. `revision` cambia cada vez que se vuelve a leer la pieza. */
export function VistaPorCanal({ item, revision }: { item: string; revision: unknown }) {
  const [output, setOutput] = useState<Output | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api<Output>(`/items/${item}/output`)
      .then((found) => {
        if (!live) return;
        setOutput(found);
        setError('');
      })
      .catch((failure: Error) => live && setError(failure.message));
    return () => {
      live = false;
    };
  }, [item, revision]);
  if (error) return <Mensaje tone="error">{error}</Mensaje>;
  if (!output) return <Esqueleto label="Cargando la vista previa" shape="pieza" />;
  return (
    <div className="sq-salida">
      <p className="nota">
        Versión {output.iteration} · {output.scheduled_at ? `${spokenDate(output.scheduled_at, output.timezone)} (${output.timezone})` : 'Sin fecha'}
      </p>
      <ul aria-label="Canales">
        {output.destinations.map((destination) => <Destino key={channelId(destination)} destination={destination} />)}
      </ul>
      <p className="nota">Vista aproximada: cada red usa su propio diseño.</p>
    </div>
  );
}
