import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { withContract } from './agents.ts';
import { catalog, type CatalogSource } from './catalogo.ts';
import type { Context } from './context.ts';
import {
  type CatalogOption,
  InputError,
  SISTEMA_DE_VIDEO,
  SKILL_CATEGORIES,
  type SkillConversation,
  type SkillDraft,
  type SkillImpact,
  type SkillMode,
  type SkillState,
  type SkillTurn,
  SQUAI,
  screenZone,
  type TemplateChat,
} from './domain.ts';
import { profileFiles } from './initial-files.ts';
import { readValues, valueBlock } from './valores.ts';

/**
 * La sección Skills (ADR 0004): editar o crear una entrada del catálogo con su propio chat Claude. Cada skill
 * tiene un borrador fuera del catálogo, que ningún agente lee; activarlo escribe el SKILL.md con su versión y
 * el historial conserva las anteriores. Las piezas aprobadas guardan la versión y las instrucciones con las que
 * se aprobaron, así que activar no las cambia. El chat reusa el transporte del chat de plantillas (turnos en
 * segundo plano, uno a la vez, cancelables, propuestas que la persona aplica) con sesiones, documento y
 * operaciones propias: la propuesta es el SKILL.md completo, y no ve plantillas, marca ni otras conversaciones.
 */

type Ctx = Pick<Context, 'store' | 'workspace' | 'executor' | 'log' | 'config' | 'catalog' | 'capabilities' | 'media'>;

export const EDITOR = 'editor-skills';
const ID = /^[a-z0-9][a-z0-9-]*$/;
const HISTORY_TURNS = 8;
const HISTORY_CHARS = 1000;
const MAX_REQUEST = 4000;
const MAX_TEXT = 50_000;
/** Los videos que se aceptan como referencia y cuántos frames se le muestran a Claude. */
export const REFERENCE_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.webm'];
const REFERENCE_FRAMES = 8;

const TURN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['message', 'skill'],
  properties: { message: { type: 'string' }, skill: { type: 'string' } },
};

/** Lo que el chat muestra en los turnos anteriores de cómo terminó cada uno. */
const OUTCOME: Record<SkillTurn['status'], string> = {
  running: 'en curso',
  proposed: 'propuesta sin aplicar',
  answered: 'sin cambios',
  applied: 'aplicada',
  discarded: 'descartada',
  failed: 'falló',
  cancelled: 'cancelada',
};

function skillId(skill: string): string {
  if (!ID.test(skill)) throw new InputError('El identificador de la skill va en minúsculas, números y guiones.');
  return skill;
}

/** La entrada activa de la skill en el catálogo del workspace, si existe. */
function activeEntry(ctx: Ctx, skill: string): CatalogOption | null {
  return catalog([ctx.workspace.catalog], ctx.capabilities).find((option) => option.id === skill) ?? null;
}

const entryPath = (ctx: Ctx, skill: string) => activeEntry(ctx, skill)?.path ?? `catalogo/${skill}/SKILL.md`;

// ---- Referencias ----

const referenceDir = (ctx: Ctx, skill: string) => join(ctx.config.dataDir, 'skills', skill);

export function references(ctx: Ctx, skill: string): string[] {
  const dir = referenceDir(ctx, skillId(skill));
  return existsSync(dir) ? readdirSync(dir).filter((name) => REFERENCE_EXTENSIONS.includes(extname(name).toLowerCase())).sort() : [];
}

function reference(ctx: Ctx, skill: string, name: string): Buffer | null {
  return references(ctx, skill).includes(name) ? readFileSync(join(referenceDir(ctx, skill), name)) : null;
}

/** Guarda un video de referencia que aporta la persona. No llama a Claude: analizarlo es parte de un turno. */
export function addReference(ctx: Ctx, skill: string, originalName: string, content: Uint8Array): string {
  const extension = extname(originalName).toLowerCase();
  if (!REFERENCE_EXTENSIONS.includes(extension)) throw new InputError(`La referencia es un video ${REFERENCE_EXTENSIONS.join(', ')}.`);
  if (!content.byteLength) throw new InputError('El video está vacío.');
  const name = `referencia-${references(ctx, skill).length + 1}${extension}`;
  mkdirSync(referenceDir(ctx, skill), { recursive: true });
  writeFileSync(join(referenceDir(ctx, skill), name), content);
  return name;
}

// ---- Borrador, vista previa e impacto ----

/** Las fuentes del catálogo con `text` en lugar de la entrada de la skill: así se lee el borrador sin activarlo. */
function withDraft(ctx: Ctx, skill: string, path: string, text: string): CatalogSource[] {
  return ctx.catalog.map((source) =>
    source === ctx.workspace.catalog
      ? {
          entries: () => [...source.entries().filter((entry) => entry.path !== path), { path, text }],
          file: (from, name) => source.file(from, name) ?? (from === path ? reference(ctx, skill, name) : null),
        }
      : source,
  );
}

function preview(ctx: Ctx, skill: string, text: string): CatalogOption | null {
  const path = entryPath(ctx, skill);
  return catalog(withDraft(ctx, skill, path, text), ctx.capabilities).find((option) => option.path === path) ?? null;
}

/** Quién usa la skill, sin llamar a Claude ni cambiar nada. */
export function impact(ctx: Ctx, skill: string): SkillImpact {
  const fixed = `fijo:${skill}` as SkillMode;
  const preferences = ctx.store.listProfiles().flatMap((profile) => {
    const { formats, networks } = ctx.store.getSkillPreferences(profile.id);
    return [
      ...Object.entries(formats).filter(([, modes]) => Object.values(modes ?? {}).includes(fixed)).map(([format]) => `${profile.name} · ${format}`),
      ...Object.entries(networks).flatMap(([network, byFormat]) =>
        Object.entries(byFormat ?? {}).filter(([, modes]) => Object.values(modes ?? {}).includes(fixed)).map(([format]) => `${profile.name} · ${network} · ${format}`),
      ),
    ];
  });
  const pending: string[] = [];
  const approved: string[] = [];
  for (const item of ctx.store.listItems()) {
    const used = item.spec?.skills?.find((choice) => choice.option === skill);
    if (item.approved_at && used) approved.push(`${item.title} (aprobada con la versión ${used.version})`);
    else if (!item.approved_at && (Object.values(item.skill_overrides).includes(fixed) || Object.values(item.spec?.skill_proposals ?? {}).some((proposal) => proposal?.option === skill))) {
      pending.push(item.title);
    }
  }
  return { preferences, pending, approved };
}

export function state(ctx: Ctx, skill: string): SkillState {
  skillId(skill);
  const draft = ctx.store.getSkillDraft(skill);
  return {
    skill,
    active: activeEntry(ctx, skill),
    draft,
    preview: draft ? preview(ctx, skill, draft.text) : null,
    versions: ctx.workspace.catalog.versions(entryPath(ctx, skill)),
    references: references(ctx, skill),
    impact: impact(ctx, skill),
  };
}

/** El SKILL.md con que nace una skill nueva: lo justo para que la persona o Claude lo completen. */
function starter(skill: string): string {
  return [
    '---',
    `name: ${skill}`,
    'description: ',
    'version: 1.0.0',
    `categoria: ${Object.keys(SKILL_CATEGORIES)[0]}`,
    'formatos: reel, motion, story',
    'capacidades: ',
    'origen: propia',
    'licencia: propia',
    'ejemplo: ',
    '---',
    '',
    'Instrucciones creativas: cuándo usarla, ritmo, composición y estilo.',
    '',
  ].join('\n');
}

/** Empieza el borrador: de la versión activa, o de una plantilla mínima si la skill es nueva. */
export function startDraft(ctx: Ctx, skill: string): SkillState {
  skillId(skill);
  if (!ctx.store.getSkillDraft(skill)) {
    const path = entryPath(ctx, skill);
    const active = activeEntry(ctx, skill) ? ctx.workspace.catalog.entries().find((entry) => entry.path === path)?.text : null;
    ctx.store.saveSkillDraft(skill, active ?? starter(skill), null);
  }
  return state(ctx, skill);
}

function draftOf(ctx: Ctx, skill: string): SkillDraft {
  const draft = ctx.store.getSkillDraft(skillId(skill));
  if (!draft) throw new InputError('Esa skill no tiene borrador.', 404);
  return draft;
}

function save(ctx: Ctx, skill: string, text: unknown, revision: unknown, restoredFrom: number | null = null): SkillState {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) throw new InputError(`El borrador es el SKILL.md completo (hasta ${MAX_TEXT} caracteres).`);
  const draft = draftOf(ctx, skill);
  if (revision !== draft.revision || !ctx.store.saveSkillDraft(skill, text, draft.revision, restoredFrom)) {
    throw new InputError(`El borrador cambió: está en la revisión ${draft.revision}. Recarga antes de guardar.`, 409);
  }
  return state(ctx, skill);
}

export const edit = (ctx: Ctx, skill: string, body: { text?: unknown; revision?: unknown }) => save(ctx, skill, body.text, body.revision);

/** Lleva una versión activada antes al borrador; no cambia el catálogo hasta activarla. */
export function restore(ctx: Ctx, skill: string, body: { version?: unknown; revision?: unknown }): SkillState {
  const version = Number(body.version);
  const text = Number.isInteger(version) ? ctx.workspace.catalog.version(entryPath(ctx, skillId(skill)), version) : null;
  if (text === null) throw new InputError('No existe esa versión de la skill.', 404);
  if (!ctx.store.getSkillDraft(skill)) startDraft(ctx, skill);
  return save(ctx, skill, text, body.revision ?? draftOf(ctx, skill).revision, version);
}

const versionNumber = (version: string) => version.split('.').map(Number);
function newer(next: string, current: string): boolean {
  const [a, b] = [versionNumber(next), versionNumber(current)];
  for (let index = 0; index < 3; index++) if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) > (b[index] ?? 0);
  return false;
}

/**
 * Activa el borrador: el catálogo lo lee igual que a cualquier entrada y lo rechaza si está mal declarado o si el
 * motor no lo ejecuta en ningún formato. La versión tiene que ser mayor que la activa: las piezas aprobadas se
 * identifican por ella. El ejemplo puede ser un video de referencia, que se copia junto a la entrada.
 */
export function activate(ctx: Ctx, skill: string, body: { revision?: unknown }): SkillState {
  const draft = draftOf(ctx, skill);
  if (body.revision !== draft.revision) throw new InputError(`El borrador cambió: está en la revisión ${draft.revision}. Recarga antes de activarlo.`, 409);
  const option = preview(ctx, skill, draft.text);
  if (!option) throw new InputError('El borrador no es una entrada del catálogo.');
  const problems = [
    ...(option.id !== skill ? [`name tiene que ser ${skill}.`] : []),
    ...option.reasons.filter((reason) => !reason.startsWith('En ')),
  ];
  const active = activeEntry(ctx, skill);
  if (active && option.version && !newer(option.version, active.version)) problems.push(`La versión tiene que ser mayor que la activa (${active.version}).`);
  if (!problems.length && !option.executable.length) problems.push(`El motor no la ejecuta en ningún formato. ${option.reasons.join(' ')}`);
  if (problems.length) throw new InputError(`No se puede activar: ${problems.join(' ')}`);
  const path = option.path;
  if (!ctx.workspace.catalog.file(path, option.example)) ctx.workspace.catalog.attach(path, option.example, reference(ctx, skill, option.example) as Buffer);
  ctx.workspace.catalog.write(path, draft.text);
  ctx.store.deleteSkillDraft(skill);
  ctx.log.info('skills', `Se activó la versión ${option.version} de la skill ${skill}.`, { details: { skill, version: option.version } });
  return state(ctx, skill);
}

/** Descarta el borrador: el catálogo queda como estaba. */
export function discardDraft(ctx: Ctx, skill: string): SkillState {
  draftOf(ctx, skill);
  ctx.store.deleteSkillDraft(skill);
  return state(ctx, skill);
}

// ---- Chat ----

/** Los turnos en curso de cada servidor, por conversación: uno a la vez, cancelable. */
const inFlight = new WeakMap<Ctx['store'], Map<string, { turn: number; controller: AbortController }>>();
function running(ctx: Ctx) {
  let map = inFlight.get(ctx.store);
  if (!map) inFlight.set(ctx.store, (map = new Map()));
  return map;
}

function chatOf(ctx: Ctx, skill: string, id: string): TemplateChat {
  const chat = ctx.store.listSkillChats(skillId(skill), id)[0];
  if (!chat) throw new InputError('No existe esa conversación.', 404);
  return chat;
}

function turnOf(ctx: Ctx, skill: string, id: string): SkillTurn {
  const turn = /^\d+$/.test(id) ? ctx.store.getSkillTurn(skillId(skill), Number(id)) : null;
  if (!turn) throw new InputError('No existe ese turno.', 404);
  return turn;
}

export const chats = (ctx: Ctx, skill: string): TemplateChat[] => ctx.store.listSkillChats(skillId(skill));
export const startChat = (ctx: Ctx, skill: string): TemplateChat => ctx.store.createSkillChat(skillId(skill));

/** La conversación con sus turnos. Un turno en curso que este servidor ya no atiende quedó cortado por un reinicio. */
export function conversation(ctx: Ctx, skill: string, id: string): SkillConversation {
  const chat = chatOf(ctx, skill, id);
  for (const turn of ctx.store.listSkillTurns(chat.id)) {
    if (turn.status === 'running' && running(ctx).get(chat.id)?.turn !== turn.id) {
      ctx.store.updateSkillTurn(turn.id, 'running', { status: 'failed', error: 'Se interrumpió: el servidor se reinició mientras Claude respondía. Vuelve a pedirlo.' });
    }
  }
  return { chat, turns: ctx.store.listSkillTurns(chat.id) };
}

const clip = (text: string) => (text.length > HISTORY_CHARS ? `${text.slice(0, HISTORY_CHARS)}…` : text);

/** El sistema de video inicial: la zona segura con que se marcan los frames de una referencia, sin perfil. */
const zone = () => {
  const [, text] = Object.entries(profileFiles(SQUAI.id)).find(([path]) => path.endsWith(`/${SISTEMA_DE_VIDEO.document}`)) ?? [];
  return screenZone(readValues(SISTEMA_DE_VIDEO, SISTEMA_DE_VIDEO.document, text ?? null));
};

/** Los frames de la referencia, repartidos en su duración; lanza si el video no se puede leer. */
async function referenceFrames(ctx: Ctx, skill: string, turn: SkillTurn, signal: AbortSignal) {
  const source = join(referenceDir(ctx, skill), turn.reference as string);
  if (!existsSync(source)) throw new Error(`No está el video de referencia ${turn.reference}.`);
  const folder = join(referenceDir(ctx, skill), 'analisis', String(turn.id));
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const normalized = join(folder, 'referencia.mp4');
  const duration = await ctx.media.normalize(source, normalized, signal);
  const instants = Array.from({ length: REFERENCE_FRAMES }, (_, index) => ({
    element: 'referencia',
    at: Math.round(((duration * (index + 0.5)) / REFERENCE_FRAMES) * 100) / 100,
  }));
  const frames = await ctx.media.frames(normalized, instants, folder, zone(), signal);
  return { folder, duration, frames };
}

/** El encargo del turno: lo justo para editar esta skill, sin plantillas, marca ni otras conversaciones. */
function brief(ctx: Ctx, skill: string, draft: SkillDraft, turn: SkillTurn, history: SkillTurn[], analysis: Awaited<ReturnType<typeof referenceFrames>> | null): string {
  const active = activeEntry(ctx, skill);
  const option = preview(ctx, skill, draft.text);
  return [
    `Editas la skill de video «${skill}» del catálogo, compartido por los perfiles. ${active ? `La versión activa es ${active.version}.` : 'Es nueva: todavía no está en el catálogo.'}`,
    `Borrador (SKILL.md, revisión ${draft.revision}):\n${draft.text}`,
    [
      'El bloque inicial declara name, description, version, categoria, formatos, capacidades, recursos (opcional), origen (procedencia), licencia, ejemplo y parametros.<clave>: valor; el texto después del bloque son las instrucciones creativas.',
      `Funciones: ${Object.keys(SKILL_CATEGORIES).join(', ')}.`,
      `Capacidades que tiene el motor:\n${ctx.capabilities.map((adapter) => `- ${adapter.id} (${adapter.formats.join(', ')}): ${adapter.description}`).join('\n')}`,
      'Una instrucción por sí sola no implementa un efecto: pide solo esas capacidades y, si lo pedido necesita otra, dilo en el mensaje.',
    ].join('\n'),
    option?.reasons.length ? `Lo que el catálogo dice hoy del borrador:\n${option.reasons.map((reason) => `- ${reason}`).join('\n')}` : '',
    analysis
      ? [
          `Video de referencia ${turn.reference} (${analysis.duration.toFixed(1)} s). Mira con \`Read\` sus frames, en orden:`,
          ...analysis.frames.map((frame) => `- ${frame.at.toFixed(2)} s: \`${frame.path}\``),
          `Propón instrucciones de ritmo (cortes y duración de los planos), composición (encuadre, zonas, jerarquía) y estilo. Si quieres usarlo como ejemplo de la entrada, pon ejemplo: ${turn.reference}. En origen di que sale de esa referencia.`,
        ].join('\n')
      : '',
    history.length
      ? `Conversación anterior:\n${history.map((past) => `Persona: ${clip(past.request)}\nClaude (${OUTCOME[past.status]}): ${clip(past.reply || past.error || '')}`).join('\n')}`
      : '',
    `Pedido: ${turn.request}`,
    'Responde con `message` (qué propones y qué capacidades faltarían, en español, breve) y `skill` (el SKILL.md completo propuesto, o vacío si solo respondes).',
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function respond(ctx: Ctx, skill: string, draft: SkillDraft, turn: SkillTurn, history: SkillTurn[], signal: AbortSignal) {
  const settle = (changes: Parameters<Ctx['store']['updateSkillTurn']>[2]) => ctx.store.updateSkillTurn(turn.id, 'running', changes);
  let analysis: Awaited<ReturnType<typeof referenceFrames>> | null = null;
  try {
    if (turn.reference) {
      settle({ progress: 'Analiza la referencia' });
      try {
        analysis = await referenceFrames(ctx, skill, turn, signal);
      } catch (error) {
        throw new Error(`No pude analizar la referencia: ${(error as Error).message}`);
      }
    }
    const output = await ctx.executor({
      agent: EDITOR,
      prompt: withContract(brief(ctx, skill, draft, turn, history, analysis), TURN_SCHEMA),
      schema: TURN_SCHEMA,
      ...ctx.workspace.agentSettings(EDITOR),
      cwd: ctx.workspace.root,
      ...(analysis && { dirs: [analysis.folder] }),
      signal,
      onEvent: (event) => {
        const progress = event.kind === 'tool' ? `Usa ${event.name}` : event.kind === 'thinking' ? 'Piensa' : event.kind === 'text' ? 'Escribe la propuesta' : '';
        if (progress) settle({ progress });
      },
      onUsage: (usage) => ctx.store.addSkillTurnCost(turn.id, usage.cost_usd),
    });
    if (signal.aborted) return;
    const answer = output as { message?: unknown; skill?: unknown } | null;
    if (typeof answer?.message !== 'string' || typeof answer.skill !== 'string') throw new Error('Claude devolvió una respuesta inválida: falta el mensaje o la skill.');
    const proposal = answer.skill.trim() ? `${answer.skill.trim()}\n` : null;
    if (proposal && valueBlock(proposal) === null) throw new Error('Claude propuso una skill sin el bloque de la entrada (--- … ---).');
    if (proposal && proposal.length > MAX_TEXT) throw new Error('Claude propuso una skill demasiado larga.');
    settle({ status: proposal ? 'proposed' : 'answered', reply: answer.message, proposal, progress: '' });
  } catch (error) {
    if (signal.aborted) return;
    const reason = (error as Error).message;
    ctx.log.error('skills.chat', `El turno ${turn.id} de la skill ${skill} falló: ${reason}`, { details: { skill, turn: turn.id } });
    settle({ status: 'failed', error: reason, progress: '' });
  } finally {
    if (analysis) rmSync(analysis.folder, { recursive: true, force: true });
  }
}

/** Empieza un turno sobre el borrador en `revision`, con un video de referencia opcional. Claude responde en segundo plano. */
export function ask(ctx: Ctx, skill: string, chatId: string, body: { request?: unknown; revision?: unknown; reference?: unknown }): SkillTurn {
  const chat = chatOf(ctx, skill, chatId);
  const request = typeof body.request === 'string' ? body.request.trim() : '';
  if (!request || request.length > MAX_REQUEST) throw new InputError(`Escribe el pedido (hasta ${MAX_REQUEST} caracteres).`);
  const draft = draftOf(ctx, skill);
  if (body.revision !== draft.revision) {
    throw new InputError(`El borrador cambió: está en la revisión ${draft.revision}. Recarga para pedírselo a Claude sobre los cambios recientes.`, 409);
  }
  const ref = body.reference ?? null;
  if (ref !== null && (typeof ref !== 'string' || !references(ctx, skill).includes(ref))) throw new InputError('Esa referencia no está en la skill.');
  if (running(ctx).has(chat.id)) throw new InputError('Claude todavía responde el turno anterior.', 409);
  const history = ctx.store.listSkillTurns(chat.id).slice(-HISTORY_TURNS);
  const turn = ctx.store.addSkillTurn(chat.id, request, draft.revision, ref);
  const controller = new AbortController();
  running(ctx).set(chat.id, { turn: turn.id, controller });
  void respond(ctx, skill, draft, turn, history, controller.signal).finally(() => running(ctx).delete(chat.id));
  return turn;
}

/** Corta el turno en curso: el borrador no cambia. */
export function cancel(ctx: Ctx, skill: string, id: string): SkillTurn {
  const turn = turnOf(ctx, skill, id);
  if (!ctx.store.updateSkillTurn(turn.id, 'running', { status: 'cancelled', progress: '' })) throw new InputError('Ese turno ya terminó.', 409);
  const current = running(ctx).get(turn.chat_id);
  if (current?.turn === turn.id) current.controller.abort();
  return turnOf(ctx, skill, id);
}

/** Pone la propuesta en el borrador que tiene la persona en `revision`. */
export function apply(ctx: Ctx, skill: string, id: string, revision: unknown): SkillState {
  const turn = turnOf(ctx, skill, id);
  if (turn.status !== 'proposed' || !turn.proposal) throw new InputError('Ese turno no tiene una propuesta por aplicar.', 409);
  const result = save(ctx, skill, turn.proposal, revision);
  ctx.store.updateSkillTurn(turn.id, 'proposed', { status: 'applied' });
  return result;
}

export function discard(ctx: Ctx, skill: string, id: string): SkillTurn {
  const turn = turnOf(ctx, skill, id);
  if (!ctx.store.updateSkillTurn(turn.id, 'proposed', { status: 'discarded' })) throw new InputError('Ese turno no tiene una propuesta por descartar.', 409);
  return turnOf(ctx, skill, id);
}
