import { profileDir, SQUAI } from '../domain.ts';
import { assetText } from './assets.ts';

/** Una skill general personalizada conserva la prioridad que tenía antes de la actualización. */
export function profileCriteria(id: string, exists: (path: string) => boolean): Record<string, string> {
  const files: Record<string, string> = {};
  for (const name of ['investigacion-semanal', 'revision-visual', 'criterios-de-pieza']) {
    if (exists(`.claude/skills/${name}/SKILL.md`)) continue;
    let text = assetText(`247-${name}.md`);
    if (id === SQUAI.id && name === 'investigacion-semanal') {
      text += assetText('247-investigacion-squai.md');
    }
    files[`${profileDir(id)}/skills/${name}/SKILL.md`] = text;
  }
  return files;
}
