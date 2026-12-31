/**
 * Lo que se hace con una skill ya instalada: actualizarla, desactivarla, activarla o volver a una de sus versiones. Es una
 * sola acción: la skill queda con otros archivos, o sin ninguno, y la persona ve antes qué cambia y para quién (ADR-0040).
 */
import { createHash } from 'node:crypto';
import type { Context } from './context.ts';
import { InputError, type SkillContents } from './domain.ts';
import { fragments } from './file-changes.ts';
import { type Installed, lastOf, requireInstalled, revisionOf, type SkillChange, type SkillFiles, type SkillVersion } from './installed-skills.ts';
import * as lifecycle from './lifecycle.ts';
import type { ActionKind } from './proposals.ts';
import { attempt, profileName, type Received, requireFree } from './skill-install.ts';
import { agentDefinition, frontmatterText, MANIFEST, parseManifest } from './workspace.ts';

export const SKILL_ACTIONS = ['activar', 'desactivar', 'restaurar'] as const;
type Action = (typeof SKILL_ACTIONS)[number] | 'actualizar';
const CHANGES: Record<Action, SkillChange> = { actualizar: 'actualizada', activar: 'activada', desactivar: 'desactivada', restaurar: 'restaurada' };

/** `scope`: el perfil donde está instalada, o null si es de todos. `files`: con qué queda; null si se desactiva. `from`: la versión con la que se compara. */
export type Payload = { profile: string; scope: string | null; name: string; action: Action; files: SkillFiles | null; origin: string; from: number };

type Differences = { added: string[]; removed: string[]; altered: string[]; text: [before: string, after: string][] };

function differences(before: SkillFiles, after: SkillFiles): Differences {
  const [old, next] = [before, after].map((files) => new Map(files.map(({ path, text }) => [path, text])));
  const [main, ...rest] = after;
  return {
    added: rest.filter(({ path }) => !old.has(path)).map(({ path }) => path),
    removed: before.filter(({ path }) => !next.has(path)).map(({ path }) => path),
    altered: rest.filter(({ path, text }) => old.has(path) && old.get(path) !== text).map(({ path }) => path),
    text: fragments(old.get(main.path) ?? '', main.text),
  };
}

/** Cuánto de un fragmento se lee en la tarjeta sin abrirlo. */
const SHORT_CHARS = 160;

/** La primera línea de un fragmento, con puntos suspensivos si sigue. */
function shortened(fragment: string): string {
  const [line] = fragment.trim().split('\n');
  const start = line.length > SHORT_CHARS ? line.slice(0, SHORT_CHARS).replace(/\s+\S*$/, '') : line;
  return start === fragment.trim() ? start : `${start}…`;
}

/** Cuántos fragmentos del SKILL.md se leen en la tarjeta sin abrirla. */
const SHOWN = 2;

function differencesText({ added, removed, altered, text }: Differences, short: boolean): string[] {
  const said = (value: string) => (short ? shortened(value) : value);
  const shown = short ? text.slice(0, SHOWN) : text;
  const more = text.length - shown.length;
  const lines = [
    ...shown.flatMap(([before, after]) => (before ? [`Antes: ${said(before)}`, after ? `Después: ${said(after)}` : 'Se quita.'] : after ? [`Se añade: ${said(after)}`] : [])),
    ...(more ? [`Hay ${more === 1 ? 'otro cambio' : `otros ${more} cambios`} en el SKILL.md.`] : []),
    ...(added.length ? [`Archivos nuevos: ${added.join(', ')}`] : []),
    ...(altered.length ? [`Archivos que cambian: ${altered.join(', ')}`] : []),
    ...(removed.length ? [`Archivos que se quitan: ${removed.join(', ')}`] : []),
  ];
  return lines.length ? lines : ['Trae los mismos archivos.'];
}

/** Quién la nombra en sus instrucciones: al desactivarla se queda sin ella. */
function namedBy(ctx: Context, profile: string, name: string): string[] {
  const files = ctx.workspace.files(profile);
  const manifest = Object.values(parseManifest(files.read('manifiesto', MANIFEST) ?? '')).some((section) => Object.values(section).flat().includes(name));
  const specialists = files.list('especialistas').filter((file) => agentDefinition(files.read('especialistas', file) ?? '').skills.includes(name));
  return [...(manifest ? ['el manifiesto de contexto'] : []), ...specialists.map((file) => `el especialista «${file.replace(/\.md$/, '')}»`)];
}

const spokenList = new Intl.ListFormat('es');

/** Con qué archivos y de qué origen quedaría la skill, comprobando que de verdad cambie. */
function resulting({ name, versions, active }: Installed, action: Action, asked: number, received: Received | undefined): Pick<Payload, 'files' | 'origin'> & { like?: number } {
  const used = versions.findLast(({ files }) => files);
  if (action === 'actualizar') {
    if (!received) throw new InputError('Falta el paquete con la versión nueva.');
    const { paquete, origen } = received;
    if (revisionOf(paquete.files) === used?.revision) throw new InputError(`Ese paquete es igual a la versión ${used.number} de «${name}», ${active ? 'la que está en uso' : 'que está desactivada: se activa sin instalarla otra vez'}.`, 409);
    return { files: paquete.files, origin: origen };
  }
  if (action === 'desactivar') {
    if (!active) throw new InputError(`La skill «${name}» ya está desactivada.`, 409);
    return { files: null, origin: active.origin };
  }
  if (action === 'activar' && active) throw new InputError(`La skill «${name}» ya está activa, en la versión ${active.number}.`, 409);
  const saved = versions.filter(({ files }) => files);
  const chosen = asked
    ? saved.find(({ number }) => number === asked)
    : active ? saved.findLast(({ revision }) => revision !== active.revision) : used;
  if (!chosen) {
    throw new InputError(asked ? `«${name}» no guarda la versión ${asked}. Guarda ${spokenList.format(saved.map(({ number }) => String(number)))}.` : `«${name}» no tiene una versión anterior distinta.`, 404);
  }
  if (active && chosen.revision === active.revision) throw new InputError(`«${name}» ya está como en la versión ${chosen.number}.`, 409);
  return { files: chosen.files, origin: chosen.origin, like: chosen.number };
}

const TITLES: Record<Action, (skill: string, like?: number) => string> = {
  actualizar: (skill) => `Actualizar la ${skill}`,
  activar: (skill) => `Activar la ${skill}`,
  desactivar: (skill) => `Desactivar la ${skill}`,
  restaurar: (skill, like) => `Volver a la versión ${like} de la ${skill}`,
};
const CONFIRM: Record<Action, string> = { actualizar: 'Actualizar', activar: 'Activar', desactivar: 'Desactivar', restaurar: 'Usar esta versión' };

export const changeSkill: ActionKind<Payload> = {
  prepare(ctx, profile, { skill, accion, version, recibido }) {
    const action = accion as Action;
    if (!(action in CHANGES)) throw new InputError(`La acción va entre ${SKILL_ACTIONS.join(', ')}.`);
    const found = requireInstalled(ctx, profile, skill);
    const { name, scope, versions, active } = found;
    const { files, origin, like } = resulting(found, action, Number(version) || 0, recibido as Received | undefined);
    // Mientras estuvo desactivada, otra pudo tomar su nombre.
    if (files && !active) requireFree(ctx, scope, name);
    const used = versions.findLast((each) => each.files) as SkillVersion;
    const number = lastOf(versions).number + 1;
    const who = profileName(ctx, profile);
    const named = files ? [] : namedBy(ctx, profile, name);
    const detail = (short: boolean) => [
      `${scope ? `Solo afecta a ${who}.` : `Afecta a todos los perfiles, no solo a ${who}.`} Rige desde el siguiente encargo.`,
      'Las piezas en curso y las aprobadas conservan la que tenían.',
      ...(files
        ? [
            ...(short ? [] : [`Qué hace: ${frontmatterText(files[0].text, 'description')}`]),
            `Versión: ${active ? active.number : 'desactivada'} → ${number}${like ? `, igual a la ${like}` : ''}`,
            `Revisión: ${used.revision} → ${revisionOf(files)}`,
            `Origen: ${origin}`,
            ...(origin !== used.origin ? [`Antes venía de: ${used.origin}`] : []),
            ...(action === 'actualizar' && used.edited ? [`Su texto se cambió en la app: esos cambios no están en la nueva y quedan en la versión ${used.number}.`] : []),
            ...differencesText(differences(used.files as SkillFiles, files), short),
            ...(action === 'actualizar' && !short ? ['No trae código ni pide permisos.'] : []),
          ]
        : [
            `Deja de usarse la versión ${used.number}. Se conserva, con las anteriores, para volver a activarla.`,
            `Origen: ${origin}`,
            ...(named.length ? [`La nombran en sus instrucciones: ${spokenList.format(named)}.`] : []),
          ]),
    ].join('\n');
    return {
      payload: { profile, scope, name, action, files, origin, from: used.number },
      target: `skill:${name}`,
      summary: {
        title: TITLES[action](`skill «${name}» ${scope ? `de ${who}` : 'para todos los perfiles'}`, like),
        detail: detail(false),
        short: detail(true),
        confirm: scope ? CONFIRM[action] : `${CONFIRM[action]} para todos`,
        ...(files && { skill: { name } }),
      },
    };
  },
  version(ctx, _profile, { scope, name }) {
    const files = ctx.workspace.files(scope);
    const versions = files.skillVersions(name);
    if (!versions.length) return null;
    return createHash('sha256').update(JSON.stringify([lastOf(versions).number, files.read('skills', name)])).digest('hex').slice(0, 12);
  },
  run(ctx, { scope, name, action, files, origin }) {
    const at = ctx.workspace.files(scope);
    const before = lastOf(at.skillVersions(name));
    if (files && !before.files) requireFree(ctx, scope, name);
    lifecycle.keepInputs(ctx, scope);
    const still = before.files ? `sigue en uso la versión ${before.number}` : 'sigue desactivada';
    const { number, revision } = attempt(ctx, `No se pudo cambiar la skill «${name}», y ${still}`, () => at.changeSkill(name, CHANGES[action], files, origin));
    const skill = `La skill «${name}» ${scope ? `de ${profileName(ctx, scope)}` : 'de todos los perfiles'}`;
    return files
      ? `${skill} quedó en la versión ${number}. Se usa desde el siguiente encargo.\nVersión en uso: ${number} (revisión ${revision})\nOrigen: ${origin}`
      : `${skill} quedó desactivada. Los agentes dejan de recibirla desde el siguiente encargo.\nÚltima versión en uso: ${before.number}`;
  },
};

/** Los archivos con que quedaría la skill y, de los que cambian, cómo están en la versión con la que se compara. */
export function comparedFiles(ctx: Context, { scope, name, files, from }: Payload): SkillContents['files'] {
  const before = ctx.workspace.files(scope).skillVersions(name).find(({ number }) => number === from)?.files ?? null;
  const now = files ?? [];
  if (!before) return now;
  const old = new Map(before.map(({ path, text }) => [path, text]));
  const kept = new Set(now.map(({ path }) => path));
  return [
    ...now.map((file) => ({ ...file, before: old.get(file.path) ?? null })),
    ...before.filter(({ path }) => !kept.has(path)).map(({ path, text }) => ({ path, text: null, before: text })),
  ];
}
