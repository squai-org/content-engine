/**
 * Lo que cuenta la tarjeta de un cambio de archivos: lo que se reconoce de un vistazo (los colores, la tipografía, la frase
 * nueva) y a quién alcanza. El texto exacto va aparte, para quien lo quiera leer antes de confirmar.
 */
import { ATTENDANTS } from './attendants.ts';
import { tokensOf } from './brand.ts';
import type { ChangedText, ChangeRow, ColorChange, FilesChange } from './domain.ts';
import { type File, MANIFEST } from './workspace.ts';

type Fragment = ChangedText['fragments'][number];
/** Un archivo que cambia. `back`: a qué versión vuelve; `about`: para qué sirve, si eso dice más que su texto; `facts`: lo que se lee junto a su texto. */
export type Changed = File & { title: string; fate: 'cambia' | 'nuevo' | 'retirado' | 'borrado'; back?: string; about?: string; facts?: string[]; fragments: Fragment[] };

const listed = (all: string[]) => new Intl.ListFormat('es').format(all);
const counted = (count: number, one: string, many: string) => (count === 1 ? one : `${count} ${many}`);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Dónde se usan los colores y la tipografía de cada documento de la marca. */
const TOKENS: Record<string, string> = { 'templates/tokens.css': 'imágenes', 'bases/DESIGN.md': 'video' };
const placeOf = ({ kind, name }: File) => TOKENS[`${kind}/${name}`];

/** Los campos del encabezado de un agente o de una skill, como los dice una persona. */
const SETTINGS: Record<string, string> = {
  description: 'Descripción', model: 'Modelo', effort: 'Esfuerzo', maxTurns: 'Máximo de turnos', maxMinutes: 'Máximo de minutos',
  maxBudgetUsd: 'Tope de gasto en USD', enabled: 'Activo', skills: 'Skills', tools: 'Herramientas',
};
const DEFINITIONS: File['kind'][] = ['agents', 'especialistas', 'skills'];
/** Lo que no está escrito para leerse: su texto solo se ve al abrir los cambios. */
const isCode = ({ kind, name }: File) => kind === 'templates' || kind === 'componentes' || (kind === 'manifiesto' && name === MANIFEST);

const NEW: Partial<Record<File['kind'], string>> = { templates: 'Plantilla nueva', componentes: 'Componente nuevo', memoria: 'Nota nueva', skills: 'Skill nueva' };

/** Cuántos colores se nombran. */
const NAMED = 8;
/** Cuánto se lee de un documento. */
const EXCERPT = 160;

function cut(text: string): string {
  return text.length > EXCERPT ? `${text.slice(0, EXCERPT).replace(/\s+\S*$/, '')}…` : text;
}

const setting = (text: string, key: string) => new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(text)?.[1].replace(/^(["'])(.*)\1$/, '$2');

/** La primera frase de un fragmento, sin las marcas de Markdown. Un título solo cuenta si no hay nada más. */
function plain(text: string): string {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => /[\p{L}\d]/u.test(line));
  const line = lines.find((each) => !each.startsWith('#')) ?? lines[0] ?? '';
  return line
    .replace(/^(?:#+|>|[-*+]|\d+[.)])\s+/, '')
    .replace(/^\[[ x]\]\s+/i, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\||\|$/g, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s*\|\s*/g, ' · ')
    .trim();
}

/** Qué dice ahora un documento donde cambió, o qué deja de decir. */
function excerpt(file: Changed): string {
  for (const [before, after] of file.fragments) {
    const key = (DEFINITIONS.includes(file.kind) && /^(\w+):\s/.exec(after)?.[1]) || '';
    if (Object.hasOwn(SETTINGS, key)) {
      const [old, value] = [setting(before, key), setting(after, key) ?? ''];
      return cut(key === 'description' || !old ? `${SETTINGS[key]}: ${value}` : `${SETTINGS[key]}: de ${old} a ${value}`);
    }
    const said = plain(after);
    if (said) return cut(said);
    const gone = plain(before);
    if (gone) return cut(`Se quita: ${gone}`);
  }
  return '';
}

function changesIn(fragments: Fragment[]): string {
  if (!fragments.length) return 'Solo cambian espacios o líneas en blanco';
  if (fragments.every(([before]) => !before)) return 'Se añade texto';
  if (fragments.every(([, after]) => !after)) return 'Se quita texto';
  return counted(fragments.length, '1 cambio', 'cambios');
}

/** Lo que cambia en los colores y la tipografía; null si el cambio no los toca. */
function tokenRow(file: Changed): (Omit<ChangeRow, 'headline'> & { what: string; places: string[] }) | null {
  const [before, after] = ([0, 1] as const).map((side) => tokensOf(file.fragments.map((pair) => pair[side]).join('\n')));
  const names = (side: 'colors' | 'fonts') => [...new Set([...after[side].keys(), ...before[side].keys()])];
  const colors = names('colors')
    .map((name): ColorChange => ({ name, before: before.colors.get(name) ?? null, value: after.colors.get(name) ?? null }))
    .filter((color) => color.before !== color.value);
  const fonts = names('fonts').filter((name) => before.fonts.get(name) !== after.fonts.get(name));
  if (!colors.length && !fonts.length) return null;
  const added = colors.filter((color) => color.before === null);
  const removed = colors.filter((color) => color.value === null);
  const changed = colors.length - added.length - removed.length;
  const families = [...new Set(fonts.flatMap((name) => after.fonts.get(name) ?? []))];
  const rest = Math.max(before.rest, after.rest);
  const what = listed([
    ...(added.length ? [counted(added.length, '1 color nuevo', 'colores nuevos')] : []),
    ...(changed ? [counted(changed, '1 color cambia', 'colores cambian')] : []),
    ...(removed.length ? [counted(removed.length, '1 color se quita', 'colores se quitan')] : []),
    ...(families.length ? [`tipografía ${listed(families)}`] : fonts.length ? ['se quita una tipografía'] : []),
    ...(rest ? [counted(rest, '1 ajuste más', 'ajustes más')] : []),
  ]);
  // Los que cambian se dicen junto a su color de antes y el de ahora.
  const said = [...added, ...removed].map(({ name }) => name);
  const line = said.length > NAMED ? `${said.slice(0, NAMED).join(', ')} y ${said.length - NAMED} más` : listed(said);
  return { title: file.title, kind: file.kind, colors, font: families[0] ?? null, line, what, places: [placeOf(file)] };
}

/** Lo que se ve igual en dos documentos de la marca, aunque cada uno llame a su manera al mismo color. */
const sameLook = ({ colors, font, what }: { colors: ColorChange[]; font: string | null; what: string }) =>
  JSON.stringify([colors.map(({ before, value }) => [before, value]), font, what]);

/** Una fila por archivo. Los documentos de la marca que cambian en lo mismo van en una sola. */
function rowsOf(files: Changed[]): ChangeRow[] {
  const looks = new Map<string, NonNullable<ReturnType<typeof tokenRow>> & { back: string }>();
  const rows = files.map((file): (() => ChangeRow) | null => {
    const { title, kind, fate, back = '', about, fragments } = file;
    const tokens = placeOf(file) && fate !== 'retirado' ? tokenRow(file) : null;
    if (tokens) {
      const key = `${back ? title : ''}${sameLook(tokens)}`;
      const seen = looks.get(key);
      if (seen) {
        seen.title = listed([seen.title, title]);
        seen.places.push(...tokens.places);
        return null;
      }
      const look = { ...tokens, back };
      looks.set(key, look);
      return () => {
        const { what, places, back: version, ...row } = look;
        const headline = capital(`${what} en ${listed(places)}`);
        return version ? { ...row, headline: version, line: headline } : { ...row, headline };
      };
    }
    const headline = fate === 'retirado' ? 'Deja de usarse' : fate === 'borrado' ? 'Se borra' : back || (fate === 'nuevo' ? NEW[kind] ?? 'Documento nuevo' : about === undefined ? changesIn(fragments) : 'Versión nueva');
    const line = fate === 'retirado'
      ? 'Se conserva en el historial y se puede recuperar.'
      : about ?? (kind === 'manifiesto' && file.name !== ATTENDANTS ? 'Cambia qué documentos recibe cada agente.' : isCode(file) ? '' : excerpt(file));
    return () => ({ title, kind, colors: [], font: null, headline, line });
  });
  return rows.flatMap((row) => (row ? [row()] : []));
}

/** La tarjeta de un cambio. `notes`: a quién alcanza, en corto; `about`: lo mismo, completo, junto al texto exacto. */
export function changeCard(files: Changed[], notes: string[], about: string[]): FilesChange {
  return {
    rows: rowsOf(files),
    notes,
    about,
    texts: files.flatMap(({ title, facts = [], fragments }) => (facts.length || fragments.length ? [{ title, facts, fragments }] : [])),
  };
}

/** De qué habla el título si el cambio es solo de los colores o la tipografía de la marca; null si hay algo más. */
export function brandSubject({ rows }: FilesChange): string | null {
  if (rows.length !== 1) return null;
  const [{ colors, font }] = rows;
  return colors.length && font ? 'los colores y la tipografía' : colors.length ? 'los colores' : font ? 'la tipografía' : null;
}
