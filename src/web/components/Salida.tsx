import { channelId, NETWORK_LABEL, type Output } from '../../server/domain.ts';
import { FORMAT_LABEL } from '../api.ts';
import { Medios } from './Medios.tsx';
import './Salida.css';

/** Lo que recibirá cada cuenta si se confirma: el archivo, su versión y el texto completo. */
export function Salida({ output: { owner, iteration, format: shared, file, assets, destinations } }: { output: Output }) {
  return (
    <div className="sq-salida">
      <p className="nota">
        {owner} · Versión {iteration}
        {file && ` · ${file}`}
      </p>
      <Medios assets={assets} />
      <ul aria-label="Destinos">
        {/* Una tarjeta guardada antes de que cada destino llevara su formato trae solo el de la pieza. */}
        {destinations.map((destination) => ({ ...destination, format: destination.format ?? shared })).map((destination) => (
          <li key={channelId(destination)}>
            <h3 className="etiqueta">
              {destination.profile_name} en {NETWORK_LABEL[destination.network]}
              {destination.username && ` · ${destination.username}`}
            </h3>
            {!destination.connected && <p className="sq-salida-aviso nota">Cuenta sin conectar. Sale cuando la conectes.</p>}
            {file && <p className="nota">Sale como {FORMAT_LABEL[destination.format].toLowerCase()}.</p>}
            {destination.jpg && <p className="nota">La imagen sale como JPG. Si tiene transparencia, queda sobre blanco.</p>}
            {destination.format === 'carrusel' && destination.network === 'linkedin' && <p className="nota">Sale como un documento PDF de {assets.length} páginas.</p>}
            {destination.format === 'story' ? (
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
