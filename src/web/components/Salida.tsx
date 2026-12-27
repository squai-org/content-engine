import { channelId, NETWORK_LABEL, type Output } from '../../server/domain.ts';
import { Medios } from './Medios.tsx';
import './Salida.css';

/** Lo que recibirá cada cuenta si se confirma: el archivo, su versión y el texto completo. */
export function Salida({ output: { owner, iteration, format, assets, destinations } }: { output: Output }) {
  return (
    <div className="sq-salida">
      <p className="nota">
        {owner} · Versión {iteration}
      </p>
      <Medios assets={assets} />
      <ul aria-label="Destinos">
        {destinations.map((destination) => (
          <li key={channelId(destination)}>
            <h3 className="etiqueta">
              {destination.profile_name} en {NETWORK_LABEL[destination.network]}
              {destination.username && ` · ${destination.username}`}
            </h3>
            {!destination.connected && <p className="sq-salida-aviso nota">Cuenta sin conectar. Sale cuando la conectes.</p>}
            {format === 'carrusel' && destination.network === 'linkedin' && <p className="nota">Sale como un documento PDF de {assets.length} páginas.</p>}
            {format === 'story' ? (
              <p className="nota">La story sale sin texto.</p>
            ) : (
              <>
                <p className="cuerpo">{destination.copy || 'Sin texto.'}</p>
                {destination.first_comment && (
                  <>
                    <h4 className="nota">Primer comentario</h4>
                    <p className="cuerpo">{destination.first_comment}</p>
                  </>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
