import type { Hono } from 'hono';
import { ATTENDANTS } from '../attendants.ts';
import * as brand from '../brand.ts';
import type { Context } from '../context.ts';
import {
  BRAND_SKILLS,
  BRAND_SOURCES,
  type BrandSkill,
  type BrandSource,
  isBrandFile,
  type LibraryEntry,
  type LibraryScope,
  type LibrarySection,
  type ProfileIdentity,
  resourceKey,
  spokenRhythm,
} from '../domain.ts';
import { provenance, reach, stillPromoted } from '../learnings.ts';
import { noteDetail, readNote } from '../memory-notes.ts';
import { sheetOf } from '../plantillas.ts';
import { type Shelf, textOf } from '../resource-search.ts';
import * as routines from '../routines.ts';
import * as sounds from '../sounds.ts';
import type { Kind } from '../workspace.ts';
import { existingProfile, profileOfRoute } from './request.ts';

/** Los documentos de un perfil que la Biblioteca nombra; cualquier otra base es un recurso con su nombre. */
const BASES: Record<string, [LibrarySection, string]> = {
  ...Object.fromEntries(
    Object.entries(BRAND_SOURCES).filter(([, { kind }]) => kind === 'bases').map(([name, { title }]): [string, [LibrarySection, string]] => [name, ['marca', title]]),
  ),
  'estrategia.md': ['recursos', 'Estrategia'],
  'icp.md': ['recursos', 'Cliente ideal'],
  'research.md': ['recursos', 'Research'],
  'aprendizajes.md': ['memoria', 'Aprendizajes del perfil'],
};

/** Los demás documentos en texto, con lo que son. Los de un perfil no existen en General. */
const DOCUMENTS: [Kind, string, 'perfil' | 'todos'][] = [
  ['servicios', 'Ficha de servicio', 'perfil'],
  ['research', 'Research semanal', 'perfil'],
  ['informes', 'Informe', 'perfil'],
  ['redes', 'Reglas de la red', 'todos'],
  ['componentes', 'Componente', 'todos'],
  ['especialistas', 'Especialista', 'perfil'],
];

/** Si es de los documentos con que trabaja todo perfil, y no uno que se agregó. */
export const isOwnBase = (kind: Kind, name: string) => kind === 'bases' && Object.hasOwn(BASES, name);

/** Cómo se llama un archivo de cada tipo en una frase; uno sin nombre propio usa el de su carpeta. */
const KIND_LABEL: Partial<Record<Kind, string>> = {
  ...Object.fromEntries(DOCUMENTS),
  bases: 'Documento', templates: 'Plantilla', skills: 'Skill', agents: 'Agente', memoria: 'Nota de memoria',
};

/** El nombre de un archivo para la persona: «Guía de voz y tono», «Ficha de servicio squai-pro». */
export function fileTitle(kind: Kind, name: string): string {
  if (kind === 'manifiesto' && name === ATTENDANTS) return 'Quién atiende cada encargo';
  if (kind === 'manifiesto') return 'Manifiesto de contexto';
  if (isBrandFile(kind, name)) return BRAND_SOURCES[name as BrandSource].title;
  return (kind === 'bases' && BASES[name]?.[1]) || `${KIND_LABEL[kind] ?? kind} ${bare(name)}`;
}

const description = (content: string) => /^description:\s*(.+)$/m.exec(content)?.[1].trim() ?? '';
/** La descripción de un componente: el comentario de su cabecera. */
export const aboutComponent = (content: string) => /<!--([\s\S]*?)-->/.exec(content)?.[1].trim() ?? '';
const bare = (name: string) => name.replace(/\.(md|html)$/, '');

/** Lo que ve `profile` en la Biblioteca (sin él, General), con la vista en la que está cada cosa. */
export function entries(ctx: Context, profile: ProfileIdentity | null): LibraryEntry[] {
  const { workspace, store } = ctx;
  const files = workspace.files(profile?.id ?? null);
  const list: LibraryEntry[] = [];
  const add = (
    section: LibrarySection,
    id: string,
    title: string,
    owner: LibraryScope,
    open: LibraryEntry['open'],
    detail = '',
    search = '',
  ) => list.push({ section, id: `${section}:${id}`, title, owner, open, detail, ...(search && { search }) });
  const file = (section: LibrarySection, kind: Kind, name: string, title: string, detail = '') =>
    add(section, `${kind}/${name}`, title, files.scope(kind, name), { type: 'file', kind, name }, detail);

  if (profile) {
    for (const [skill, title] of Object.entries(BRAND_SKILLS)) {
      add('marca', `skill/${skill}`, title, 'perfil', { type: 'brand', skill: skill as BrandSkill }, 'Skill de marca');
    }
    // En el orden de BASES (identidad y voz antes que las guías de video); las demás, al final.
    const order = Object.keys(BASES);
    const position = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length);
    const bases = files.list('bases').filter((name) => files.read('bases', name)?.trim()).sort((a, b) => position(a) - position(b));
    for (const name of bases) {
      const [section, title] = BASES[name] ?? ['recursos', bare(name)];
      file(section, 'bases', name, title);
    }
    if (files.read('templates', 'tokens.css')?.trim()) file('marca', 'templates', 'tokens.css', BRAND_SOURCES['tokens.css'].title);
    // La estrategia se localiza siempre: sin ella, la entrada dice cómo pedirla.
    if (!bases.includes('estrategia.md')) add('recursos', 'bases/estrategia.md', 'Estrategia', 'perfil', null, 'Todavía no existe');
    for (const name of files.list('templates').filter((name) => name.endsWith('.html'))) {
      const { name: label, context } = sheetOf(bare(name), files.read('templates', name) ?? '');
      add('marca', `templates/${name}`, label, 'perfil', { type: 'template', name, context }, context || 'Template');
    }
  }
  // Cómo trabaja Claude es igual para todos los perfiles: se consulta en General.
  if (!profile) {
    for (const kind of ['agents', 'manifiesto'] as const) {
      for (const name of files.list(kind)) file('skills', kind, name, fileTitle(kind, name), kind === 'agents' ? description(files.read(kind, name) ?? '') : '');
    }
  }
  for (const [kind, detail, of] of DOCUMENTS) {
    if (!profile && of === 'perfil') continue;
    for (const name of files.list(kind)) {
      const content = kind === 'componentes' || kind === 'especialistas' ? files.read(kind, name) ?? '' : '';
      const about = kind === 'componentes' ? aboutComponent(content).replace(/\s+/g, ' ') : description(content);
      file('recursos', kind, name, bare(name), about || detail);
    }
  }
  // Los dibujos del catálogo de video acompañan a la lista de skills, pero no son skills.
  for (const name of files.list('skills').filter((name) => !name.endsWith('.svg'))) {
    file('skills', 'skills', name, name, description(files.read('skills', name) ?? ''));
  }

  const shelf: Shelf = { profile: profile?.id ?? null, library: profile ? workspace.profile(profile.id).resources : workspace.generalResources, descriptions: store.resourceDescriptions };
  const library = profile ? `/profiles/${profile.id}/resources` : '/resources';
  for (const resource of shelf.library.list()) {
    const owner = profile ? (resource.scope ?? 'general') : 'general';
    // El logo de marca sale solo de los del perfil; uno General es un recurso más.
    const section = resource.kind === 'logo' && owner === 'perfil' ? 'marca' : 'recursos';
    add(section, `resource/${resource.id}`, resource.name, owner, { type: 'resource', url: `${library}/${resourceKey(resource)}`, detail: `${library}/${resource.id}/detail` }, resource.kind, textOf(shelf, resource));
  }
  const { music, imported, effects } = sounds.library(ctx);
  for (const sound of [...music, ...imported]) {
    add('recursos', `sound/${sound.id}`, sound.title, 'general', { type: 'audio', url: sound.url, facts: sounds.facts(ctx, sound) }, 'Sonido', sounds.facts(ctx, sound).map(([, value]) => value).join(' '));
  }
  for (const { name, url } of effects) add('recursos', `efecto/${name}`, name, 'general', { type: 'audio', url, facts: [] }, 'Efecto de sonido');

  for (const name of profile ? files.list('memoria') : []) {
    const note = readNote(name, files.read('memoria', name) ?? '');
    file('memoria', 'memoria', name, note.title, noteDetail(note));
  }
  for (const learning of store.listLearnings()) {
    const promoted = learning.status === 'promovido' && learning.profile_id === profile?.id && stillPromoted(ctx, learning);
    if (learning.profile_id !== profile?.id || !(learning.status === 'aprobado' || promoted)) continue;
    const [kind, ...name] = learning.promoted_to.split('/');
    const where = promoted ? `Promovido a ${fileTitle(kind as Kind, name.join('/'))}` : `Aprendizaje aprobado para ${reach(ctx, learning)}`;
    add('memoria', `learning/${learning.id}`, learning.text, 'perfil', { type: 'text', text: [learning.text, ...provenance(ctx, learning), ...(promoted ? [where] : [])].join('\n'), changeable: !promoted }, where);
  }
  for (const routine of profile ? routines.list(ctx, profile.id) : []) {
    add('rutinas', `routine/${routine.id}`, routine.name, 'perfil', { type: 'rutina', routine }, `${spokenRhythm(routine.days, routine.time)}${routine.enabled ? '' : ' · En pausa'}`);
  }
  for (const hook of store.listHooks()) {
    add('rutinas', `hook/${hook.id}`, hook.name, 'general', { type: 'routine', hook });
  }
  return list;
}

/**
 * Los aprendizajes del perfil que esperan a la persona. Van aparte de `entries`, que también lee el coordinador: mientras
 * esperan, él solo sabe que hay una tarjeta (ADR 0011).
 */
const waiting = (ctx: Context, { id }: ProfileIdentity): LibraryEntry[] =>
  ctx.store.listLearnings('pendiente').filter(({ profile_id }) => profile_id === id).map((learning) => {
    const scope = reach(ctx, learning);
    return {
      section: 'memoria',
      id: `memoria:learning/${learning.id}`,
      title: learning.text,
      detail: scope[0].toUpperCase() + scope.slice(1),
      owner: 'perfil',
      open: { type: 'pendiente', scope, reason: learning.reason, item: learning.item_id },
    };
  });

export function register(app: Hono, ctx: Context): void {
  app.get('/api/library', (c) => {
    const scope = c.req.query('scope') ?? 'general';
    const profile = scope === 'general' ? null : existingProfile(ctx, scope);
    return c.json([...(profile ? waiting(ctx, profile) : []), ...entries(ctx, profile)]);
  });
  /** Los valores vigentes de la identidad visual del perfil. */
  app.get('/api/profiles/:id/brand', (c) => c.json(brand.values(ctx, profileOfRoute(ctx, c).id)));
}
