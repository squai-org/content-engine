import { withContract } from './agents.ts';
import type { Context } from './context.ts';
import { fieldsOf, InputError, type Operation, parseDocument, slidesOf } from './domain.ts';
import { designsBrief, found, PRODUCER } from './visual-templates.ts';

/**
 * Las pruebas con IA de una plantilla visual (decisiones D25 y D31 de #120): ejemplos nuevos que escribe Claude
 * con las mismas skills de generación del productor. Son opcionales por perfil, empiezan apagadas y solo corren
 * cuando la persona las pide: abrir, guardar, publicar o cambiar una skill no las disparan. El ejemplo vuelve
 * como operaciones `sample` que el editor aplica al borrador; el diseño y la versión activa no cambian.
 */

type Ctx = Pick<Context, 'store' | 'workspace' | 'executor'>;

const SAMPLE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['slides'],
  properties: {
    slides: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['design', 'values'],
        properties: { design: { type: 'string' }, values: { type: 'object', additionalProperties: { type: 'string' } } },
      },
    },
  },
};

/** Activa o apaga las pruebas con IA del perfil. */
export function setEnabled(ctx: Pick<Context, 'store'>, profile: string, enabled: unknown): { enabled: boolean } {
  if (typeof enabled !== 'boolean') throw new InputError('enabled es true o false.');
  ctx.store.setAiTests(profile, enabled);
  return { enabled };
}

/**
 * Pide a Claude un ejemplo nuevo para cada lámina del diseño `document` (el que ve el editor) con las bases y skills
 * de generación del productor. Rechaza el pedido si el perfil no activó las pruebas con IA. Devuelve las
 * operaciones `sample` de las láminas del diseño, solo con sus campos.
 */
export async function sample(ctx: Ctx, profile: string, name: string, input: unknown): Promise<{ operations: Operation[] }> {
  if (!ctx.store.getAiTests(profile)) {
    throw new InputError('Las pruebas con IA están desactivadas para este perfil: actívalas para pedir ejemplos a Claude.', 409);
  }
  found(ctx, profile, name);
  const document = parseDocument(input);
  const { format } = document.formats[0];
  const files = ctx.workspace.profile(profile);
  const { bases, skills } = files.agentContext(PRODUCER, format);
  const own = files.read('skills', name);
  const context = [...bases, ...skills, ...(own?.trim() ? [{ name, text: own }] : [])].map((entry) => `## ${entry.name}\n\n${entry.text}`);
  const prompt = [
    ...context,
    `Escribe un ejemplo realista de ${format} del perfil ${ctx.store.getProfile(profile)?.name ?? profile} para probar su plantilla visual: un contenido por diseño de lámina, como lo escribiría el productor con estas skills y con los largos que piden.`,
    designsBrief(document, `${name}.html`),
    'En `slides` va un elemento por diseño: `design` es su id y `values` el texto de cada campo que muestra, por id. Una imagen va vacía.',
  ].join('\n\n');
  const output = (await ctx.executor({
    agent: PRODUCER,
    prompt: withContract(prompt, SAMPLE_SCHEMA),
    schema: SAMPLE_SCHEMA,
    ...ctx.workspace.agentSettings(PRODUCER),
    cwd: ctx.workspace.root,
  })) as { slides?: unknown } | null;
  const ids = new Set(fieldsOf(document).map((field) => field.id));
  const designs = new Set(slidesOf(document).map((slide) => slide.id));
  const answers = Array.isArray(output?.slides) ? output.slides : [];
  const operations = answers.flatMap((entry): Operation[] => {
    const { design, values } = (entry ?? {}) as { design?: unknown; values?: unknown };
    if (typeof design !== 'string' || !designs.has(design) || typeof values !== 'object' || values === null) return [];
    const kept = Object.entries(values).filter((pair): pair is [string, string] => ids.has(pair[0]) && typeof pair[1] === 'string');
    return [{ op: 'sample', slide: design, values: Object.fromEntries(kept) }];
  });
  if (!operations.length) throw new Error('Claude no devolvió un ejemplo para ninguna lámina del diseño.');
  return { operations };
}
