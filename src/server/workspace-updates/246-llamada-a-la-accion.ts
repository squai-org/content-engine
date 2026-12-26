import { profileDir, SISTEMA_DE_DISENO, SQUAI } from '../domain.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { assetText } from './assets.ts';

const SKILL = 'llamada-a-la-accion';
const RETIRED = 'palabra-de-cta';
const MANIFEST = 'contexto/manifiesto.md';
const CLOSING = 'cierre-one.html';
/** Quienes escriben o corrigen lo que lee la gente. */
const AGENTS = ['planner', 'productor', 'revisor'];

const unix = (text: string) => text.replaceAll('\r\n', '\n');
const generic = (name: string) => `.claude/skills/${name}/SKILL.md`;
export const ctaSkillPath = (profile: string) => `${profileDir(profile)}/skills/${SKILL}/SKILL.md`;

const TEXT = unix(assetText('246-llamada-a-la-accion.md'));
const PREFERENCES = '## Lo que prefiere la marca\n\n';

/** La skill con que empieza un perfil. Squai trae las decisiones que tenía repartidas en las instrucciones Generales. */
export function ctaSkill(profile: string): string {
  if (profile !== SQUAI.id) return TEXT;
  return `${TEXT.slice(0, TEXT.indexOf(PREFERENCES))}${PREFERENCES}${unix(assetText('246-preferencias-squai.md'))}`;
}

/** Las frases que trajo la app sobre la palabra, por archivo. Una que la persona ya cambió queda igual. */
const GENERIC_TEXT: Record<string, [string, string][]> = {
  [generic('copy-instagram')]: [[
    'Cierre: una frase que une el tema con la oferta vigente del servicio de la pieza (según su ficha y lo que la estrategia promueve en esta fecha) y la única llamada a la acción de la pieza, como invitación: pide escribir la palabra de CTA por mensaje directo. Nunca mandes al enlace del perfil o la biografía ("Enlace en perfil", "Inscríbete aquí") ni uses "Reservar mi cupo".',
    `Cierre: qué pide la pieza, cómo lo pide o si no pide nada lo decide la skill \`${SKILL}\`.`,
  ]],
  [generic('video-reel')]: [[' La palabra de CTA va en `cta_word`.', '']],
  [generic('diseno-pieza')]: [[
    ', unida al tema, y la llamada a la acción.',
    `, unida al tema, y el cierre que diga la skill \`${SKILL}\`. Si la pieza no pide nada, termina en su idea.`,
  ]],
  'redes/instagram.md': [[
    '- Los enlaces del copy no se pueden abrir: la llamada a la acción es escribir la palabra de CTA por mensaje directo.',
    '- Un enlace escrito en el copy sale como texto: no cuentes con que se pueda tocar.',
  ]],
};
const LINKEDIN_CLOSING: [string, string][] = [[
  '4. Cierra con una sola invitación a responder o a actuar.',
  `4. Qué pide el texto al final, o si no pide nada, lo decide la skill \`${SKILL}\`.`,
]];
const VIDEO_CLOSING: [string, string][] = [[' y la palabra de CTA si la hay', '']];
const PROFILE_TEXT: Record<string, [string, string][]> = {
  'estrategia.md': [[' con la palabra de CTA de la pieza', '']],
  'sistema-de-video.md': VIDEO_CLOSING,
  'DESIGN.md': VIDEO_CLOSING,
  'skills/copy-linkedin/SKILL.md': LINKEDIN_CLOSING,
};
/** El valor que decía cuántas piezas esperaba una palabra para repetirse, con el número que tenga. */
const RETIRED_VALUE = /^[ \t]*cta\.piezas_sin_repetir_palabra[ \t]*:.*\n/m;

const replaced = (text: string, pairs: [string, string][]) => pairs.reduce((current, [before, after]) => current.replace(before, () => after), text);
/** El texto de LinkedIn de un perfil nuevo, con el cierre en su skill. */
export const withCtaSkill = (linkedin: string) => replaced(unix(linkedin), LINKEDIN_CLOSING);

/** El manifiesto sin la skill retirada y con la nueva para quienes escriben. Lo demás de cada línea queda igual. */
function newManifest(text: string): string {
  const lines = text.split('\n').flatMap((line) => {
    const entry = /^([-*]\s+[a-z0-9-]+\s*:)(.*)$/i.exec(line);
    if (!entry || !entry[2].includes(RETIRED)) return [line];
    const rest = entry[2].split(',').map((name) => name.trim()).filter((name) => name.replaceAll('`', '') !== RETIRED);
    return rest.length ? [`${entry[1]} ${rest.join(', ')}`] : [];
  });
  return AGENTS.reduce((current, agent) => withEntry(current, agent), lines).join('\n');
}

function withEntry(lines: string[], agent: string): string[] {
  const start = lines.findIndex((line) => line.trim().toLowerCase() === `## ${agent}`);
  if (start < 0) return lines;
  const next = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const section = lines.slice(start, next < 0 ? undefined : next);
  if (section.some((line) => line.includes(SKILL))) return lines;
  const last = section.findLastIndex((line) => line.trim());
  return lines.toSpliced(start + last + 1, 0, `- todos: ${SKILL}`);
}

/** La llamada a la acción deja de ser una palabra que cuenta el servidor: la decide una skill de cada perfil. */
export const llamadaALaAccion: WorkspaceUpdate = {
  number: 246,
  title: 'Cada perfil decide en una skill qué pide cada pieza, y la palabra de CTA se retira',
  apply({ profiles, read, write, remove }) {
    const replace = (path: string, pairs: [string, string][]) => {
      const before = read(path);
      const after = before && replaced(unix(before), pairs);
      if (before && after && after !== unix(before)) write(path, after);
    };
    for (const { id } of profiles) {
      if (read(ctaSkillPath(id)) === null) write(ctaSkillPath(id), ctaSkill(id));
      for (const [file, pairs] of Object.entries(PROFILE_TEXT)) replace(`${profileDir(id)}/${file}`, pairs);
      const design = `${profileDir(id)}/${SISTEMA_DE_DISENO.document}`;
      const values = unix(read(design) ?? '');
      if (RETIRED_VALUE.test(values)) write(design, values.replace(RETIRED_VALUE, ''));
    }
    for (const [path, pairs] of Object.entries(GENERIC_TEXT)) replace(path, pairs);

    const component = `${profileDir(SQUAI.id)}/componentes/${CLOSING}`;
    const closing = read(component);
    if (closing && unix(closing) === unix(assetText(`150-componentes/${CLOSING}`))) write(component, unix(assetText(`246-${CLOSING}`)));

    const manifest = unix(read(MANIFEST) ?? '');
    const updated = newManifest(manifest);
    if (updated !== manifest) write(MANIFEST, updated);
    // Si la persona la cambió se queda en Biblioteca, sin que ningún agente la reciba.
    const retired = read(generic(RETIRED));
    if (retired && unix(retired) === unix(assetText('117-palabra-de-cta.md'))) remove(generic(RETIRED));
  },
};
