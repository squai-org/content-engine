import { Fragment, type MouseEvent, type ReactNode, useEffect, useState } from 'react';
import type { Publication } from '../../server/domain.ts';
import { type ItemView, MAX_CAPTION } from '../api.ts';
import { type CopyField, useCopyDrafts } from '../copy-drafts.ts';
import type { Guardado } from '../guardado.ts';
import { Boton } from './Boton.tsx';
import { Campo } from './Campo.tsx';
import { Mensaje } from './Mensaje.tsx';
import { Comparacion } from './Versiones.tsx';
import './TextoDeCanal.css';

const LABEL: Record<CopyField, string> = { copy: 'Texto', first_comment: 'Primer comentario' };
const FIELDS: CopyField[] = ['copy', 'first_comment'];

type Props = {
  item: string;
  publication: Publication;
  /** Sin esto solo se muestra lo que quedó sin guardar, para no perderlo. */
  editable: boolean;
  guardado: Guardado;
  /** Se guardó: la pieza como quedó. */
  onSaved: (item: ItemView) => void;
  /** El servidor no lo guardó porque algo cambió: hay que leer la pieza otra vez. */
  onRejected: () => void;
  /** Lo que va entre el texto y el primer comentario. */
  children?: ReactNode;
};

/** El copy y el primer comentario de un canal, que se guardan solos si nadie los cambió mientras se escribían. */
export function TextoDeCanal({ item, publication, editable, guardado, onSaved, onRejected, children }: Props) {
  const drafts = useCopyDrafts(item, publication, onSaved, onRejected);
  const [problem, setProblem] = useState('');
  const fail = (error: Error) => setProblem(error.message);
  // Lo que quedó escrito al recargar o al perder la conexión se guarda al volver, si nada cambió.
  useEffect(() => {
    if (editable) for (const field of FIELDS) if (!drafts.stale(field)) drafts.save(field).catch(fail);
  }, []);

  const left = (field: CopyField) => {
    const text = drafts.pending(field);
    if (text === null || (editable && !drafts.stale(field))) return null;
    return (
      <Pendiente
        label={LABEL[field]}
        text={text}
        current={publication[field]}
        onReapply={editable ? () => drafts.reapply(field).then(() => setProblem(''), fail) : undefined}
        onDiscard={() => {
          drafts.discard(field);
          setProblem('');
        }}
      />
    );
  };
  if (!editable) return FIELDS.map((field) => <Fragment key={field}>{left(field)}</Fragment>);
  return (
    <>
      {problem && FIELDS.some((field) => drafts.pending(field) !== null) && <Mensaje tone="error">{problem}</Mensaje>}
      <Campo kind="largo" label={LABEL.copy} quiet value={publication.copy} borrador={drafts.of('copy')} max={MAX_CAPTION[publication.network]} placeholder="Este canal todavía no tiene texto" guardado={guardado} onSave={() => drafts.save('copy')} />
      {left('copy')}
      {children}
      <Campo kind="corto" label={LABEL.first_comment} value={publication.first_comment} borrador={drafts.of('first_comment')} placeholder="Sin comentario" guardado={guardado} onSave={() => drafts.save('first_comment')} />
      {left('first_comment')}
    </>
  );
}

type PendienteProps = { label: string; text: string; current: string; onReapply?: () => void; onDiscard: () => void };

/** Un borrador que no se guardó porque el canal cambió: se compara, se copia, se guarda sobre lo de ahora o se descarta. */
function Pendiente({ label, text, current, onReapply, onDiscard }: PendienteProps) {
  const [comparing, setComparing] = useState(false);
  const [copied, setCopied] = useState('');
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied('Copiado'), () => setCopied('No se pudo copiar. Compáralo y selecciónalo.'));
  // Al decidir desaparecen estos botones: el foco se queda en el panel, para seguir con el teclado.
  const decide = (what: () => void) => ({ currentTarget }: MouseEvent<HTMLElement>) => {
    currentTarget.closest<HTMLElement>('dialog')?.focus({ preventScroll: true });
    what();
  };
  return (
    <section className="sq-pendiente" aria-label={`Tu borrador: ${label}`}>
      <Mensaje tone="advertencia">
        {onReapply ? 'Este canal cambió mientras escribías. Lo tuyo sigue aquí, sin guardar.' : `Lo que escribías en «${label}» no se guardó, y ahora ese texto no se puede cambiar.`}
      </Mensaje>
      {comparing && <Comparacion before={current} after={text} />}
      <div className="sq-pendiente-acciones">
        {onReapply && <Boton onClick={decide(onReapply)}>Guardar lo mío</Boton>}
        <Boton aria-expanded={comparing} onClick={() => setComparing(!comparing)}>Comparar con lo actual</Boton>
        <Boton onClick={copy}>Copiar lo mío</Boton>
        <Boton tone="destructivo" onClick={decide(onDiscard)}>Descartar lo mío</Boton>
      </div>
      <span role="status" className="nota">{copied}</span>
    </section>
  );
}
