import { readFileSync } from 'node:fs';
import { profileDir, type SkillPreferences } from '../domain.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const graphics = `parametros.graficos.minimos: 1
parametros.graficos.cta.obligatorio: sí
parametros.graficos.cta.centrado: sí
parametros.graficos.personajes.restringir: sí`;

// Cada entrada conserva los valores editados del perfil salvo lo que fija expresamente.
const entries = [
  ['graficos', 'graficos-de-biblioteca', 'reel, story, motion', 'Gráficos Squai', graphics,
    'Alterna notas, tarjetas, pasos, flujos y stickers según la idea. Distribuye los acentos del servicio al ritmo indicado.'],
  ['cierre', 'graficos-de-biblioteca', 'motion', 'Gráficos Squai con logo en el cierre', graphics + '\nparametros.graficos.cierre.logo: sí\nrecursos: logo',
    'Combina chips, pasos y personajes para explicar el guion. Diseña el último beat con la invitación y el logo de este perfil.'],
  ['subtitulos', 'subtitulos-karaoke', 'reel, story', 'Subtítulos Squai', '',
    'Agrupa la voz en bloques breves y resalta la palabra que suena. Respeta la franja indicada.'],
  ['sonido', 'efectos-sonoros', 'reel, story, motion', 'Efectos Squai', '',
    'Elige efectos sfx de la biblioteca solo para entradas que refuercen el mensaje.'],
  ['musica', 'musica-de-fondo', 'reel, story, motion', 'Música Squai', '',
    'Elige una cama instrumental por el ánimo de la pieza. Mantén la voz en primer plano.'],
] as const;

/** Solo modifica los fragmentos de la biblioteca conocida. Una plantilla propia conserva su código y su logo. */
export function motionControls(html: string) {
  if (html.includes('function entryEase(')) return html;
  const anchor = 'const tl = gsap.timeline({ paused: true });';
  if (!html.includes(anchor) || !html.includes('const PLAN = DATA.plan')) return html;
  const end = html.indexOf('PLAN.elements.forEach');
  if (end < 0) return html;
  return html.slice(0, end)
    .replace(/"back\.out\(([\d.]+)\)"/g, 'entryEase($1)')
    .replace('const float = 1.5 +', 'bob *= (PLAN.float ?? 10) / 10;\n  const float = 1.5 +')
    .replace(anchor, anchor + `
function entryEase(amount) {
  const limit = PLAN.bounce ?? 1.21;
  if (limit === 1) return "power2.out";
  const ease = gsap.parseEase("back.out(" + amount + ")");
  return t => Math.min(limit, ease(t));
}

// Un motion sin gráficos conserva el contenido y los tiempos del guion.
if (!DATA.footage && !PLAN.elements.length && PLAN.safe) {
  const { left, right, top, bottom } = PLAN.safe;
  for (const beat of DATA.beats) {
    const text = document.createElement("div");
    text.textContent = [beat.text, beat.cta].filter(Boolean).join(" ").replaceAll("[[", "").replaceAll("]]", "");
    Object.assign(text.style, {
      position: "absolute", display: "grid", placeItems: "center", textAlign: "center", visibility: "hidden",
      left: left + "px", width: (Math.min(right, PLAN.buttons?.left ?? right) - left) + "px",
      top: top + "px", height: (bottom - top) + "px", overflowWrap: "anywhere", font: "bold 72px sans-serif", color: "var(--ink)"
    });
    document.getElementById("graphics").append(text);
    tl.set(text, { visibility: "visible" }, beat.start);
    tl.set(text, { visibility: "hidden" }, beat.start + beat.seconds);
  }
}`) + html.slice(end);
}

export const paqueteSquai: WorkspaceUpdate = {
  number: 139,
  title: 'Paquete opcional de video Squai por perfil (ADR 0004)',
  apply({ profiles, read, write, preferences }) {
    for (const [name, capability, formats, description, parameters, instructions] of entries) {
      const id = 'squai-' + name;
      const dir = 'catalogo/' + id;
      if (read(dir + '/SKILL.md') !== null || read(dir + '/ejemplo.png') !== null) {
        throw new Error(`La carpeta ${dir} ya tiene una entrada. Conserva la propia con otro nombre antes de actualizar.`);
      }
      const category = name === 'cierre' ? 'graficos' : name;
      write(dir + '/SKILL.md', `---
name: ${id}
version: 1
categoria: ${category}
description: ${description}
capacidades: ${capability}
formatos: ${formats}
seleccion: manual
origen: Squai
licencia: Uso interno
ejemplo: ejemplo.png
${parameters}
---

${instructions}
`);
      write(dir + '/ejemplo.png', readFileSync(new URL(`./assets/139-${category}.png`, import.meta.url)));
    }

    for (const { id } of profiles) {
      const path = profileDir(id) + '/templates/componentes.html';
      const html = read(path) ?? '';
      const updated = motionControls(html);
      if (html !== updated) write(path, updated);
      const logo = /<template\b[^>]*\bid="lockup"[^>]*>(?:(?!<\/template>)[\s\S])*?<svg\b/i.test(html);
      const current = preferences.read(id);
      const common: SkillPreferences = { graficos: 'fijo:squai-graficos', musica: 'fijo:squai-musica', sonido: 'fijo:squai-sonido' };
      const recorded: SkillPreferences = { ...common, subtitulos: 'fijo:squai-subtitulos' };
      preferences.write(id, {
        networks: current.networks,
        formats: {
          reel: { ...recorded, ...current.formats.reel },
          story: { ...recorded, ...current.formats.story },
          motion: { ...common, ...(logo ? { graficos: 'fijo:squai-cierre' } : {}), ...current.formats.motion },
        },
      });
    }
    const path = 'contexto/manifiesto.md';
    const manifest = read(path);
    const next = manifest?.replace(/^(- (?:reel-grabado|motion|reel):[ \t]*)(.*)$/gm, (_, prefix, names: string) =>
      prefix + names.split(',').filter(name => !['diseno-sonoro', 'graficos-sobre-video', 'animador-reel'].includes(name.trim())).join(',').trimStart());
    if (next && next !== manifest) write(path, next);
  },
};
