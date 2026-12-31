/**
 * El encargo que escribe los textos que le faltan a un destino de un archivo terminado. Cómo se escribe lo dicen las
 * bases y las skills del perfil de esa cuenta. Lo que ya dio la persona no se toca.
 */
import { where } from './channels.ts';
import { keep } from './copy-review.ts';
import { contextBrief, finishedPieceBrief, itemBrief } from './agents.ts';
import type { AssignmentKind } from './assignments.ts';
import { InputError, type TextField } from './domain.ts';
import { isWaiting, TEXT_FIELDS, textNames } from './final-files.ts';
import { lookAt } from './final-file-look.ts';
import { section } from './ideas.ts';
import * as lifecycle from './lifecycle.ts';
import { CORRECTION_SCHEMA, usedOf, write } from './texts.ts';

const NOT_ASKED: Record<TextField, (current: string) => string> = {
  copy: (current) => (current ? `El copy ya lo dio la persona y no cambia. Devuélvelo igual en \`copy\`:\n${current}` : 'La persona pidió que saliera sin copy. Devuelve en `copy` el mismo texto del primer comentario: no se usa.'),
  first_comment: (current) => (current ? `El primer comentario ya lo dio la persona y no cambia:\n${current}` : 'No lleva primer comentario: no lo escribas ni lo menciones en el copy.'),
};

export const copyDeArchivo: AssignmentKind = {
  agent: 'productor',
  async run(run, { id, brief, refs, target }, materials, opened) {
    const { ctx } = run;
    if (!target?.fields) throw new InputError('Falta qué texto se escribe.');
    const { item_id, profile_id, network, fields } = target;
    const here = () => {
      const item = ctx.store.getItem(item_id);
      const publication = ctx.store.listPublications(item_id).find((entry) => entry.profile_id === profile_id && entry.network === network);
      if (!item?.final_file || !publication) throw new InputError('Ese destino ya no espera un texto.');
      return { item, publication, file: item.final_file };
    };
    const { item, publication } = here();
    const seen = await lookAt(ctx, item, target);
    const guest = profile_id !== item.profile_id;
    // Lo de la cuenta de otro perfil no llega a nadie más (ADR 0007).
    const others = ctx.store.listPublications(item_id).filter((entry) => entry.profile_id === item.profile_id && (guest || entry.network !== network) && entry.copy.trim());
    const written = await write(run, target, item, guest ? [] : refs, materials, CORRECTION_SCHEMA, contextBrief(ctx, this.agent, item, profile_id, network === 'linkedin' ? 'texto' : item.format, 'abrir'), [
      `Escribe ${textNames(fields)} con que este archivo, ya terminado, sale en ${where(ctx, target)}. El archivo no cambia.`,
      guest ? finishedPieceBrief(item, null, []) : section('Pieza', itemBrief(item)),
      section('Qué pide la persona', brief),
      ...TEXT_FIELDS.filter((field) => !fields.includes(field)).map((field) => NOT_ASKED[field](publication[field])),
      others.length ? section('Textos de los otros destinos', `Son de otras cuentas: no los copies.\n${others.map((entry) => JSON.stringify({ red: entry.network, copy: entry.copy })).join('\n')}`) : '',
      seen.brief,
    ], seen.media);
    if ('question' in written) return written;
    if (fields.includes('first_comment') && !written.text.first_comment) throw new InputError('El agente no escribió el primer comentario. Reinténtalo.');
    return {
      note: written.note,
      used: guest ? [] : [...usedOf(opened), ...written.sources],
      create: () => {
        const now = here();
        if (now.item.assets[0] !== item.assets[0]) throw new InputError('El archivo cambió mientras se escribía el texto. Reinténtalo.');
        // Lo que la persona escribió entretanto es lo que vale: lo del agente queda como otra versión.
        const open = fields.filter((field) => isWaiting(now.file, now.publication, field));
        const { copy, first_comment } = now.publication;
        const text = open.length
          ? { copy: open.includes('copy') ? written.text.copy : copy, first_comment: open.includes('first_comment') ? written.text.first_comment : first_comment }
          : { copy: fields.includes('copy') ? written.text.copy : copy, first_comment: fields.includes('first_comment') ? written.text.first_comment : first_comment };
        const saved = lifecycle.writeCopy(ctx, item_id, target, text, { author: 'agente', request: brief, assignment_id: id, figures: written.text.figures }, open.length > 0);
        keep(ctx, item_id, target, written.judgement);
        return saved;
      },
    };
  },
};
