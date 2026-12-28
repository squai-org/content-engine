import { createHash } from 'node:crypto';
import { AUDIO_SKILL, NATIVE_SKILL } from './skills-de-video.ts';
import { NETWORK_LABEL, type Network, profileDir, type ProfileSkillPreferences, SISTEMA_DE_VIDEO, SKILL_CATEGORIES, SKILL_FORMATS, type SkillCategory, type SkillFormat, type SkillMode } from '../domain.ts';
import { blockEntries, valueBlock, withoutValueBlock } from '../valores.ts';
import { MANIFEST, manifestHeading } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { MUSIC_TEXT } from './123-musica-de-la-pieza.ts';
import { BRAND_OPTIONS, currentVideoSystem, DESIGN_DOCUMENT, factoryVideoSystem, initialDesign, withSections } from './documentos-de-video.ts';

const MANIFEST_PATH = `contexto/${MANIFEST}`;
const PRODUCTOR = '.claude/agents/productor.md';

/** Las skills que solo leían el guion por beats, el animador y el plan de edición. */
const SKILLS = ['video-reel', 'graficos-sobre-video', 'subtitulos-animados', 'diseno-sonoro', 'animador-reel', 'edicion-video'];

/** La huella de cada copia de fábrica: solo se borra un archivo que nadie cambió. */
const FACTORY: Record<string, string | string[]> = {
  '.claude/agents/animador.md': ['bb656808ce32d482', '343b11cc1ebbc234'],
  '.claude/agents/editor-skills.md': 'cf47054f0579fd28',
  '.claude/skills/graficos-sobre-video/SKILL.md': 'fe9830a8fb5b2210',
  '.claude/skills/subtitulos-animados/SKILL.md': '65c0ba7cd709b0cd',
  '.claude/skills/diseno-sonoro/SKILL.md': '0698455da387cd48',
  '.claude/skills/animador-reel/SKILL.md': 'f1191df0c763cd00',
  'catalogo/acento-sonoro/SKILL.md': '1aee8425cda5de66',
  'catalogo/barrido-bicolor/SKILL.md': '707b61cb0e07ffd3',
  'catalogo/comparacion-vertical/SKILL.md': 'da6bc859af584718',
  'catalogo/corte-con-zoom/SKILL.md': 'aa3721b1eb67eb9c',
  'catalogo/enfasis-editorial/SKILL.md': 'e4da49e8c5b3498c',
  'catalogo/musica-entre-frases/SKILL.md': 'bacb40a14e0d03c5',
  'catalogo/rotulo-de-dato/SKILL.md': 'b2221e00d7da1d55',
  'catalogo/squai-cierre/SKILL.md': '0695dab1680f94cc',
  'catalogo/squai-graficos/SKILL.md': 'c67217c23abf5f2e',
  'catalogo/squai-musica/SKILL.md': 'b03f0932a44438be',
  'catalogo/squai-sonido/SKILL.md': '0438dda78dd5e6d9',
  'catalogo/squai-subtitulos/SKILL.md': '3d87be16375a85e4',
  'catalogo/subtitulos-editorial/SKILL.md': '2f80fe9bb77cb985',
  'catalogo/subtitulos-karaoke/SKILL.md': 'cee124baa8845218',
  'catalogo/tipografia-por-palabras/SKILL.md': '15db3c27c778b2aa',
  'catalogo/zoom-al-rostro/SKILL.md': '209cbc172044444d',
};

const unix = (text: string) => text.replace(/\r\n/g, '\n');
const isFactory = (path: string, text: string) =>
  !!FACTORY[path]?.includes(createHash('sha256').update(unix(text).trim()).digest('hex').slice(0, 16));

/** El productor de fábrica explicaba los videos como beats y planes: ahora esa parte la dice cada encargo. */
export const PRODUCTOR_BEFORE = 'Para un reel animado entregas el guion en beats. Si la pieza trae un video grabado, entregas el plan de edición sobre su transcripción.';
export const PRODUCTOR_AFTER = 'En un video escribes su preproducción o compones su carpeta de HyperFrames, según lo que pida el mensaje.';

/** Los valores retirados que el perfil cambió respecto de los de fábrica, como `clave → valor`. */
function customValues(text: string): [string, string][] {
  const factory = new Map(blockEntries(factoryVideoSystem()));
  return blockEntries(text).filter(([key, value]) => SISTEMA_DE_VIDEO.retired?.test(key) && factory.get(key) !== value);
}

/** Lo que pedían las opciones del catálogo que llegaban elegidas de fábrica, sin los términos del motor. */
const FACTORY_OPTIONS: Record<string, string> = {
  'squai-cierre': 'Termina con la invitación de la pieza y el logo del perfil.',
  'squai-sonido': 'Efectos de la biblioteca solo en las entradas que refuercen el mensaje.',
  'squai-musica': 'Una cama instrumental según el ánimo de la pieza, con la voz en primer plano.',
};
/** Venían elegidas de fábrica y DESIGN.md ya las describe. */
const DESCRIBED = ['squai-graficos', 'squai-subtitulos'];

/** Las skills de composición y de audio pedían música y efectos siempre: la marca y la propuesta pueden descartarlos. */
const SOUND_OPTIONAL: [skill: string, before: string, after: string][] = [
  [NATIVE_SKILL, 'Nunca entregues un video en silencio.', 'Nunca entregues un video en silencio, salvo\n  que el `DESIGN.md` del perfil o la propuesta aprobada lo pidan sin música o sin efectos.'],
  [AUDIO_SKILL, 'ni entregues un video en silencio.', 'ni entregues un video en silencio.\n\nLa excepción es la marca: si el `DESIGN.md` del perfil o la propuesta aprobada piden un video sin música o sin efectos,\nrespétalo. Sin música, responde `sin_musica` en true y no busques ninguna.'],
];

const FORMAT_NAME: Record<SkillFormat, string> = { reel: 'Reel', motion: 'Motion', story: 'Story de video' };

/** Lo que el perfil había decidido de una función en cada formato y red, una línea por decisión distinta. */
function decided(category: SkillCategory, { formats, networks }: ProfileSkillPreferences, instructions: (id: string) => string | null): string[] {
  const say = (mode: SkillMode | undefined): string | null => {
    if (!mode || mode === 'automatico') return null;
    return mode === 'desactivado' ? `sin ${SKILL_CATEGORIES[category].toLowerCase().replace('sonoros', 'de sonido')}.` : instructions(mode.slice('fijo:'.length));
  };
  const places = [
    ...SKILL_FORMATS.map((format) => [FORMAT_NAME[format], say(formats[format]?.[category])] as const),
    ...(Object.keys(networks) as Network[]).flatMap((network) =>
      SKILL_FORMATS.map((format) => [`${FORMAT_NAME[format]} en ${NETWORK_LABEL[network]}`, say(networks[network]?.[format]?.[category])] as const)),
  ];
  const texts = [...new Set(places.map(([, text]) => text))].filter((text): text is string => text !== null);
  return texts.map((text) => {
    const where = places.filter(([, own]) => own === text).map(([place]) => place);
    const everywhere = SKILL_FORMATS.every((format) => where.includes(FORMAT_NAME[format]));
    return `- ${everywhere ? 'Todos los videos' : where.join(', ')}: ${text}`;
  });
}

/**
 * El manifiesto sin el animador, sin los videos del revisor (los corrige el productor) y sin las skills retiradas.
 * Antes de grabar, el guion del reel se escribe con DESIGN.md en lugar del sistema de video.
 */
function currentManifest(text: string): string {
  let agent: string | null = null;
  const lines = unix(text).split('\n').flatMap((line) => {
    agent = manifestHeading(line) ?? agent;
    if (agent === 'animador') return [];
    const entry = /^([-*]\s+)([\w-]+)(\s*:\s*)(.*)$/.exec(line);
    if (!entry || !agent) return [line];
    const [, bullet, key, colon, value] = entry;
    const video = ['reel', 'motion', 'reel-grabado'].includes(key);
    if (agent === 'revisor' && video) return [];
    const names = value.split(',').map((name) => name.trim()).filter((name) => name && !SKILLS.includes(name))
      .map((name) => (agent === 'productor' && video && name === SISTEMA_DE_VIDEO.document ? DESIGN_DOCUMENT : name));
    return names.length ? [`${bullet}${key}${colon}${[...new Set(names)].join(', ')}`] : [];
  });
  return `${lines.join('\n').trimEnd()}\n`;
}

/** Lo que una entrada del catálogo tiene de skill: su nombre, su descripción y sus instrucciones. */
function catalogSkill(id: string, text: string): { file: string; instructions: string } {
  const description = /^description:\s*(.+)$/m.exec(valueBlock(text) ?? '')?.[1].trim() ?? id;
  const instructions = unix(withoutValueBlock(text)).trim();
  return { file: `---\nname: ${id}\ndescription: ${description}\n---\n\n${instructions}\n`, instructions };
}

/**
 * Retira del workspace lo que solo usaba el motor de video anterior. Borra las copias de fábrica; lo que una persona
 * cambió se conserva donde lo lee la composición nativa: sus valores y opciones de marca en DESIGN.md, y sus entradas
 * del catálogo como skills de Biblioteca. Las piezas, sus MP4 y las preferencias guardadas no se tocan.
 */
export const retiroDelMotor: WorkspaceUpdate = {
  number: 151,
  title: 'Retiro del motor de video anterior: su catálogo, sus skills y sus valores (ADR 0005)',
  apply({ profiles, read, bytes, write, remove, list, preferences }) {
    const edit = (path: string, change: (text: string) => string) => {
      const text = read(path);
      const next = text === null ? null : change(text);
      if (next !== null && next !== unix(text as string)) write(path, next);
    };
    const catalog = list('catalogo').flatMap((path) => /^catalogo\/([^/]+)\/SKILL\.md$/.exec(path)?.[1] ?? []);
    const instructions = (id: string): string | null => {
      const path = `catalogo/${id}/SKILL.md`;
      const text = read(path);
      if (DESCRIBED.includes(id) && (text === null || isFactory(path, text))) return null;
      if (text === null || isFactory(path, text)) return FACTORY_OPTIONS[id] ?? (text === null ? null : catalogSkill(id, text).instructions);
      return catalogSkill(id, text).instructions;
    };

    for (const { id } of profiles) {
      const video = `${profileDir(id)}/${SISTEMA_DE_VIDEO.document}`;
      const custom = customValues(read(video) ?? '');
      const chosen = preferences.read(id);
      const sections: [string, string][] = Object.entries(BRAND_OPTIONS).map(([category, { title, open }]) =>
        [title, decided(category as SkillCategory, chosen, instructions).join('\n') || open]);
      const others = (Object.keys(SKILL_CATEGORIES) as SkillCategory[]).filter((category) => !(category in BRAND_OPTIONS))
        .flatMap((category) => decided(category, chosen, instructions).map((line) => line.replace('- ', `- ${SKILL_CATEGORIES[category]}. `)));
      if (others.length) sections.push(['Otras preferencias del video', others.join('\n')]);
      if (custom.length) sections.push(['Valores que el perfil había cambiado', custom.map(([key, value]) => `- \`${key}\`: ${value}`).join('\n')]);
      const design = `${profileDir(id)}/${DESIGN_DOCUMENT}`;
      const before = read(design);
      const undecided = Object.values(BRAND_OPTIONS).reduce(
        (text, { title, open }) => text.replace(`## ${title}\n\n${open}\n`, ''),
        unix(before ?? initialDesign(id)).replace(MUSIC_TEXT.trim(), ''),
      );
      const after = withSections(undecided.replace(/\n{3,}/g, '\n\n'), sections);
      if (after !== before) write(design, after);
      edit(video, currentVideoSystem);
    }

    for (const id of catalog) {
      const path = `catalogo/${id}/SKILL.md`;
      const text = read(path) as string;
      const skill = `.claude/skills/${id}/SKILL.md`;
      if (!isFactory(path, text)) {
        if (read(skill) !== null) continue;
        write(skill, catalogSkill(id, text).file);
        for (const file of list(`catalogo/${id}`)) {
          if (file !== path) write(file.replace(`catalogo/${id}/`, `.claude/skills/${id}/`), bytes(file) as Buffer);
        }
      }
      for (const file of list(`catalogo/${id}`)) remove(file);
    }
    for (const path of Object.keys(FACTORY)) {
      const text = read(path);
      if (text !== null && isFactory(path, text)) remove(path);
    }
    edit(PRODUCTOR, (text) => unix(text).replace(PRODUCTOR_BEFORE, PRODUCTOR_AFTER));
    for (const [skill, before, after] of SOUND_OPTIONAL) {
      edit(`.claude/skills/${skill}/SKILL.md`, (text) => (text.includes(after) ? text : unix(text).replace(before, after)));
    }
    edit(MANIFEST_PATH, currentManifest);
  },
};
