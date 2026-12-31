/**
 * Las skills de un encargo, a mano y sin pegarlas en el mensaje: el agente ve su nombre, su descripción y dónde está cada
 * una, y abre la que necesita (es como Claude Code ofrece las suyas). Las generales ya están en el workspace. Las del
 * perfil, y la versión aprobada de una que cambió después, se dejan en una carpeta que Claude Code reconoce y que solo
 * recibe ese encargo.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { profileDir } from './domain.ts';
import { type AgentSkill, filesUnder, SKILLS, type Workspace } from './workspace.ts';

/** Una skill como la ve el agente: `path` es relativa al workspace o, si se copió para el encargo, absoluta. */
type OfferedSkill = { name: string; description: string; path: string };
/** La carpeta con `.claude/skills` de este encargo, y las generales que no debe usar porque la suya es otra versión. */
export type SkillFolder = { folder: string; off: string[] };

type Copied = { name: string; files: Map<string, Buffer | string> };

const renamed = (markdown: string, name: string) => markdown.replace(/^name:.*$/m, `name: ${name}`);

/** Escribe la carpeta una sola vez: su nombre es la huella de lo que contiene, y dos encargos iguales la comparten. */
function writeFolder(base: string, skills: Copied[]): string {
  const hash = createHash('sha256');
  for (const { name, files } of skills) for (const [file, content] of files) hash.update(`${name}/${file}\0`).update(content).update('\0');
  const folder = join(base, hash.digest('hex').slice(0, 32));
  if (existsSync(folder)) return folder;
  const draft = `${folder}.${randomUUID()}`;
  for (const { name, files } of skills) {
    for (const [file, content] of files) {
      const path = join(draft, SKILLS, name, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
  }
  try {
    renameSync(draft, folder);
  } catch (error) {
    rmSync(draft, { recursive: true, force: true });
    if (!existsSync(folder)) throw error;
  }
  return folder;
}

/** Deja `skills` a mano de un encargo de `profile`. Sin carpeta de datos (el set de regresión) solo se nombran las del workspace. */
export function offerSkills(ctx: { workspace: Workspace; config: { dataDir?: string } }, profile: string, skills: AgentSkill[]): { offered: OfferedSkill[]; folder: SkillFolder | null } {
  const { root } = ctx.workspace;
  const general = ctx.workspace.files(null);
  const current = ctx.workspace.files(profile);
  const copied: Copied[] = [];
  const off: string[] = [];
  const listed = skills.map((skill) => {
    const { name, description, markdown, own } = skill;
    const shared = general.read('skills', name);
    // Una instalada va siempre en copia: si cambia mientras el encargo trabaja, él sigue leyendo la suya.
    if (!own && shared === markdown && !general.installed(name)) return { name, description, path: `${SKILLS}/${name}/SKILL.md` };
    const dir = `${own ? `${profileDir(profile)}/skills` : SKILLS}/${name}`;
    if (!ctx.config.dataDir) return { name, description, path: `${dir}/SKILL.md` };
    // Con dos skills del mismo nombre, Claude Code se queda con la del workspace: la de este encargo lleva otro.
    // Una instalada General lleva siempre el mismo: quien sigue en su sesión la conoce por él, aunque cambie o se desactive.
    const suffix = own ? 'del-perfil' : general.skillVersions(name).length ? 'instalada' : 'aprobada';
    const alias = shared === null && suffix !== 'instalada' ? name : `${name}-${suffix}`;
    if (shared !== null) off.push(name);
    const files = new Map<string, Buffer | string>([['SKILL.md', alias === name ? markdown : renamed(markdown, alias)]]);
    // Los insumos de una pieza solo guardan el texto de la skill; sus referencias se copian si sigue siendo la misma.
    if (current.read('skills', name) === markdown) {
      for (const file of filesUnder(root, dir)) {
        const rel = file.slice(dir.length + 1);
        if (rel !== 'SKILL.md') files.set(rel, readFileSync(join(root, file)));
      }
    }
    copied.push({ name: alias, files });
    return { name: alias, description, path: null };
  });
  const folder = copied.length ? writeFolder(join(ctx.config.dataDir as string, 'cache', 'skills'), copied) : null;
  return {
    offered: listed.map((skill) => ({ ...skill, path: skill.path ?? join(folder as string, SKILLS, skill.name, 'SKILL.md') })),
    folder: folder ? { folder, off } : null,
  };
}
