import { createHash } from 'node:crypto';
import { AUDIO_SKILL, NATIVE_SKILL, RECORDED_SKILL } from './skills-de-video.ts';
import { SLIDES_SKILL } from '../laminas.ts';
import { MANIFEST, parseManifest, withSectionEntry } from '../workspace.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { STORY_PHOTO_STEP } from './134-story-de-foto.ts';
import { assetText } from './assets.ts';

const MANIFEST_PATH = `contexto/${MANIFEST}`;
const agent = (name: string) => `.claude/agents/${name}.md`;
const skill = (name: string) => `.claude/skills/${name}/SKILL.md`;
const DESIGN_SKILL = skill('diseno-pieza');
const STORY_STEP = assetText('249-paso-story-de-foto.md');

/**
 * Las instrucciones que pasan de pasos a objetivo, motivo y ejemplos, con la huella de cada copia que trajo la app: lo que
 * una persona cambió no se toca.
 */
const REWRITTEN: Record<string, { text: string; factory: string[] }> = {
  [agent('planner')]: { text: assetText('249-planner.md'), factory: ['a2fd4e1393c003ba', '55d6c13ee5794a15', 'a47d0329852b4fa9', 'cfc6ac188aaf2dfd', 'e1dc22be45b7fb28'] },
  [agent('productor')]: {
    text: assetText('249-productor.md'),
    factory: ['0ea4b75d5de56219', '51995f1e395d05a3', '057c06bb9fa023b9', '1def94e1016d947d', 'a77abb9a427bdcc1', 'ba8c8c6433588dcd', 'c9e466770465bebd', 'd5309e6a9dbd0f7a', 'e0f671805f9bb056', 'f1f9f68bd084ebfd', 'ea83a3403c45a647'],
  },
  [agent('revisor')]: {
    text: assetText('249-revisor.md'),
    factory: ['7ebfe3ea0f94c76d', '12db10f507970327', '5dc2c662e6b89c37', '6689e79cdfff4c15', 'aa26a1086b9e5ba5', 'b5b3eaabaf648d20', 'e487692f3e53fda0', 'f68f0b5b29b56e91'],
  },
  [skill(NATIVE_SKILL)]: { text: assetText('249-composicion-hyperframes.md'), factory: ['e41cdfe3a978f32b', '79310ce4ce27c3d6', '6e22e37e04dac557', '89fde6cdd9ce2d5b', '9131ac6b1355396b', '6d5a29f8b92ede05', 'cae3881ef9c5aaad', '0bbbac3bccc900d9', '9e6291913ddd5f96', 'f4b3e04724b8ab92', '724d34e318fab772', 'deb66a25ebbc121a'] },
  [skill(AUDIO_SKILL)]: { text: assetText('249-audio-de-la-pieza.md'), factory: ['4f1a3eafaaaf8fda', 'e8b1986ca6dea8a1'] },
  [skill(RECORDED_SKILL)]: { text: assetText('249-edicion-hyperframes.md'), factory: ['f945818a09154cb3'] },
};
/** Lo que no existía. Si alguien ya creó uno con ese nombre, es suyo. */
const NEW: Record<string, string> = {
  [agent('explorador')]: assetText('249-explorador.md'),
  [agent('critico')]: assetText('249-critico.md'),
  [skill(SLIDES_SKILL)]: assetText('249-composicion-de-laminas.md'),
};
/** La skill de la foto prometía una mirada del servidor que ya no existe: ahora el productor ve la lámina mientras la compone. */
const PHOTO_SKILL = /\/skills\/post-foto-[^/]+\/.+\.md$/;
const VISUAL_PASS = [/Después del primer render el servidor te pide un pase visual:[^\n]*/, /En el pase visual miras el render con `Read`[^\n]*/];
const LOOK = 'Al componerla miras la lámina con la herramienta `ver` y corriges lo que no funcione antes de entregar.';
const COORDINATOR = agent('coordinador');
/** Lo que el coordinador sabe que puede cambiar de un agente, antes de que cada uno llevara sus topes. */
const BEFORE_LIMITS = 'su modelo, su esfuerzo, sus turnos y sus skills';
const WITH_LIMITS = 'su modelo (`model`), su esfuerzo (`effort`), sus topes de turnos, minutos y dólares (`maxTurns`, `maxMinutes` y `maxBudgetUsd`), si está encendido (`enabled`) y sus skills';

const unix = (text: string) => text.replace(/\r\n/g, '\n');
const fingerprint = (text: string) => createHash('sha256').update(unix(text).trim()).digest('hex').slice(0, 16);

/** La skill de láminas, para quien produce un post, un carrusel o una story de foto. */
function withSlides(manifest: string): string {
  return ['post', 'carrusel', 'story'].reduce((text, format) => {
    if (parseManifest(text).productor?.[format]?.includes(SLIDES_SKILL)) return text;
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    return withSectionEntry(text.split(/\r?\n/), 'productor', `- ${format}: ${SLIDES_SKILL}`)?.join(eol) ?? text;
  }, manifest);
}

export const libertadCreativa: WorkspaceUpdate = {
  number: 249,
  title: 'Los agentes y las skills de la app dicen el objetivo y el motivo; las láminas se componen con su propia skill',
  apply({ read, write, list }) {
    for (const [path, { text, factory }] of Object.entries(REWRITTEN)) {
      const before = read(path);
      if (before !== null && factory.includes(fingerprint(before))) write(path, text);
    }
    for (const [path, text] of Object.entries(NEW)) if (read(path) === null) write(path, text);
    const coordinator = read(COORDINATOR);
    if (coordinator?.includes(BEFORE_LIMITS)) write(COORDINATOR, coordinator.replace(BEFORE_LIMITS, WITH_LIMITS));
    for (const path of [...list('.claude/skills'), ...list('bases/perfiles')]) {
      const before = PHOTO_SKILL.test(path) ? read(path) : null;
      const after = before && VISUAL_PASS.reduce((text, pass) => text.replace(pass, LOOK), before);
      if (after && after !== before) write(path, after);
    }
    const design = read(DESIGN_SKILL);
    if (design && unix(design).includes(unix(STORY_PHOTO_STEP).trim())) write(DESIGN_SKILL, unix(design).replace(unix(STORY_PHOTO_STEP).trim(), unix(STORY_STEP).trim()));
    const manifest = read(MANIFEST_PATH);
    const after = manifest && withSlides(manifest);
    if (after && after !== manifest) write(MANIFEST_PATH, after);
  },
};
