import { profileDir, SQUAI } from '../domain.ts';
import { assetText } from './assets.ts';

/** La skill con que se revisa el tono de un texto ya escrito. */
export const COPY_REVIEW = 'revision-de-copy';
export const copyReview = (read: (path: string) => string | null): string => read(`.claude/skills/${COPY_REVIEW}/SKILL.md`) ?? assetText('294-revision-de-copy.md');

/** Cada perfil parte de la personalización general y luego puede editarla por separado. */
export function profileCriteria(id: string, read: (path: string) => string | null): Record<string, string> {
  const files: Record<string, string> = { [`${profileDir(id)}/skills/${COPY_REVIEW}/SKILL.md`]: copyReview(read) };
  for (const name of ['investigacion-semanal', 'revision-visual', 'criterios-de-pieza', 'rendimiento']) {
    const shared = read(`.claude/skills/${name}/SKILL.md`);
    let text = shared ?? assetText(`247-${name}.md`);
    if (shared === null && id === SQUAI.id && name === 'investigacion-semanal') {
      text += assetText('247-investigacion-squai.md');
    }
    files[`${profileDir(id)}/skills/${name}/SKILL.md`] = text;
  }
  return files;
}
