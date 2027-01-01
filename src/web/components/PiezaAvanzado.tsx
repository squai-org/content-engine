import { type ReactNode, useEffect, useState } from 'react';
import { currentFigures, UNPINNED_EVENT, UNPINNED_WARNING, type CopyReport, type MediaReport } from '../../server/domain.ts';
import { api, type Card, type FileLink, type ItemEvent, type ItemView, ruleFile, STATUS_LABEL, type Status, usd } from '../api.ts';
import type { Guardado } from '../guardado.ts';
import { ItemRuns } from '../views/ItemRuns.tsx';
import { Acordeon } from './Acordeon.tsx';
import { Enlace } from './Enlace.tsx';
import { dayAndTime } from './Ficha.tsx';
import { Informe } from './Informe.tsx';
import './PiezaAvanzado.css';
import { CamposDePieza, type Forma } from './PiezaCampos.tsx';
import { Guion } from './PiezaGuion.tsx';
import { RevisionDeArchivos } from './RevisionDeArchivos.tsx';
import { Usados } from './Tarjetas.tsx';
import { VistaPorCanal } from './VistaPorCanal.tsx';

type Origin = Extract<Card, { type: 'encargo' }>;

/** El encargo del chat del que salió la pieza, o null si no nació de uno. */
function useOrigin(item: string, profile: string, asked: boolean): Origin | null {
  const [origin, setOrigin] = useState<Origin | null>(null);
  useEffect(() => {
    if (!asked) return;
    let live = true;
    api<Origin | null>(`/profiles/${profile}/assignments?item=${item}`)
      .then((found) => live && setOrigin(found))
      // Es un dato de más: sin él, la pieza se trabaja igual.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [item, profile, asked]);
  return origin;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Lo que pasó, dicho sin los nombres internos de las etapas. */
function said({ kind, detail }: ItemEvent): string {
  if (kind === 'cifras') return `Cifras sin respaldo: ${detail}`;
  if (kind === UNPINNED_EVENT) return UNPINNED_WARNING;
  if (kind !== 'estado') return capital(detail || kind);
  return detail.split(' → ').map((stage) => STATUS_LABEL[stage as Status] ?? stage).join(' → ');
}

type Props = {
  item: ItemView;
  timezone: string;
  guardado: Guardado;
  /** La ejecución que se vino a ver. */
  run?: string;
  /** El informe del texto del canal que se ve, mientras todavía se pueda corregir. */
  report?: CopyReport;
  /** La revisión de los archivos que recibe el canal que se ve. */
  files?: MediaReport;
  /** Lo que se ve se puede confirmar: se muestra qué recibiría cada canal. */
  preview?: boolean;
  /** La foto, la voz o la grabación, si la pieza la lleva y no está ya a la vista. */
  material?: ReactNode;
  /** Los campos de la pieza ya se ven fuera de aquí. */
  fieldsShown?: boolean;
  onSave: (changes: Record<string, unknown>) => Promise<unknown>;
  onFormat: (changes: Partial<Forma>) => void;
  onAct: (run: () => Promise<unknown>) => void;
  onFile: (file: FileLink) => void;
  /** Abre otra pieza del perfil. */
  onPiece: (item: string) => void;
};

/** Todo lo que se consulta de una pieza sin tener que decidir nada, en un solo lugar y cerrado. */
export function DetallesAvanzados({ item, timezone, guardado, run, report, files, preview, material, fieldsShown, onSave, onFormat, onAct, onFile, onPiece }: Props) {
  const { spec, jobs = [], events = [], cost, links } = item;
  const linked = [
    ...(links?.source ? [{ ...links.source, says: `Origen, versión ${links.source.version}` }] : []),
    ...(links?.derived ?? []).map((piece) => ({ ...piece, says: `Sale de la versión ${piece.version}` })),
  ];
  const origin = useOrigin(item.id, item.profile_id, item.message_id !== null);
  const rules = spec?.rules ?? [];
  const sounds = spec?.credits ?? [];
  // De un plan importa por qué se propuso esta idea, no el resumen de todas.
  const planned = origin?.plan?.ideas.find(({ piece }) => piece?.id === item.id);
  /** El guion de una pieza que ya se hizo; antes de eso ocupa el lugar de la pieza. */
  const made = spec && item.iteration > 0;
  return (
    <Acordeon title="Detalles avanzados" opened={run !== undefined}>
      {item.perfil_actual && <p className="nota">Si la cambias, se usará el perfil de hoy.</p>}
      <Informe reports={[{ report }]} figures={currentFigures(events)} />
      {made && (
        <Acordeon title={spec.slides.length ? 'Contenido de las láminas' : 'Guion y propuesta'}>
          <Guion spec={spec} />
        </Acordeon>
      )}
      {!fieldsShown && (
        <Acordeon title="Mensaje y formato">
          <CamposDePieza item={item} guardado={guardado} onSave={onSave} onFormat={onFormat} />
        </Acordeon>
      )}
      {material && <Acordeon title="Material">{material}</Acordeon>}
      {files && <RevisionDeArchivos report={files} />}
      {preview && (
        <Acordeon title="Vista previa por canal">
          <VistaPorCanal item={item.id} revision={item} />
        </Acordeon>
      )}
      {rules.length > 0 && (
        <Acordeon title="Reglas aplicadas" fact={rules.length}>
          <ul className="sq-avanzado-lista cuerpo">
            {rules.map(({ base, rule }) => {
              const file = ruleFile(base);
              return (
                <li key={`${base}:${rule}`}>
                  {rule}
                  {file ? (
                    <button type="button" className="sq-avanzado-archivo nota" onClick={() => onFile(file)}>
                      {base}
                    </button>
                  ) : (
                    <span className="nota">{base}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </Acordeon>
      )}
      {sounds.length > 0 && (
        <Acordeon title="Sonidos" fact={sounds.length}>
          <ul className="sq-avanzado-lista cuerpo">
            {sounds.map(({ id, title, author, license, attribution, source }) => (
              <li key={id}>
                {source ? <Enlace href={source}>{title}</Enlace> : title}
                <span className="nota">{[author, license || 'Licencia sin registrar', attribution].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        </Acordeon>
      )}
      {origin && (
        <Acordeon title="Origen de la idea">
          <p className="cuerpo">{planned ? planned.reason : origin.note}</p>
          {origin.used.length > 0 && <Usados used={origin.used} />}
        </Acordeon>
      )}
      {linked.length > 0 && (
        <Acordeon title="Piezas vinculadas" fact={linked.length}>
          <ul className="sq-avanzado-lista cuerpo">
            {linked.map(({ id, title, says }) => (
              <li key={id}>
                <button type="button" className="sq-avanzado-archivo cuerpo" onClick={() => onPiece(id)}>
                  {title}
                </button>
                <span className="nota">{says}</span>
              </li>
            ))}
          </ul>
        </Acordeon>
      )}
      {jobs.length > 0 && (
        <Acordeon title="Ejecuciones" fact={cost && cost.cost_usd > 0 ? usd(cost.cost_usd) : jobs.length} opened={run !== undefined}>
          <ItemRuns jobs={jobs} initial={run ?? null} onAct={onAct} />
        </Acordeon>
      )}
      {events.length > 0 && (
        <Acordeon title="Historial">
          <ul className="sq-avanzado-lista cuerpo">
            {events.map((event) => (
              <li key={event.id}>
                {said(event)}
                <time className="nota" dateTime={event.at}>{dayAndTime(event.at, timezone)}</time>
              </li>
            ))}
          </ul>
        </Acordeon>
      )}
    </Acordeon>
  );
}
