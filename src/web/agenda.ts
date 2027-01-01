/**
 * Los días del Calendario. Una celda es una fecha sin zona: un Date a medianoche local cuyo año, mes y día son los de la
 * celda. Las piezas se ubican por la fecha que marca su hora en la zona del servidor.
 */
import { dateFormat, DAY_MS, localClock } from '../server/domain.ts';

export type Mode = 'mes' | 'semana';
type Dated = { scheduled_at: string | null };

/** La clave de una celda (YYYY-MM-DD). */
export function dayKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** La celda de un día civil (YYYY-MM-DD). */
export function cell(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}

/** Hoy en la zona del servidor, como celda. */
export const today = (timezone: string): Date => cell(localClock(new Date(), timezone).date);

const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const startOfWeek = (date: Date) => addDays(date, -((date.getDay() + 6) % 7));

/** La semana del día, o las semanas enteras que cubren su mes. */
export function daysOf(mode: Mode, cursor: Date): Date[] {
  if (mode === 'semana') return Array.from({ length: 7 }, (_, index) => addDays(startOfWeek(cursor), index));
  const start = startOfWeek(new Date(cursor.getFullYear(), cursor.getMonth(), 1));
  const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
  const weeks = Math.ceil((Math.round((last.getTime() - start.getTime()) / DAY_MS) + 1) / 7);
  return Array.from({ length: weeks * 7 }, (_, index) => addDays(start, index));
}

/** El mes o la semana que sigue (1) o que va antes (-1). */
export const step = (mode: Mode, cursor: Date, by: 1 | -1): Date =>
  mode === 'mes' ? new Date(cursor.getFullYear(), cursor.getMonth() + by, 1) : addDays(cursor, by * 7);

const part = (date: Date, options: Intl.DateTimeFormatOptions) =>
  dateFormat('es', { ...options, timeZone: 'UTC' }).format(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** «Enero 2027», o «29 mar a 4 abr 2027». Corto, la semana va sin el año. */
export function titleOf(mode: Mode, cursor: Date, short = false): string {
  if (mode === 'mes') return `${capital(part(cursor, { month: 'long' }))} ${cursor.getFullYear()}`;
  const start = startOfWeek(cursor);
  const end = addDays(start, 6);
  const month = start.getMonth() === end.getMonth() ? '' : ` ${part(start, { month: 'short' })}`;
  const year = short || start.getFullYear() === end.getFullYear() ? '' : ` ${start.getFullYear()}`;
  return `${start.getDate()}${month}${year} a ${end.getDate()} ${part(end, { month: 'short' })}${short ? '' : ` ${end.getFullYear()}`}`;
}

/** «jueves 7 de enero». */
export const spokenDay = (date: Date): string => `${part(date, { weekday: 'long' })} ${part(date, { day: 'numeric', month: 'long' })}`;

/** Las piezas con fecha por su día en `timezone`, cada día por orden de salida. */
export function byDay<Item extends Dated>(items: Item[], timezone: string): Map<string, Item[]> {
  const days = new Map<string, Item[]>();
  const dated = items.flatMap((item) => (item.scheduled_at ? [{ item, at: item.scheduled_at }] : []));
  for (const { item, at } of dated.sort((a, b) => a.at.localeCompare(b.at))) {
    const key = localClock(new Date(at), timezone).date;
    days.set(key, [...(days.get(key) ?? []), item]);
  }
  return days;
}

/** Lo de un día, con sus huecos libres entre las piezas. */
export function inOrder<Item extends Dated>(items: Item[], free: string[]): { at: string; item?: Item }[] {
  return [...items.map((item) => ({ at: item.scheduled_at ?? '', item })), ...free.map((at) => ({ at }))].sort((a, b) => a.at.localeCompare(b.at));
}
