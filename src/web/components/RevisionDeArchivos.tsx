import type { CheckOrigin, CheckStatus, MediaReport, ReviewCheck } from '../../server/domain.ts';
import { Acordeon } from './Acordeon.tsx';
import { ASPECT } from './Informe.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import './Informe.css';

const ORIGIN: Record<CheckOrigin, string> = { servidor: 'Lo midió la app.', productor: 'Lo dijo quien la hizo.', juicio: 'Opinión de otra mirada.' };
const STATUS: Record<CheckStatus, [string, Tono]> = {
  bloqueo: ['Impide confirmar', 'error'],
  aviso: ['Por revisar', 'advertencia'],
  superada: ['Comprobado', 'exito'],
  'sin-comprobar': ['Sin comprobar', 'neutra'],
  'no-aplica': ['No aplica', 'neutra'],
};

/** Una opinión sin observaciones o una declaración no certifican nada: no llevan la palabra ni el color de lo que se midió. */
const badge = ({ aspect, origin, status }: ReviewCheck): [string, Tono] => {
  if (status !== 'superada' || origin === 'servidor') return STATUS[status];
  return [origin === 'juicio' ? 'Sin observaciones' : aspect === 'imagen' ? 'Observado' : 'Declarado', 'neutra'];
};
const sourceOf = ({ aspect, origin }: ReviewCheck) => (origin === 'productor' && aspect === 'imagen' ? 'Lo que vio quien la hizo.' : ORIGIN[origin]);

/** Qué consta de los archivos que salen y quién lo sostiene, plegado. */
export function RevisionDeArchivos({ report: { checks } }: { report: MediaReport }) {
  return (
    <Acordeon title="Revisión del archivo">
      <ul className="sq-informe">
        {checks.map((check, index) => {
          const [word, tone] = badge(check);
          return (
            <li key={index}>
              <p className="sq-informe-estado">
                <span className="etiqueta">{ASPECT[check.aspect]}</span>
                <Insignia tone={tone}>{word}</Insignia>
              </p>
              <p className="cuerpo">{check.evidence}</p>
              <p className="nota">{[sourceOf(check), check.rule, check.action].filter(Boolean).join(' ')}</p>
            </li>
          );
        })}
      </ul>
    </Acordeon>
  );
}
