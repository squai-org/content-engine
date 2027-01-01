/**
 * Los modelos que se pueden elegir con la versión comprobada de Claude Code (`deploy/claude-code.version`). A qué modelo
 * lleva cada alias y qué esfuerzos envía se comprobaron en esa versión: `npm run comprobar-claude` lo repite sin gastar. Al
 * cambiar de versión se repasa esta lista. Con otra versión no se ofrece ninguno.
 *
 * Fable no está: sin nadie en la consola, Claude Code puede cobrarlo aparte del plan sin preguntar
 * (https://code.claude.com/docs/en/model-config#fable-and-usage-credits).
 */
import { CHECKED_VERSION, installedVersion } from './claude-version.ts';
import { consoleProblem } from './sala.ts';
import { type Adapter, EFFORTS, type OfferedModel } from './domain.ts';

const can: OfferedModel['can'] = { tools: true, media: ['imagen', 'pdf'], structured: true, session: true };

export const CLAUDE_MODELS: OfferedModel[] = [
  { id: 'opus', name: 'Opus 5.6', resolves: ['claude-opus-5-6'], efforts: EFFORTS, can },
  { id: 'sonnet', name: 'Sonnet 5.6', resolves: ['claude-sonnet-5-6'], efforts: EFFORTS, can },
  { id: 'haiku', name: 'Haiku 5.5', resolves: ['claude-haiku-5-5'], efforts: EFFORTS, can },
];

export async function claudeAdapter(bin: string): Promise<Adapter> {
  const version = await installedVersion(bin);
  return { name: 'claude-code', version: version ?? '', models: version === CHECKED_VERSION ? CLAUDE_MODELS : [], console: version === CHECKED_VERSION && (await consoleProblem()) === null };
}
