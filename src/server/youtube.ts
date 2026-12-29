import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ask, contextBrief, type Run } from './agents.ts';
import type { AssignmentKind } from './assignments.ts';
import type { Context } from './context.ts';
import type { NewProposal } from './coordination-store.ts';
import { type Assignment, InputError, type Job, resourceKey } from './domain.ts';
import { serveTools } from './mcp.ts';
import { citeOf, requireCited } from './citas.ts';
import { resourceRefs } from './resources.ts';
import type { Materials } from './web-sources.ts';
import type { ActionKind } from './proposals.ts';
import { compositionFolder, deliveryProblems, RECORDING, RECORDING_TRANSCRIPT } from './composicion.ts';
import { gsapPath } from './render.ts';
import { reviewServer } from './revision.ts';
import { VIDEO_ASSETS } from './workspace.ts';
import { dropWork, inputsOf, outputOf, withStorage, workOf } from './youtube-storage.ts';
import { assemble, finish, frameTool, InvalidComposition, type Mix, renderWindow, stageAngles, validateMix, WINDOW_SECONDS } from './youtube-render.ts';
import { footage, scriptPath } from './youtube-material.ts';
import { analyze, type Plan, scriptSchema, syncHints, validate } from './youtube-plan.ts';

type Edit = { profile: string; script: string; plan: Plan; preview?: string };
type Inputs = {
  instructions: string;
  components: { name: string; content: string }[];
  library: { key: string; name: string; mime: string; description?: string }[];
};

function capture(ctx: Context, script: Assignment, instructions: string): Inputs {
  const files = ctx.workspace.profile(script.profile_id);
  const message = ctx.store.conversations.messages(script.conversation_id).find(m => m.id === script.message_id);
  const cited = [script.brief, ...(message?.refs ?? []).filter(ref => ref.kind === 'recurso').map(citeOf)].join('\n');
  const keys = resourceRefs(cited);
  const resources = files.resources.list().filter(resource => !keys.some(key => key.startsWith(resource.id + '-v')));
  if (keys.length) {
    requireCited(ctx, script.profile_id, keys.map(key => 'recurso:' + key).join('\n'));
    for (const key of keys) resources.push(files.resources.read(key).resource);
  }
  return {
    instructions,
    components: files.list('componentes').map(name => ({ name, content: files.read('componentes', name) ?? '' })),
    library: resources.map(resource => ({
      key: resourceKey(resource), name: resource.name, mime: resource.mime, description: resource.description,
    })),
  };
}

const folderOf = (ctx: Context, task: Assignment) => compositionFolder({ dataDir: workOf(ctx, task.id) });

function current(ctx: Context, profile: string, id: string) {
  const script = ctx.store.coordination.assignment(profile, id);
  if (!script || script.kind !== 'guion-youtube') return null;
  return ctx.store.coordination.assignments(script.conversation_id).filter(a => a.kind === script.kind).at(-1)?.id === id ? script : null;
}

function requireCurrent(ctx: Context, profile: string, id: string) {
  const script = current(ctx, profile, id);
  if (!script) throw new InputError('Hay una revisión más reciente en este hilo.', 409);
  return script;
}

function proposeEdit(ctx: Context, assignment: Assignment, edit: Edit, detail: string): NewProposal {
  const { profile_id, conversation_id, message_id } = assignment;
  requireCurrent(ctx, profile_id, edit.script);
  return {
    profile_id, conversation_id, message_id, kind: 'montaje', target: 'youtube', expected_version: edit.script,
    item_id: null, payload: edit,
    summary: edit.preview
      ? { title: 'Corte completo de YouTube', detail, confirm: 'Aprobar corte y componer' }
      : { title: 'Guion de montaje de YouTube', detail, confirm: 'Aprobar guion y montar' },
  };
}

/** Solo el trabajador del montaje propone y solo la confirmación humana encola la etapa siguiente. */
export const approveEdit: ActionKind<Edit> = {
  prepare() { throw new InputError('El montaje se prepara desde sus grabaciones.'); },
  version: (ctx, profile, edit) => current(ctx, profile, edit.script)?.id ?? null,
  run(ctx, edit, id) {
    const kind = edit.preview ? 'final-youtube' : 'corte-youtube';
    const proposal = ctx.store.coordination.proposal(edit.profile, id);
    if (!proposal) throw new InputError('No existe la propuesta.');
    const { profile_id, conversation_id, message_id } = proposal;
    const script = requireCurrent(ctx, profile_id, edit.script);
    const brief = edit.preview ? script.brief : 'Montar la vista previa completa';
    const cited = ctx.store.conversations.messages(conversation_id).find(message => message.id === message_id)?.refs ?? [];
    const refs = cited.filter(ref => ref.version > 0).map(citeOf);
    requireCited(ctx, profile_id, [...refs, ...edit.plan.recursos.map(key => 'recurso:' + key)].join('\n'));
    ctx.store.coordination.assign({ profile_id, conversation_id, message_id, kind, brief, refs: [id], target: null },
      () => ctx.store.enqueue('montaje', 'productor', null) as Job);
    return edit.preview ? 'Corte aprobado. Composición en cola.' : 'Guion aprobado. Montaje en cola.';
  },
};

function instructions(run: Run, profile: string) {
  const files = run.ctx.workspace.profile(profile);
  const [skill] = files.stepSkills('youtube');
  if (!skill?.markdown) throw new InputError('Falta la skill de montaje. Revisa la entrada youtube del productor en el manifiesto.');
  return [contextBrief(run.ctx, run.job.agent, null, profile, 'youtube'), skill.markdown].join('\n\n');
}

function originals(ctx: Context, script: Assignment) {
  return footage(ctx, script.profile_id, script.conversation_id, script.refs.filter(id => !id.startsWith('guion:')));
}

const scriptTask: AssignmentKind = {
  agent: 'productor',
  async run(run, script, { server, references }, opened) {
    const { ctx } = run;
    const { profile_id, conversation_id, message_id, id, brief } = script;
    requireCurrent(ctx, profile_id, id);
    const base = instructions(run, profile_id);
    const inputs = capture(ctx, script, base);
    const sources = await analyze(run, script.id, originals(ctx, script));
    if (!sources) return { more: true };
    const dir = join(workOf(ctx, id), 'lectura');
    mkdirSync(dir, { recursive: true });
    const frames = await serveTools('originales', [frameTool(run, sources, dir)], error =>
      error instanceof InputError ? error.message : 'No pude extraer esa imagen.');
    try {
      writeFileSync(join(dir, 'biblioteca.json'), JSON.stringify(inputs.library, null, 2));
      const attached = script.refs.find(ref => ref.startsWith('guion:'));
      if (attached) copyFileSync(scriptPath(ctx, profile_id, conversation_id, attached.slice(6)), join(dir, 'guion.txt'));
      const previous = ctx.store.coordination.proposals(conversation_id).filter(p => p.kind === 'montaje').at(-1);
      if (previous) {
        const edit = previous.payload as Edit;
        const prior = ctx.store.coordination.assignment(profile_id, edit.script);
        const pistas = prior?.refs.filter(ref => !ref.startsWith('guion:')).map((ref, index) => ({
          anterior: index + 1, actual: sources.findIndex(source => source.id === ref) + 1 || null,
        }));
        writeFileSync(join(dir, 'anterior.json'), JSON.stringify({ pistas, plan: edit.plan }, null, 2));
      }
      const media = sources.map(({ name, words, duration, width, height, image, audio, rate }, index) => {
        const file = 'pista-' + (index + 1) + '.txt';
        const text = words.map(w => [w.start, w.end, w.text].join('\t')).join('\n');
        writeFileSync(join(dir, file), text);
        return { archivo: index + 1, name, duration, width, height, image, audio, rate, file, muestra: text.slice(0, 500) };
      });
      const prompt = [
        base, references.brief, 'Prepara el guion de montaje. Los tiempos se expresan en segundos. Las pistas se numeran desde 1.',
        'En pregunta deja una duda indispensable o vacío. Con pregunta devuelve cortes vacíos y ceros en los campos numéricos.',
        'Datos para leer con Read en ' + dir + ': transcripciones por pista (inicio, fin, palabra) y biblioteca.json. En recursos devuelve las claves key de las versiones que vas a necesitar para componer.',
        attached ? 'Guion aportado en guion.txt.' : '', previous ? 'Montaje anterior en anterior.json. Traduce sus índices con pistas.anterior → actual. null indica material retirado.' : '',
        JSON.stringify({ pedido: brief, mensaje: ctx.store.conversations.messages(conversation_id).find(m => m.id === message_id)?.text,
          pistas: media, sincronizacionPosible: syncHints(sources) }),
      ].join('\n');
      const plan = await ask<Plan & { pregunta: string }>(run, prompt, scriptSchema, {
        tools: ['Read', 'Skill'], dirs: [dir, ...references.dirs], skillsKey: 'youtube', servers: [server, frames.server, ...references.servers],
      });
      if (plan.pregunta?.trim()) return { question: plan.pregunta };
      validate(plan, sources);
      const keys = new Set(plan.recursos);
      inputs.library = inputs.library.filter(resource => keys.has(resource.key));
      if (inputs.library.length !== keys.size) throw new InputError('El montaje pidió un recurso ajeno a la Biblioteca del perfil.');
      mkdirSync(join(ctx.config.dataDir, 'montajes'), { recursive: true });
      writeFileSync(inputsOf(ctx, id), JSON.stringify(inputs));
      const list = plan.cortes.map(c => `${sources[c.video - 1].name} · ${c.inicio}–${(c.inicio + c.duracion).toFixed(3)} s · audio ${c.audios.map(a => sources[a.archivo - 1].name + ' @' + a.inicio).join(', ') || 'sin sonido'}${c.apoyo ? ' · apoyo ' + sources[c.apoyo.video - 1].name + ' @' + c.apoyo.inicio : ''}`);
      run.signal?.throwIfAborted();
      const proposal = proposeEdit(ctx, script, { profile: profile_id, script: id, plan }, [plan.guion, plan.decisiones, inputs.library.map(entry => entry.name).join(', '), list.join('\n')].filter(Boolean).join('\n\n'));
      const used = [...opened.values()].map(source => ({ ...source, reason: '' }));
      return { montage: true, proposal, note: 'Guion listo para revisar. Los originales siguen intactos.', used };
    } finally {
      frames.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
};

function approved(ctx: Context, task: Assignment) {
  const proposal = ctx.store.coordination.proposal(task.profile_id, task.refs[0]);
  if (!proposal || proposal.kind !== 'montaje' || proposal.conversation_id !== task.conversation_id || proposal.status !== 'confirmada') {
    throw new InputError('Falta la aprobación de esta versión del montaje.');
  }
  const edit = proposal.payload as Edit;
  if (!!edit.preview !== (task.kind === 'final-youtube')) throw new InputError('La etapa no coincide con la aprobación.');
  return { edit, script: requireCurrent(ctx, task.profile_id, edit.script) };
}

const previewTask: AssignmentKind = {
  agent: 'productor',
  needsReferences: () => false,
  async run(run, task) {
    const { ctx } = run;
    const { edit, script } = approved(ctx, task);
    const sources = await analyze(run, script.id, originals(ctx, script));
    if (!sources) return { more: true };
    const result = await assemble(run, task.id, sources, edit.plan, outputOf(ctx, task.id), true);
    if (!result) return { more: true };
    run.signal?.throwIfAborted();
    const proposal = proposeEdit(ctx, task, { ...edit, preview: task.id }, 'Revisa los cortes antes de componer. Para ajustarlos, indica el minuto y segundo en el chat.');
    return { montage: true, proposal, note: 'Vista previa completa · ' + result.duration.toFixed(2) + ' s', used: [] };
  },
};

type Composition = { revision: string; audio: Mix | null; duration: number; used: Assignment['used'] };

async function compose(run: Run, task: Assignment, { server, references }: Materials, script: Assignment, plan: Plan): Promise<Omit<Composition, 'used'> | null> {
  const { ctx, signal } = run;
  const inputs = JSON.parse(readFileSync(inputsOf(ctx, script.id), 'utf8')) as Inputs;
  const files = ctx.workspace.profile(task.profile_id);
  const folder = folderOf(ctx, task);
  const dir = folder.work(task.id);
  const recording = join(dir, RECORDING);
  const sources = await analyze(run, script.id, originals(ctx, script));
  if (!sources) return null;
  const checkpoint = join(workOf(ctx, task.id), 'transcripcion.json');
  if (!existsSync(checkpoint) || !existsSync(recording)) {
    const transcript = await assemble(run, task.id, sources, plan, recording, false);
    if (!transcript) return null;
    writeFileSync(checkpoint + '.tmp', JSON.stringify(transcript));
    renameSync(checkpoint + '.tmp', checkpoint);
  }
  if (ctx.store.productionWaiting() || !await stageAngles(run, dir, sources, plan)) return null;
  const transcript = JSON.parse(readFileSync(checkpoint, 'utf8')) as { duration: number };
  copyFileSync(checkpoint, join(dir, RECORDING_TRANSCRIPT));
  writeFileSync(join(dir, 'montaje.json'), JSON.stringify(plan, null, 2));
  const levels = join(dir, 'niveles.txt');
  if (!existsSync(levels)) writeFileSync(levels, await ctx.media.listen(recording, signal));
  if (ctx.store.productionWaiting()) return null;
  const staged = folder.stage(task.id, {
    gsap: gsapPath(), music: [], effects: [],
    resources: { root: join(ctx.workspace.root, VIDEO_ASSETS), files: files.commonResources() },
    components: inputs.components,
  });
  const library = inputs.library;
  requireCited(ctx, task.profile_id, library.map(({ key }) => 'recurso:' + key).join('\n'));
  mkdirSync(join(dir, 'biblioteca'), { recursive: true });
  for (const { key } of library) writeFileSync(join(dir, 'biblioteca', key), files.resources.read(key).bytes);
  writeFileSync(join(dir, 'recursos.json'), JSON.stringify({ staged, biblioteca: library }, null, 2));
  const request = [
    inputs.instructions, script.brief, references.brief,
    'Compón el montaje aprobado como carpeta HyperFrames sin red. Escribe index.html en ' + dir,
    'Usa grabacion/video.mp4 completo desde cero, muted. El servidor conservará su audio. No escribas pistas de audio.',
    'Consulta montaje.json, grabacion/transcripcion.json, niveles.txt y recursos.json. Los recursos de Biblioteca están en biblioteca/<key>.',
    'Revisa con lint, check y snapshot. En audio devuelve los niveles elegidos para loudnorm o null para conservar el audio.',
    JSON.stringify({ width: plan.ancho, height: plan.alto, fps: plan.fps, duration: transcript.duration }),
  ].join('\n');
  const answer = await ask<{ revision: string; audio: Mix | null }>(run, request, {
    type: 'object', properties: {
      revision: { type: 'string' },
      audio: { anyOf: [{ type: 'null' }, { type: 'object', properties: { lufs: { type: 'number' }, pico: { type: 'number' } },
        required: ['lufs', 'pico'], additionalProperties: false }] },
    }, required: ['revision', 'audio'], additionalProperties: false,
  }, { tools: ['Read', 'Glob', 'Grep', 'Skill', 'Write', 'Edit'], writable: dir,
    skillsKey: 'youtube', dirs: references.dirs, servers: [server, ...references.servers, reviewServer({ ...ctx.config, dataDir: workOf(ctx, task.id) }, dir, true)] });
  validateMix(answer.audio);
  const problems = deliveryProblems(dir);
  if (problems.length) throw new InputError(problems.join(' '));
  return { ...answer, duration: transcript.duration };
}

const renderCache = (ctx: Context, id: string) => join(workOf(ctx, id), 'render');

const finalTask: AssignmentKind = {
  agent: 'productor',
  needsReferences: (ctx, task) => !existsSync(join(renderCache(ctx, task.id), 'composicion.json')),
  async run(run, task, materials, opened) {
    const { ctx } = run;
    const { edit, script } = approved(ctx, task);
    const dir = folderOf(ctx, task).work(task.id);
    const cache = renderCache(ctx, task.id);
    const done = join(cache, 'composicion.json');
    mkdirSync(cache, { recursive: true });
    // Fuera de la carpeta editable. Una interrupción del render no vuelve a llamar al productor.
    if (!existsSync(done)) {
      const result = await compose(run, task, materials, script, edit.plan);
      if (!result) return { more: true };
      const used = [...opened.values()].map(source => ({ ...source, reason: '' }));
      writeFileSync(done + '.tmp', JSON.stringify({ ...result, used }));
      renameSync(done + '.tmp', done);
      if (result.duration > WINDOW_SECONDS || ctx.store.productionWaiting()) return { more: true };
    }
    const answer = JSON.parse(readFileSync(done, 'utf8')) as Composition;
    requireCurrent(ctx, task.profile_id, script.id);
    const picture = await renderWindow(run, dir, cache, edit.plan, answer.duration).catch(error => {
      if (error instanceof InvalidComposition) rmSync(cache, { recursive: true, force: true });
      throw error;
    });
    if (!picture) return { more: true };
    await finish(run, picture, join(dir, RECORDING), outputOf(ctx, task.id), answer.audio, edit.plan, answer.duration);
    requireCurrent(ctx, task.profile_id, script.id);
    return { montage: true, note: answer.revision, used: answer.used };
  },
};

export function cleanupEdit(ctx: Context, task: Assignment) {
  if (task.kind === 'guion-youtube') return;
  dropWork(ctx, task.id);
  if (task.kind === 'final-youtube') {
    const script = ctx.store.coordination.proposal(task.profile_id, task.refs[0])?.expected_version;
    if (script) {
      dropWork(ctx, script);
      rmSync(inputsOf(ctx, script), { force: true });
    }
  }
}

function guarded(kind: AssignmentKind): AssignmentKind {
  return {
    ...kind,
    run: (run, task, materials, opened) => withStorage(run, task.id, limited => kind.run(limited, task, materials, opened)),
  };
}

export const youtubeAssignments: Record<string, AssignmentKind> = {
  'guion-youtube': guarded(scriptTask), 'corte-youtube': guarded(previewTask), 'final-youtube': guarded(finalTask),
};
