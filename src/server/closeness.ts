import { withoutAccents } from './domain.ts';

/** Las palabras con contenido de un texto, sin tildes ni mayúsculas. */
const words = (text: string) => new Set(withoutAccents(text).toLowerCase().match(/\p{L}{4,}/gu) ?? []);
const clean = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** Cuántas de sus palabras con contenido comparten dos textos, de 0 a 1. */
export function closeness(a: string, b: string): number {
  const left = words(a);
  const right = words(b);
  if (!left.size || !right.size) return clean(a) === clean(b) ? 1 : 0;
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared / (left.size + right.size - shared);
}

/** Desde aquí, dos textos dicen lo mismo. */
export const SAME = 0.6;

/** Dos textos dicen lo mismo si comparten la mayoría de sus palabras con contenido. */
export const similar = (a: string, b: string) => closeness(a, b) >= SAME;
