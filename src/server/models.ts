/**
 * Elegir modelo y esfuerzo para una respuesta: solo de lo que ofrece el adaptador instalado, y solo si sirve para lo que se
 * va a pedir. No sabe de Claude Code ni del chat, así que vale para cualquier agente al que se le quiera cambiar el modelo.
 */
import { type Adapter, InputError, type Medium, type ModelCapabilities, type OfferedModel, type TurnChoice } from './domain.ts';

/** Lo que tiene que admitir el modelo para una respuesta. */
export type Needs = Partial<ModelCapabilities>;

const MEDIA: Record<Medium, string> = { imagen: 'imágenes', pdf: 'archivos PDF' };
const NEEDS = { tools: 'usar herramientas', structured: 'responder con la estructura que pide la app', session: 'continuar una conversación' } as const;

function lacks({ can }: OfferedModel, { media = [], ...needs }: Needs): string | null {
  const missing = (Object.keys(NEEDS) as (keyof typeof NEEDS)[]).find((need) => needs[need] && !can[need]);
  if (missing) return `no puede ${NEEDS[missing]}`;
  const unread = media.filter((medium) => !can.media.includes(medium));
  return unread.length ? `no recibe ${unread.map((medium) => MEDIA[medium]).join(' ni ')}` : null;
}

/** Lo que se eligió, comprobado contra lo que hay instalado; null si no se eligió nada. No admite ningún otro dato. */
export function checkChoice({ models }: Adapter, value: unknown, needs: Needs = {}): { choice: TurnChoice; offered: OfferedModel } | null {
  if (value === undefined || value === null) return null;
  const { model, effort, ...rest } = (typeof value === 'object' ? value : {}) as Record<string, unknown>;
  if (typeof model !== 'string' || typeof effort !== 'string' || Object.keys(rest).length) throw new InputError('Elige un modelo y un esfuerzo de la lista.');
  const offered = models.find(({ id }) => id === model);
  if (!offered) throw new InputError('Ese modelo no está disponible en esta instalación. Elige otro o usa el predeterminado.');
  if (!offered.efforts.includes(effort)) throw new InputError(`${offered.name} no admite ese esfuerzo.`);
  const lack = lacks(offered, needs);
  if (lack) throw new InputError(`${offered.name} ${lack}. Elige otro modelo o usa el predeterminado.`);
  return { choice: { model, effort, name: offered.name }, offered };
}

/** Los modelos que sirven para eso. */
export const modelsFor = ({ models }: Adapter, needs: Needs): OfferedModel[] => models.filter((offered) => !lacks(offered, needs));

/** Un modelo sin su fecha de publicación ni el sufijo de contexto: `claude-x-1-20260101[1m]` es `claude-x-1`. */
const plain = (model: string) => model.replace(/\[\w+\]$/, '').replace(/-\d{8}$/, '');
export const sameModel = (a: string, b: string): boolean => plain(a) === plain(b);

/** Si lo que informó el proveedor no es lo que se pidió. Un alias que no está en la lista no se puede juzgar. */
export function isSubstitute({ models }: Adapter, requested: string, effective: string): boolean {
  const expected = models.find(({ id }) => id === requested)?.resolves ?? (requested.startsWith('claude-') ? [requested] : null);
  return expected !== null && !expected.some((model) => sameModel(model, effective));
}
