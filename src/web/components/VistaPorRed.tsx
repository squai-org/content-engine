import { useState } from 'react';
import { channelId, NETWORK_LABEL, type Output, type OutputDestination } from '../../server/domain.ts';
import { Avatar } from './Avatar.tsx';
import { Medios } from './Medios.tsx';
import { Segmentado } from './Segmentado.tsx';
import { Eleccion, Selector } from './Selector.tsx';
import './VistaPorRed.css';

/** Cómo se distingue un destino: por su red y, si dos comparten red, también por su perfil. */
export function destinationName(destination: OutputDestination, all: OutputDestination[]): string {
  const shared = all.filter(({ network }) => network === destination.network).length > 1;
  return `${NETWORK_LABEL[destination.network]}${shared ? ` · ${destination.profile_name}` : ''}`;
}

/** El informe del texto de cada destino, con su nombre si hay varios. */
export const namedReports = (destinations: OutputDestination[]) =>
  destinations.map((destination) => ({ report: destination.review, ...(destinations.length > 1 && { name: destinationName(destination, destinations) }) }));

/** La revisión de los archivos de cada destino, con su nombre. */
export const namedMedia = (destinations: OutputDestination[]) =>
  destinations.map((destination) => ({ report: destination.media, name: destinationName(destination, destinations) }));

/** Lo que se verá en una red: la cuenta, el archivo y los textos, en el orden en que esa red los muestra. */
function Publicacion({ output, destination }: { output: Output; destination: OutputDestination }) {
  const account = destination.username || destination.profile_name;
  const media = <Medios assets={destination.video ? [destination.video.asset] : output.assets} count={false} />;
  const story = (destination.format ?? output.format) === 'story';
  const copy = !story && <p className="cuerpo sq-vista-texto">{destination.copy || 'Sin texto.'}</p>;
  return (
    <>
      <div className="sq-vista-cuenta">
        <Avatar name={account} image={null} />
        <div>
          <p className="etiqueta">{account}</p>
          <p className="nota">{NETWORK_LABEL[destination.network]}</p>
        </div>
      </div>
      {destination.network === 'instagram' ? (
        <>
          {media}
          {copy}
        </>
      ) : (
        <>
          {copy}
          {media}
        </>
      )}
      {!story && destination.first_comment && (
        <div>
          <p className="nota">Primer comentario</p>
          <p className="cuerpo sq-vista-texto">{destination.first_comment}</p>
        </div>
      )}
    </>
  );
}

/** La publicación tal como se verá, una red a la vez y solo las que la pieza tiene como destino. */
export function VistaPorRed({ output }: { output: Output }) {
  const [chosen, setChosen] = useState('');
  const { destinations } = output;
  const shown = destinations.find((destination) => channelId(destination) === chosen) ?? destinations[0];
  if (!shown) return null;
  const options = destinations.map((destination) => ({ value: String(channelId(destination)), label: destinationName(destination, destinations) }));
  const value = String(channelId(shown));
  return (
    <>
      {/* El control segmentado del kit llega hasta cinco vistas. */}
      {destinations.length > 5 ? (
        <Eleccion label="Vista previa">
          <Selector label="Vista previa" value={value} options={options} onChange={setChosen} />
        </Eleccion>
      ) : (
        destinations.length > 1 && (
          <div className="sq-vista-redes">
            <Segmentado label="Vista previa por red" value={value} options={options} onChange={setChosen} />
          </div>
        )
      )}
      {/* Con foco, para recorrer con el teclado un texto largo. */}
      <div key={value} className="sq-vista" role="group" aria-label={`Así se verá en ${destinationName(shown, destinations)}`} tabIndex={0}>
        <Publicacion output={output} destination={shown} />
      </div>
    </>
  );
}
