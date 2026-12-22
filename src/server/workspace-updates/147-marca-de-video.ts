import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileDir } from '../domain.ts';
import { INITIAL_FILES } from '../initial-files.ts';
import { withoutValueBlock } from '../valores.ts';
import { MANIFEST, OFFICIAL_SKILL_FILE, type OfficialSkill } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';
import { DESIGN_DOCUMENT, designWithOptions, factoryVideoSystem, initialDesign } from './documentos-de-video.ts';

const MANIFEST_PATH = `contexto/${MANIFEST}`;

/** Las skills oficiales de HyperFrames, en el orden en que llegan al productor después de `marca-video`. */
export const OFFICIAL_SKILLS = ['hyperframes', 'hyperframes-cli', 'hyperframes-registry'] as const;
export const BRAND_SKILL = 'marca-video';

/**
 * La revisión de HyperFrames de la que salen las skills: la misma que la dependencia exacta del package.json. Se
 * copian sus SKILL.md y referencias; no los presets de estilo ni los scripts, que el productor no ejecuta.
 */
const PROVENANCE: OfficialSkill = {
  origin: 'https://github.com/heygen-com/hyperframes',
  version: '0.9.38',
  revision: '1ec03c4e190fb7262c8ad65884dfd576a81f1ebd',
  license: 'Apache-2.0',
};

const VENDORED = fileURLToPath(new URL('./assets/147-hyperframes/', import.meta.url));

/** Los archivos de una skill oficial, relativos a su carpeta y con '/'. */
function vendoredFiles(skill: string): string[] {
  const dir = join(VENDORED, skill);
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

/** La prosa del sistema de video que la persona cambió respecto del inicial; null si no lo cambió. */
function customVideoRules(current: string | null): string | null {
  if (current === null) return null;
  const prose = withoutValueBlock(current).replace(/\r\n/g, '\n').trim();
  const initial = withoutValueBlock(factoryVideoSystem()).trim();
  return prose && prose !== initial ? prose.replace(/^#\s+.*\n*/, '') : null;
}

/**
 * Quita el sistema de video del motion y del reel grabado del productor (los formatos que se componen con HyperFrames)
 * y les da DESIGN.md, `marca-video` y las oficiales, en ese orden. Las demás líneas y agentes quedan igual.
 */
/** Las claves del manifiesto de los formatos que el productor compone con HyperFrames. */
const NATIVE_KEYS = ['motion', 'reel-grabado'];

function productorManifest(text: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const heading = (line: string) => /^##\s+(\S+)\s*$/.exec(line)?.[1].toLowerCase() ?? null;
  const start = lines.findIndex((line) => heading(line) === 'productor');
  if (start < 0) return text;
  let end = lines.findIndex((line, index) => index > start && heading(line) !== null);
  if (end < 0) end = lines.length;
  const section = lines.slice(start + 1, end).map((line) => {
    const entry = /^[-*]\s+(motion|reel-grabado)\s*:(.*)$/i.exec(line.trim());
    if (!entry) return line;
    const names = entry[2].split(',').map((name) => name.trim()).filter((name) => name && name !== 'sistema-de-video.md');
    return names.length ? `- ${entry[1].toLowerCase()}: ${names.join(', ')}` : null;
  }).filter((line): line is string => line !== null);
  while (section.length && !section.at(-1)?.trim()) section.pop();
  const brand = [DESIGN_DOCUMENT, BRAND_SKILL, ...OFFICIAL_SKILLS].join(', ');
  const added = NATIVE_KEYS.map((key) => `- ${key}: ${brand}`);
  const rest = lines.slice(end);
  return [...lines.slice(0, start + 1), ...section, ...added, ...(rest.length ? [''] : []), ...rest].join(eol);
}

/**
 * Instala las skills oficiales de HyperFrames con su procedencia y licencia, la skill genérica de marca de video y un
 * DESIGN.md por perfil. Conserva lo que cada perfil personalizó y deja aparte el sistema de diseño de las estáticas.
 */
export const marcaDeVideo: WorkspaceUpdate = {
  number: 147,
  title: 'Marca de video por perfil: DESIGN.md, marca-video y las skills oficiales de HyperFrames',
  apply({ profiles, read, write }) {
    const license = readFileSync(join(VENDORED, 'LICENSE'));
    for (const skill of OFFICIAL_SKILLS) {
      const dir = `.claude/skills/${skill}`;
      for (const file of vendoredFiles(skill)) write(`${dir}/${file}`, readFileSync(join(VENDORED, skill, file)));
      write(`${dir}/LICENSE`, license);
      write(`${dir}/${OFFICIAL_SKILL_FILE}`, `${JSON.stringify(PROVENANCE, null, 2)}\n`);
    }
    const brand = `.claude/skills/${BRAND_SKILL}/SKILL.md`;
    if (read(brand) === null) write(brand, assetText('147-marca-video.md'));

    for (const { id } of profiles) {
      // Un DESIGN.md que la persona ya cambió se respeta; el inicial recibe lo que el perfil personalizó antes.
      const path = `${profileDir(id)}/${DESIGN_DOCUMENT}`;
      const current = read(path);
      const design = initialDesign(id);
      if (current !== null && ![design, designWithOptions(id)].some((own) => own.trim() === current.replace(/\r\n/g, '\n').trim())) continue;
      const custom = customVideoRules(read(`${profileDir(id)}/sistema-de-video.md`));
      const next = custom ? `${(current ?? design).trimEnd()}\n\n## Reglas que el perfil ya tenía\n\n${custom}\n` : (current ?? design);
      if (next !== current) write(path, next);
    }

    const before = read(MANIFEST_PATH) ?? INITIAL_FILES[MANIFEST_PATH];
    const after = productorManifest(before);
    if (after !== before) write(MANIFEST_PATH, after);
  },
};
