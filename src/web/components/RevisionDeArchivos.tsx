import type { CheckOrigin, CheckStatus, MediaReport, ReviewCheck } from '../../server/domain.ts';
import { Acordeon } from './Acordeon.tsx';
import { ASPECT } from './Informe.tsx';
import { Insignia, type Tono } from './Insignia.tsx';
import './Informe.css';

const ORIGIN: Record<CheckOrigin, string> = { servidor: 'Lo midió la app', productor: 'Lo declaró quien la produjo', juicio: 'Opinión de otra mirada' };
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
const sourceOf = ({ aspect, origin }: ReviewCheck) => (origin === 'productor' && aspect === 'imagen' ? 'Lo que recibió quien la produjo' : ORIGIN[origin]);

/** Qué consta de los archivos que salen y quién lo sostiene, plegado. Lo que es igual en varios destinos se dice una vez. */
export function RevisionDeArchivos({ reports }: { reports: { name?: string; report?: MediaReport }[] }) {
  const found = reports.flatMap(({ name, report }) => (report ? [{ name, checks: report.checks }] : []));
  const lines = new Map<string, { check: ReviewCheck; names: string[] }>();
  for (const { name, checks } of found) {
    for (const check of checks) {
      const line = lines.get(JSON.stringify(check)) ?? { check, names: [] };
      if (name) line.names.push(name);
      lines.set(JSON.stringify(check), line);
    }
  }
  if (!lines.size) return null;
  const blocked = [...lines.values()].some(({ check }) => check.status === 'bloqueo');
  return (
    <Acordeon title="Revisión del archivo" {...(blocked && { fact: 'Impide confirmar' })}>
      <ul className="sq-informe">
        {[...lines].map(([key, { check, names }]) => {
          const [word, tone] = badge(check);
          return (
            <li key={key}>
              <p className="sq-informe-estado">
                <span className="etiqueta">{[names.length < found.length && names.join(' y '), ASPECT[check.aspect]].filter(Boolean).join(' · ')}</span>
                <Insignia tone={tone}>{word}</Insignia>
              </p>
              {check.evidence && <p className="cuerpo">{check.evidence}</p>}
              <p className="nota">
                {sourceOf(check)}. {check.rule} {check.action}
              </p>
            </li>
          );
        })}
      </ul>
    </Acordeon>
  );
}
