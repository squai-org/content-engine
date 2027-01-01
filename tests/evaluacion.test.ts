import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { before, test } from 'node:test';
import { type App, CRITERIA_FILE, inCleanCopy, loadApp, type Ports, snapshot } from '../src/evaluation/app.ts';
import { type Case, collectCases, estimateCost, isRequired } from '../src/evaluation/cases.ts';
import { comparisonOf } from '../src/evaluation/conditions.ts';
import { agreement, type Criterion, judge, MIN_GRADES, parseCriteria, readCriteria } from '../src/evaluation/judge.ts';
import { hashSimilarity, interval, pairedDifference, similarities, textSimilarity, visualHash } from '../src/evaluation/measures.ts';
import type { Piece } from '../src/evaluation/piece.ts';
import { renderEvaluation, type VersionResult } from '../src/evaluation/report.ts';
import { createReview, type Grade, type Graded, openReview, type Review, reviewServer, reviewView, type Verdict } from '../src/evaluation/review.ts';
import { Budget, readFailures, readTrials, recentPieces, runCases, runInfo, type RunOptions, type Trial, withoutClaude } from '../src/evaluation/runs.ts';
import type { Executor, ExecutorInput } from '../src/server/agents.ts';
import { ModelSubstitutedError } from '../src/server/domain.ts';
import { type Adapter, ProviderAuthError, SQUAI } from '../src/server/domain.ts';
import { videoFrames } from '../src/server/video-frames.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { copies, fixtureWorkspace, proposal, standardVideo, writeSlides } from './support.ts';

const folder = () => mkdtempSync(join(tmpdir(), 'ce-evaluacion-'));
const ports: Ports = {
  renderer: async (jobs) => {
    for (const { path } of jobs) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, 'jpg');
    }
  },
  renderFolder: async () => {},
  renderSlides: async ({ entries, outputs }) => {
    for (const path of outputs) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, 'jpg');
    }
    return { problems: [], texts: entries.map(() => proposal.slides.map((slide) => Object.values(slide).join(' ')).join(' ')) };
  },
  photos: async () => 'data:image/jpeg;base64,QUJD',
  soundSource: async () => {
    throw new Error('Sin fuente de sonidos.');
  },
  media: {
    opensImage: async () => true,
    imageSize: async () => null,
    toJpeg: async () => {},
    videoFacts: async () => ({ seconds: 0, width: 0, height: 0, codec: '', audio: null, fps: 0, bitrate: 0 }),
    adaptVideo: async () => {},
    inspectVideo: async () => standardVideo,
    frameRate: async () => '30/1',
    normalize: async () => 20,
    normalizeVoice: async () => 16,
    transcribe: async () => [],
    listen: async () => '',
    cuts: async () => [],
    glance: async () => [],
    seconds: async () => 20,
    still: async () => {},
    frames: async () => [],
  },
};

const usage = (cost_usd: number) => ({ cost_usd, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, duration_ms: 1, session_id: 's' });

/** Claude falso: cada llamada cuesta lo mismo. */
function fakeClaude(answer: (input: ExecutorInput) => unknown = () => proposal, cost = 0.1) {
  const seen: { input: ExecutorInput; maxUsd: number }[] = [];
  const claude = (maxUsd: number): Executor => async (input) => {
    seen.push({ input, maxUsd });
    input.onUsage?.(usage(cost));
    const result = answer(input);
    if (result instanceof Error) throw result;
    if (input.writable) writeSlides(input.writable, proposal.slides);
    return result;
  };
  return { claude, seen };
}

let app: App;
/** Una instalación como la de la VM: piezas hechas, una red conectada, credenciales y una automatización prendida. */
let live: string;
let ids: Record<'bien' | 'ajustada' | 'fallida' | 'reel' | 'idea', string>;

before(async () => {
  app = await loadApp('.');
  live = folder();
  fixtureWorkspace(join(live, 'workspace'));
  app.db.createStore(join(live, 'content.db')).close();
  const { claude } = fakeClaude();
  // Se prepara con el mismo camino que usa la evaluación, y lo que ella quita se vuelve a poner después.
  const built = join(folder(), 'construida');
  await inCleanCopy(app, live, built, claude(3), ports, async (ctx) => {
    const base = { message: 'Tres tareas.', pillar: 'Anti-humo', service: 'One', funnel: 'TOFU', cta: 'Lista de espera', format: 'carrusel' as const };
    const make = async (title: string) => {
      const item = app.lifecycle.create(ctx, { ...base, title });
      app.lifecycle.requestRun(ctx, 'produce', item.id);
      await ctx.queue.work();
      app.lifecycle.approve(ctx, item.id);
      await ctx.queue.work();
      assert.equal(ctx.store.getItem(item.id)?.status, 'revision', ctx.store.latestJob(item.id)?.error ?? '');
      return item.id;
    };
    const bien = await make('Qué delegar a un agente');
    const ajustada = await make('Cómo empezar con agentes');
    ctx.store.addEvent(ajustada, 'ajustes', 'Lámina 2: el cierre suena a venta');
    const fallida = app.lifecycle.create(ctx, { ...base, title: 'La que nunca salió' }).id;
    const job = ctx.store.enqueue('produce', 'productor', fallida);
    ctx.store.failJob(job?.id ?? '', 'La propuesta incumple reglas');
    const reel = app.lifecycle.create(ctx, { ...base, format: 'reel', title: 'Un reel grabado' }).id;
    const idea = app.lifecycle.create(ctx, { ...base, title: 'Una idea sin producir' }).id;
    ids = { bien, ajustada, fallida, reel, idea };
    ctx.store.setSetting('credenciales:linkedin', { clientSecret: 'secreto-de-la-app' });
    ctx.store.saveChannel(SQUAI.id, 'instagram', { accountId: '1', username: 'heysquai', avatar: '', token: 'token-real', expiresAt: null });
    ctx.store.updateHook('producir-propuesta', { enabled: true });
    ctx.store.enqueue('plan', 'planner', null);
    ctx.store.close();
    for (const name of ['content.db', 'content.db-wal', 'content.db-shm']) {
      if (existsSync(join(built, name))) writeFileSync(join(live, name), readFileSync(join(built, name)));
    }
    ctx.store.close = () => {};
  });
});

/** Dos modelos simulados: ninguno existe. */
const ADAPTER: Adapter = {
  name: 'simulado', version: '9.9.9',
  models: ['uno', 'dos'].map((id) => ({ id, name: id, resolves: [`simulado-${id}`], efforts: ['low', 'high'], can: { tools: true, media: ['imagen'], structured: true, session: true } })),
};

/** Los datos de una versión ya copiados, y los casos de esos datos. */
async function prepared() {
  const root = folder();
  const data = join(root, 'datos', 'v2');
  await snapshot(live, data);
  const { cases } = await inCleanCopy(app, data, join(root, 'temporal', 'reunir'), withoutClaude, ports, (ctx) => collectCases(ctx.store, 30));
  return { root, data, cases };
}

const options = (base: Awaited<ReturnType<typeof prepared>>, claude: RunOptions['claude'], more: Partial<RunOptions> = {}): RunOptions =>
  ({ app, version: 'v2', ...base, attempts: 1, budget: new Budget(100), claude, ports, adapter: ADAPTER, ...more });

test('la copia de los datos no trae con qué publicar ni toca los de origen', async () => {
  const target = join(folder(), 'v2');
  await snapshot(live, target);
  const rows = (dir: string, sql: string) => {
    const db = new DatabaseSync(join(dir, 'content.db'), { readOnly: true });
    try {
      return db.prepare(sql).all().map((row) => ({ ...row }));
    } finally {
      db.close();
    }
  };
  assert.deepEqual(rows(target, 'SELECT token FROM channels'), [{ token: '' }]);
  assert.deepEqual(rows(target, "SELECT key FROM settings WHERE key LIKE 'credenciales:%'"), []);
  assert.deepEqual(rows(target, "SELECT id FROM jobs WHERE status IN ('queued', 'running')"), []);
  assert.deepEqual(rows(target, 'SELECT id FROM hooks WHERE enabled = 1'), []);
  assert.ok(!readFileSync(join(target, 'content.db')).includes('secreto-de-la-app'), 'el secreto tampoco queda en páginas libres');
  assert.ok(!readFileSync(join(target, 'content.db')).includes('token-real'));
  assert.deepEqual(rows(live, 'SELECT token FROM channels'), [{ token: 'token-real' }]);
  assert.equal(rows(live, "SELECT id FROM jobs WHERE status = 'queued'").length, 1);
  await assert.rejects(snapshot(live, target), /Ya hay una copia/);
});

test('una versión anterior trabaja con las instrucciones de entonces, aunque los datos sean de después', async () => {
  const [fresh, built, data] = [folder(), join(folder(), 'construida'), join(folder(), 'datos')];
  fixtureWorkspace(join(fresh, 'workspace'));
  app.db.createStore(join(fresh, 'content.db')).close();
  const { claude } = fakeClaude();
  await inCleanCopy(app, fresh, built, claude(3), ports, () => snapshot(built, data));
  const before: App = { ...app, updateList: { WORKSPACE_UPDATES: app.updateList.WORKSPACE_UPDATES.filter(({ number }) => number !== 249) } };
  const read = (version: App) => inCleanCopy(version, data, join(folder(), 'copia'), claude(3), ports, (ctx) => {
    return { updated: ctx.store.listWorkspaceUpdates().some(({ number, reverted }) => number === 249 && !reverted), slides: existsSync(join(ctx.workspace.root, '.claude/skills/composicion-de-laminas/SKILL.md')) };
  });
  const now = await read(app);
  assert.deepEqual([now.updated, now.slides], [true, true]);
  const then = await read(before);
  assert.deepEqual([then.updated, then.slides], [false, false]);
});

test('los casos son encargos que se produjeron, con lo que salió mal y lo que costó', async () => {
  const { cases } = await prepared();
  const byId = new Map(cases.map((entry) => [entry.id, entry]));
  assert.deepEqual([...byId.keys()].sort(), [ids.bien, ids.ajustada, ids.fallida].sort(), 'sin el reel, que depende de una grabación, ni la idea sin producir');
  assert.deepEqual(byId.get(ids.bien)?.failed, []);
  assert.deepEqual(byId.get(ids.ajustada)?.failed, ['Lámina 2: el cierre suena a venta']);
  assert.deepEqual(byId.get(ids.fallida)?.failed, ['La propuesta incumple reglas']);
  assert.ok((byId.get(ids.bien)?.cost_usd ?? 0) > 0);
  assert.equal(byId.get(ids.fallida)?.cost_usd, null);
  assert.deepEqual([ids.bien, ids.ajustada, ids.fallida].map((id) => isRequired(byId.get(id) as Case)), [false, true, true], 'lo que salió mal es de regresión obligatoria');
  assert.deepEqual(byId.get(ids.bien)?.channels, [{ profile_id: 'squai', network: 'instagram' }]);
});

test('la muestra reparte entre perfiles y formatos, alterna fallos y aciertos, y avisa lo que le falta', () => {
  const item = (id: string, profile_id: string, format: string, day: number) =>
    ({ id, title: id, profile_id, format, footage: '', voiceover: false, iteration: 1, created_at: `2026-12-${String(day).padStart(2, '0')}` });
  const items = [
    ...Array.from({ length: 6 }, (_, index) => item(`post-${index}`, 'squai', 'post', 20 - index)),
    item('persona', 'ana', 'texto', 1),
    item('video', 'squai', 'motion', 2),
  ];
  const store = {
    listItems: () => items,
    listItemJobs: () => [],
    listPublications: () => [],
    listEvents: (id: string) => (id === 'post-3' || id === 'post-4' ? [{ kind: 'ajustes', detail: 'Otro cierre' }] : []),
  } as unknown as Parameters<typeof collectCases>[0];
  const { cases, warnings } = collectCases(store, 5);
  assert.deepEqual(cases.map((entry) => entry.id), ['post-3', 'video', 'persona', 'post-0', 'post-4']);
  assert.deepEqual(warnings, ['Hay 5 casos y hacen falta al menos 20.']);
  assert.throws(() => collectCases(store, 51), /de 1 a 50/);
});

test('el costo se estima con lo que costó cada formato y dice de cuáles no hay registro', () => {
  const entry = (format: string, cost_usd: number | null) => ({ format, cost_usd }) as Case;
  const history = [entry('post', 0.2), entry('post', 0.4), entry('motion', null)];
  const estimate = estimateCost(history, [entry('post', 0.2), entry('post', null), entry('motion', null)]);
  assert.equal(estimate.runs, 3);
  assert.equal(estimate.usd.toFixed(2), '0.60');
  assert.deepEqual(estimate.unknown, ['motion']);
  assert.equal(estimate.known, 2, 'dice de cuántos casos hay importe');
});

test('una corrida produce cada caso varias veces desde cero y guarda la pieza terminada', async () => {
  const base = await prepared();
  const { claude, seen } = fakeClaude();
  const spaces = new Set<string>();
  const summary = await runCases(options(base, (maxUsd) => (input) => {
    spaces.add(input.cwd);
    assert.ok(!existsSync(join(input.cwd, CRITERIA_FILE)), 'quien produce no puede leer los criterios con que se le califica');
    assert.ok(!existsSync(join(input.cwd, '.versiones', `${CRITERIA_FILE}.json`)));
    return claude(maxUsd)(input);
  }, { attempts: 2 }));
  assert.deepEqual(summary, { produced: 6, failed: 0, pending: 0, stopped: null });
  assert.equal(spaces.size, 6, 'cada intento trabaja en su propia copia');
  for (const space of spaces) assert.ok(!existsSync(space), 'la copia se borra al terminar');
  const trials = readTrials(base.root, 'v2');
  assert.equal(trials.length, 6);
  const [trial] = trials;
  assert.equal(trial.piece.slides.length, proposal.slides.length);
  assert.equal(trial.piece.copies[0].copy, proposal.copies[0].copy);
  assert.deepEqual(trial.piece.files, ['1.jpg', '2.jpg', '3.jpg', '4.jpg']);
  assert.ok(existsSync(join(trial.dir, '1.jpg')));
  assert.ok(trial.cost_usd > 0);
  assert.ok(!JSON.stringify(trial.piece).includes('v2'), 'la pieza no dice qué versión la hizo');
  // Los tres casos se repiten: no quedan como piezas recientes con las que compararlos.
  assert.deepEqual(recentPieces(base.root, 'v2'), []);
  const calls = seen.length;
  assert.deepEqual(await runCases(options(base, claude, { attempts: 2 })), { produced: 0, failed: 0, pending: 0, stopped: null });
  assert.equal(seen.length, calls, 'lo que ya está hecho no se vuelve a pagar');
});

test('la corrida se detiene en el gasto autorizado y continúa donde quedó', async () => {
  const base = await prepared();
  const { claude, seen } = fakeClaude();
  const budget = new Budget(0.15);
  const summary = await runCases(options(base, claude, { budget }));
  assert.match(summary.stopped ?? '', /gasto autorizado/);
  assert.equal(summary.produced + summary.pending, 3);
  assert.ok(summary.pending > 0);
  assert.ok(seen.every(({ maxUsd }) => maxUsd <= 0.15), 'ninguna llamada puede gastar más de lo que queda');
  assert.ok(readFailures(base.root, 'v2').every(({ kind }) => kind === 'gasto'), 'quedarse sin gasto no es un fallo de la pieza');
  assert.equal((await runCases(options(base, claude))).pending, 0);
  assert.equal(readTrials(base.root, 'v2').length, 3);
});

test('un rechazo de la app cuenta como resultado; una falta de respuesta de Claude se repite', async () => {
  const base = await prepared();
  const only = { ...base, cases: base.cases.slice(0, 1) };
  // Sin láminas la app rechaza la propuesta.
  const rejected = await runCases(options(only, fakeClaude(() => ({ ...proposal, slides: [] })).claude));
  assert.deepEqual(rejected, { produced: 0, failed: 1, pending: 0, stopped: null });
  assert.equal(readFailures(base.root, 'v2')[0].kind, 'aplicacion');

  const silent = await runCases(options(only, fakeClaude(() => new Error('overloaded')).claude, { version: 'otra' }));
  assert.deepEqual(silent, { produced: 0, failed: 1, pending: 1, stopped: null });
  assert.deepEqual(readFailures(base.root, 'otra').map(({ kind, error }) => ({ kind, error })), [{ kind: 'claude', error: 'overloaded' }]);
  assert.equal((await runCases(options(only, fakeClaude().claude, { version: 'otra' }))).produced, 1);

  const loggedOut = await runCases(options(base, fakeClaude(() => new ProviderAuthError('Sin sesión')).claude, { version: 'sin-sesion', attempts: 2 }));
  assert.match(loggedOut.stopped ?? '', /3 intentos seguidos: Sin sesión/);
});

test('un intento que no termina se corta y se repite en la siguiente corrida', async () => {
  const base = await prepared();
  const only = { ...base, cases: base.cases.slice(0, 1) };
  const stuck = () => (input: ExecutorInput) => new Promise<never>((_, reject) => input.signal?.addEventListener('abort', () => reject(new Error('cortada'))));
  const summary = await runCases(options(only, stuck, { trialMs: 20 }));
  assert.equal(summary.pending, 1);
  assert.equal(readFailures(base.root, 'v2')[0].kind, 'tiempo');
});

test('una corrida no mezcla commits', async () => {
  const base = await prepared();
  await runCases(options(base, fakeClaude().claude, { cases: base.cases.slice(0, 1) }));
  await assert.rejects(runCases(options(base, fakeClaude().claude, { app: { ...app, commit: 'f'.repeat(40) } })), /es del commit/);
});

test('un caso de un perfil que la versión no tiene se avisa antes de gastar', async () => {
  const base = await prepared();
  const { claude, seen } = fakeClaude();
  await assert.rejects(runCases(options(base, claude, { cases: [{ ...base.cases[0], profile_id: 'ana' }] })), /no tienen estos perfiles: ana/);
  assert.equal(seen.length, 0);
});

test('ninguna red social se puede usar durante la evaluación', async () => {
  const { root, data } = await prepared();
  await inCleanCopy(app, data, join(root, 'temporal', 'redes'), withoutClaude, ports, async (ctx) => {
    for (const network of Object.values(ctx.networks)) {
      await assert.rejects(network.publish({} as never, {} as never), /nunca publica/);
      assert.equal(network.configured({} as never), false);
    }
    assert.ok(ctx.store.listHooks().every((hook) => !hook.enabled));
  });
});

test('el parecido va de nada en común a lo mismo, sin contar tildes ni palabras cortas', () => {
  assert.equal(textSimilarity('Delegar no es soltar', 'delegár NO es soltar')?.toFixed(4), '1.0000');
  assert.equal(textSimilarity('Delegar tareas', 'Publicar videos'), 0);
  assert.equal(textSimilarity('', 'Publicar videos'), null);
  const half = textSimilarity('delegar tareas', 'delegar videos') as number;
  assert.ok(half > 0.49 && half < 0.51);
  assert.equal(hashSimilarity(0n, 0n), 1);
  assert.equal(hashSimilarity(0n, (1n << 64n) - 1n), 0);
});

const piece = (copy: string, more: Partial<Piece> = {}): Piece => ({ title: 't', profile_id: 'squai', format: 'post', copies: copies(copy), slides: [], script: '', files: [], ...more });
const trial = (case_id: string, attempt: number, shown: Piece): Trial => ({ case_id, attempt, piece: shown, template: '', cost_usd: 0.1, duration_ms: 1000 });

test('la rigidez se mide contra otros casos y contra lo reciente, solo dentro del mismo perfil', () => {
  const seen = [
    trial('a', 1, piece('Siempre empieza igual')),
    trial('a', 2, piece('Siempre empieza igual')),
    trial('b', 1, piece('Siempre empieza igual')),
    trial('c', 1, piece('Siempre empieza igual', { profile_id: 'ana' })),
  ].map((entry) => ({ trial: entry, hashes: [] }));
  const result = similarities(seen, [piece('Otra cosa distinta')]);
  const value = (reference: string) => result.find((entry) => entry.measure === 'apertura' && entry.reference === reference)?.byCase;
  assert.deepEqual([...(value('mismo caso')?.keys() ?? [])], ['a']);
  assert.deepEqual([...(value('otros casos')?.keys() ?? [])], ['a', 'b'], 'ana no tiene otro caso con que compararse');
  assert.equal(value('otros casos')?.get('b')?.toFixed(4), '1.0000');
  assert.equal(value('recientes')?.get('a'), 0);
  assert.ok(!value('recientes')?.has('c'));
});

test('la diferencia entre versiones se compara caso a caso y con intervalo', () => {
  assert.equal(interval([1]), null);
  const steady = pairedDifference(new Map([['x', 0.2], ['y', 0.8], ['z', 0.5], ['solo-a', 0]]), new Map([['x', 0.3], ['y', 0.9], ['z', 0.6]]));
  assert.equal(steady?.cases, 3);
  assert.equal(steady?.mean.toFixed(2), '0.10');
  assert.ok((steady?.low ?? 0) > 0, 'la misma mejora en cada caso es clara aunque los casos sean muy distintos');
  const mixed = interval([1, -1, 1, -1]);
  assert.ok((mixed?.low ?? 0) < 0 && (mixed?.high ?? 0) > 0);
});

const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

test('la huella visual distingue composiciones y un video se mira por fotogramas', { skip: ffmpeg ? false : 'falta FFmpeg' }, async () => {
  const dir = folder();
  const draw = (name: string, ...args: string[]) => {
    const { status, stderr } = spawnSync('ffmpeg', ['-v', 'error', ...args, join(dir, name)], { encoding: 'utf8' });
    assert.equal(status, 0, stderr);
    return join(dir, name);
  };
  const ramp = (expression: string) => ['-f', 'lavfi', '-i', `nullsrc=s=270x240,format=gray,geq=lum='${expression}'`, '-frames:v', '1'];
  const left = visualHash('ffmpeg', draw('a.png', ...ramp('255-X*255/270')));
  const right = visualHash('ffmpeg', draw('b.png', ...ramp('X*255/270')));
  assert.equal(hashSimilarity(left, left), 1);
  assert.ok(hashSimilarity(left, right) < 0.2);
  assert.throws(() => visualHash('ffmpeg', join(dir, 'no-existe.jpg')), /No se pudo leer/);
  const video = draw('v.mp4', '-f', 'lavfi', '-i', 'testsrc=s=180x320:d=12:r=10', '-pix_fmt', 'yuv420p');
  const frames = join(dir, 'cuadros');
  mkdirSync(frames);
  assert.equal((await videoFrames('ffmpeg', video, frames)).length, 6);
});

const DOCUMENT = '---\nname: evaluador\nmodel: claude-opus-5-5\neffort: high\n---\n\nLo común.\n\n## Originalidad\n\nQue no se repita.\n\n## Utilidad\n\nQue sirva.\n';

test('cada sección del documento es un criterio, con un juez que no ve los demás', () => {
  const [first, second] = parseCriteria(DOCUMENT);
  assert.equal(first.name, 'Originalidad');
  assert.equal(second.text, 'Que sirva.');
  assert.ok(first.agent.includes('Lo común.') && first.agent.includes('Que no se repita.') && !first.agent.includes('Que sirva.'));
  const edited = parseCriteria(DOCUMENT.replace('Que sirva.', 'Que sirva mañana.'));
  assert.equal(edited[0].fingerprint, first.fingerprint);
  assert.notEqual(edited[1].fingerprint, second.fingerprint);
  assert.notEqual(parseCriteria(DOCUMENT.replace('opus-5-5', 'sonnet-5-5'))[0].fingerprint, first.fingerprint, 'otro modelo es otro juez');
  assert.throws(() => parseCriteria('---\nname: evaluador\n---\n\nSin secciones.'), /no tiene criterios/);
  assert.throws(() => parseCriteria(`${DOCUMENT}\n## Utilidad\n\nOtra vez.\n`), /mismo nombre/);
});

test('el evaluador inicial trae los cuatro criterios del pedido', () => {
  assert.deepEqual(parseCriteria(INITIAL_FILES[CRITERIA_FILE]).map((criterion) => criterion.name), ['Fidelidad al pedido', 'Fidelidad a la marca', 'Originalidad', 'Utilidad']);
});

test('el juez ve la pieza, el pedido, la marca y lo reciente, sin saber de qué versión es', async () => {
  const dir = folder();
  writeFileSync(join(dir, '1.jpg'), 'jpg');
  const [criterion] = parseCriteria(DOCUMENT);
  let seen: ExecutorInput | null = null;
  let document = '';
  const run: Executor = async (input) => {
    seen = input;
    document = readFileSync(join(input.cwd, CRITERIA_FILE), 'utf8');
    assert.deepEqual(readdirSync(input.cwd), ['.claude'], 'en su carpeta solo está su documento');
    return { motivo: 'Repite el arranque.', veredicto: 'no cumple' };
  };
  const brief = { id: 'x', profile_id: 'squai', format: 'post', title: 'Qué delegar', message: 'Tres tareas.' } as Case;
  const grade = await judge(run, 'ffmpeg', criterion, { brief, brand: 'Voz directa.', recent: [piece('Arranque de ayer')] }, piece('Arranque de hoy', { files: ['1.jpg'] }), dir);
  assert.deepEqual(grade, { criterion: 'Originalidad', fingerprint: criterion.fingerprint, verdict: 'no cumple', reason: 'Repite el arranque.' });
  const { prompt, media, noTools, agent, model, profile } = seen as unknown as ExecutorInput;
  for (const text of ['Qué delegar', 'Tres tareas.', 'Voz directa.', 'Arranque de ayer', 'Arranque de hoy']) assert.ok(prompt.includes(text), text);
  assert.ok(!/\bv2\b|\bmain\b/.test(prompt));
  assert.equal(document, criterion.agent);
  assert.deepEqual({ agent, model, noTools, profile, images: media?.length }, { agent: 'evaluador', model: 'claude-opus-5-5', noTools: true, profile: null, images: 1 });
});

/** `total` piezas calificadas por los dos: la persona reprueba las primeras `failed` y el modelo falla en `wrong` de ellas. */
function graded(criterion: Criterion, total: number, failed: number, wrong: number) {
  const grade = (verdict: Verdict): Grade => ({ criterion: criterion.name, fingerprint: criterion.fingerprint, verdict, reason: '' });
  const pieces = Array.from({ length: total }, (_, index): Graded => ({ id: `p${index}`, version: 'v2', trial: `t${index}`, case_id: `c${index}`, grades: [grade(index < failed ? 'no cumple' : 'cumple')] }));
  const judged = pieces.map((entry, index) => ({ ...grade(index < failed && index >= wrong ? 'no cumple' : 'cumple'), trial: entry.trial }));
  return { pieces, judged };
}

test('el modelo solo califica solo si coincide con la persona en lo aprobado y en lo reprobado', () => {
  const [criterion] = parseCriteria(DOCUMENT);
  const check = (total: number, failed: number, wrong: number) => {
    const { pieces, judged } = graded(criterion, total, failed, wrong);
    return agreement([criterion], pieces, judged)[0];
  };
  assert.equal(check(MIN_GRADES, 8, 1).trusted, true);
  assert.match(check(MIN_GRADES - 1, 8, 0).missing, /hacen falta 20/);
  assert.match(check(MIN_GRADES, 2, 0).missing, /al menos 5 piezas aprobadas y 5 reprobadas/);
  // Un juez que aprueba todo coincide en 15 de 20, pero no vio ninguna de las malas.
  const lenient = check(MIN_GRADES, 5, 5);
  assert.equal(lenient.trusted, false);
  assert.match(lenient.missing, /0 de 5 reprobadas/);
  const { pieces, judged } = graded(criterion, MIN_GRADES, 8, 0);
  const [edited] = parseCriteria(DOCUMENT.replace('Que no se repita.', 'Otra regla.'));
  assert.equal(agreement([edited], pieces, judged)[0].trusted, false, 'las notas de un criterio que cambió ya no valen');
});

/** Dos corridas terminadas de los mismos casos. */
function finished(cases = 6) {
  const root = folder();
  for (const version of ['main', 'v2']) {
    for (let index = 0; index < cases; index += 1) {
      const dir = join(root, 'corridas', version, `caso-${index}`, '1');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'pieza.json'), JSON.stringify(trial(`caso-${index}`, 1, piece(`Texto ${index}`, { files: ['1.jpg'] }))));
      writeFileSync(join(dir, '1.jpg'), `imagen de ${version}`);
    }
  }
  const briefs = Array.from({ length: cases }, (_, index) => ({ id: `caso-${index}`, title: `Pedido ${index}`, message: '', profile_id: 'squai', format: 'post' }) as Case);
  return { root, cases: briefs, criteria: parseCriteria(DOCUMENT) };
}

/** La persona termina lo que falta de la revisión, además de elegir en cada par. */
function answerAll(review: Review, criteria: Criterion[], accepts: (side: { version: string; trial: string }) => boolean) {
  for (const side of [...review.pairs.flatMap((pair) => pair.sides), ...review.singles]) review.accepted[side.trial] = accepts(side);
  for (const entry of review.pieces) entry.grades = criteria.map(({ name, fingerprint }) => ({ criterion: name, fingerprint, verdict: 'cumple', reason: '' }));
}

test('los pares son del mismo caso, con los lados al azar, y se conservan al volver a abrir', () => {
  const { root } = finished(40);
  const review = openReview(root, ['main', 'v2']);
  assert.equal(review.pairs.length, 40);
  for (const { sides, case_id } of review.pairs) {
    assert.deepEqual(sides.map((side) => side.version).sort(), ['main', 'v2']);
    assert.ok(sides.every((side) => side.trial.includes(case_id)));
  }
  const first = review.pairs.filter((pair) => pair.sides[0].version === 'main').length;
  assert.ok(first > 5 && first < 35, `main quedó ${first} veces a la izquierda`);
  assert.deepEqual(['main', 'v2'].map((version) => review.pieces.filter((entry) => entry.version === version).length), [12, 12]);
  assert.deepEqual(openReview(root, ['main', 'v2']), review);
});

test('la página nunca recibe qué versión hizo cada pieza y guarda cada respuesta', async () => {
  const { root, cases, criteria } = finished();
  const review = openReview(root, ['main', 'v2']);
  assert.ok(!/main|v2|corridas/.test(JSON.stringify(reviewView(root, review, cases, criteria))));
  const server = reviewServer(root, ['main', 'v2'], cases, criteria);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown, type = 'application/json') => fetch(url + path, { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) });
  try {
    assert.match(await (await fetch(url)).text(), /<title>Revisión a ciegas/);
    const view = await (await fetch(`${url}/api/revision`)).json() as ReturnType<typeof reviewView>;
    const [pair] = view.pairs;
    const image = await fetch(url + pair.sides[0].files[0].url, { headers: { range: 'bytes=0-5' } });
    assert.equal(image.status, 206);
    assert.equal(await image.text(), 'imagen');
    assert.equal((await fetch(`${url}/medios/${pair.id}/0/9`)).status, 404);

    assert.equal((await post('/api/eleccion', { id: pair.id, choice: 'derecha', reason: ' Arranca distinto. ' })).status, 200);
    assert.equal((await post('/api/nota', { id: view.pieces[0].id, criterion: 'Utilidad', verdict: 'cumple', reason: '' })).status, 200);
    assert.equal((await post('/api/aceptacion', { id: pair.id, side: 0, accepted: true })).status, 200);
    assert.equal((await post('/api/aceptacion', { id: pair.id, side: 1, accepted: true })).status, 200, 'las dos pueden servir');
    assert.equal((await post('/api/aceptacion', { id: pair.id, side: 0, accepted: 'sí' })).status, 400);
    assert.equal((await post('/api/eleccion', { id: pair.id, choice: 'main' })).status, 400);
    assert.equal((await post('/api/nota', { id: view.pieces[0].id, criterion: 'Otro', verdict: 'cumple' })).status, 400);
    // Un formulario de otra página no puede responder.
    assert.equal((await post('/api/eleccion', { id: pair.id, choice: 'izquierda' }, 'text/plain')).status, 415);
    const saved = openReview(root, ['main', 'v2']);
    assert.deepEqual(saved.pairs.filter((entry) => entry.choice).map(({ id, choice, reason }) => ({ id, choice, reason })), [{ id: pair.id, choice: 'derecha', reason: 'Arranca distinto.' }]);
    assert.equal(saved.pieces[0].grades[0].fingerprint, criteria[1].fingerprint);
    assert.deepEqual(Object.values(saved.accepted), [true, true]);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('el informe no dice quién va ganando hasta terminar las comparaciones, y no cuenta a un juez sin comprobar', () => {
  const { root, cases, criteria } = finished();
  const review: Review = createReview(root, ['main', 'v2']);
  const result = (version: string): VersionResult => ({
    info: { version, commit: 'a'.repeat(40), models: ['claude-opus-5-5'], started_at: '' },
    trials: readTrials(root, version),
    failures: version === 'main' ? [{ case_id: 'caso-0', attempt: 2, kind: 'aplicacion', error: 'Título de más de 8 palabras', cost_usd: 0.1, duration_ms: 1 }] : [],
    similarities: similarities(readTrials(root, version).map((entry) => ({ trial: entry, hashes: [] })), []),
  });
  const render = () => renderEvaluation({ cases, results: [result('main'), result('v2')], review, criteria, agreements: agreement(criteria, review.pieces, []), judged: [], judgeModel: 'claude-opus-5-5' });
  review.pairs[0].choice = 'izquierda';
  assert.match(render(), /Faltan 5 de 6 comparaciones/);
  assert.ok(!render().includes('Ventaja'));
  for (const pair of review.pairs) pair.choice = pair.sides[0].version === 'v2' ? 'izquierda' : 'derecha';
  assert.match(render(), /Faltan 12 de 12 aceptaciones, 24 de 24 notas/);
  answerAll(review, criteria, () => true);
  const text = render();
  assert.match(text, /\| 0 \| 6 \| 0 \| 0 \|/);
  assert.match(text, /Ventaja de v2 sobre main: \+100 puntos/);
  assert.match(text, /no cuenta \| no cuenta \| Hay 0 piezas calificadas/);
  assert.match(text, /es el mismo que produjo piezas/);
  assert.match(text, /main, «Pedido 0»: Título de más de 8 palabras/);
});

test('la línea de comandos estima sin gastar y se niega a gastar en CI', async () => {
  const { root, cases } = await prepared();
  writeFileSync(join(root, 'casos.json'), JSON.stringify(cases));
  const run = (...args: string[]) => spawnSync(process.execPath, [...process.execArgv, 'scripts/evaluacion.ts', ...args], { encoding: 'utf8', env: { ...process.env, CI: 'true', EVALUACION_DIR: root, CLAUDE_BIN: resolve('no-existe') } });
  const estimate = run('producir', 'v2');
  assert.equal(estimate.status, 0, estimate.stderr);
  assert.match(estimate.stdout, /3 casos por 3 intentos\. Faltan 9\./);
  assert.match(estimate.stdout, /Costo estimado: \$[\d.]+/);
  assert.match(estimate.stdout, /No se ha gastado nada/);
  const paid = run('producir', 'v2', '--gasto', '5');
  assert.equal(paid.status, 1);
  assert.match(paid.stderr, /no corre en CI/);
  assert.ok(!existsSync(join(root, 'corridas')));
  assert.equal(readCriteria(join(root, 'datos', 'v2', 'workspace')).length, 4);
});

/** Claude falso que informa el modelo que se le pidió, o el que diga `responds`. */
function modelClaude(responds: (input: ExecutorInput) => string = (input) => `simulado-${input.model}`, { cost = 0.1, answer = () => proposal as unknown } = {}) {
  const seen: ExecutorInput[] = [];
  const claude = () => async (input: ExecutorInput) => {
    seen.push(input);
    input.onTrace?.({ model: responds(input), version: '9.9.9', calls: [], retries: 0, cache_minutes: 5 });
    if (cost) input.onUsage?.(usage(cost));
    const result = answer();
    if (result instanceof Error) throw result;
    if (input.writable) writeSlides(input.writable, proposal.slides);
    return result;
  };
  return { claude, seen };
}

const saved = (root: string, version: string): VersionResult => ({ info: runInfo(root, version), trials: readTrials(root, version), failures: readFailures(root, version), similarities: [] });
const NAMES: [string, string] = ['con-uno', 'con-dos'];
const reportOf = (base: { root: string; cases: Case[] }, review: Review, criteria: Criterion[]) =>
  renderEvaluation({ cases: base.cases, results: [saved(base.root, NAMES[0]), saved(base.root, NAMES[1])], review, criteria, agreements: agreement(criteria, review.pieces, []), judged: [], judgeModel: 'otro' });

test('dos modelos se comparan con lo mismo alrededor y el informe sale igual de lo guardado', async () => {
  const all = await prepared();
  const base = { ...all, cases: all.cases.filter(({ id }) => id !== ids.fallida) };
  const { claude, seen } = modelClaude();
  const choice = (model: string, effort = 'high') => ({ choice: { model, effort } });
  for (const [version, model] of [[NAMES[0], 'uno'], [NAMES[1], 'dos']]) {
    assert.deepEqual(await runCases(options(base, claude, { version, attempts: 2, ...choice(model) })), { produced: 4, failed: 0, pending: 0, stopped: null });
  }
  const { agent } = runInfo(base.root, NAMES[0]).conditions!.evaluated;
  for (const input of seen) {
    if (input.agent === agent) assert.ok(input.admits?.length === 1 && input.effort === 'high', 'el elegido no se puede reemplazar');
    else assert.ok(!input.admits && !['uno', 'dos'].includes(input.model ?? ''), 'los demás agentes siguen con el suyo');
  }
  // Lo que cambiaría la comparación no se acepta a mitad de la corrida.
  await assert.rejects(runCases(options(base, claude, { version: NAMES[0], ...choice('dos') })), /Cambió: el modelo/);
  await assert.rejects(runCases(options(base, claude, { version: NAMES[0], ...choice('uno'), adapter: { ...ADAPTER, version: '10.0.0' } })), /la versión de Claude Code/);
  await assert.rejects(runCases(options(base, claude, { version: NAMES[0], ...choice('uno'), cases: [{ ...base.cases[0], message: 'Otro pedido' }] })), /los pedidos/);
  await assert.rejects(runCases(options(base, claude, { version: 'x', ...choice('tres') })), /no está disponible/);
  await assert.rejects(runCases(options(base, claude, { version: 'x', ...choice('uno', 'max') })), /no admite ese esfuerzo/);

  const criteria = parseCriteria(DOCUMENT);
  const review = openReview(base.root, NAMES, criteria);
  assert.equal(review.pairs.length, 4, 'un par por intento');
  for (const pair of review.pairs) pair.choice = 'igual';
  assert.match(reportOf(base, review, criteria), /Faltan 8 de 8 aceptaciones/);
  // El primero acierta siempre; el segundo falla un intento de un caso.
  const worse = readTrials(base.root, NAMES[1]).find((entry) => entry.case_id === ids.ajustada && entry.attempt === 2)!.path;
  answerAll(review, criteria, ({ trial }) => trial !== worse);
  const text = reportOf(base, review, criteria);
  assert.equal(reportOf(base, review, criteria), text);
  assert.match(text, /Comparación de modelos: lo demás no cambió/);
  assert.match(text, /\| Modelo que respondió \| simulado-uno \| simulado-dos \|/);
  assert.match(text, /\| 0 \| 0 \| 4 \| 0 \|/, 'los empates no son victoria de nadie');
  assert.match(text, /\| Intentos aceptados \| 4 de 4 \| 3 de 4 \|/);
  assert.match(text, /\| Casos aceptados a la primera \| 2 de 2 \| 2 de 2 \|/);
  assert.match(text, /\| Casos aceptados en todos los intentos \| 2 de 2 \| 1 de 2 \|/);
  assert.match(text, /\| Casos que cambian entre intentos \| 0 de 2 \| 1 de 2 \|/);
  assert.match(text, /- Obligatorio, «Cómo empezar con agentes»: de 2 de 2 a 1 de 2/);
  assert.match(text, /\| Regresión obligatoria \| 1 \| 2 de 2 \| 1 de 2 \|/);
  assert.match(text, /\| carrusel en instagram \| 2 \|/);
  assert.match(text, /Con algo sin verificar \| 4 de 4: .*tono 4/);
  assert.match(text, /Fuera del conjunto: .*reel.*motion con voz/);

  const edited = parseCriteria(DOCUMENT.replace('Que sirva.', 'Que sirva mañana.'));
  const changed = reportOf(base, review, edited);
  assert.match(changed, /Utilidad cambió \(de/);
  assert.match(changed, /Faltan 8 de 16 notas/, 'lo que se calificó con el criterio anterior ya no cuenta');
});

test('cambiar modelo y esfuerzo a la vez compara configuraciones, y repetir lo mismo mide la variación', async () => {
  const base = await prepared();
  await runCases(options({ ...base, cases: [] }, modelClaude().claude, { choice: { model: 'uno', effort: 'high' } }));
  const first = runInfo(base.root, 'v2');
  const { conditions } = first;
  const run = (model: string, effort: string) => ({ ...first, conditions: { ...conditions!, evaluated: { ...conditions!.evaluated, model, effort } } });
  assert.match(comparisonOf(first, run('dos', 'low')), /Comparación de configuraciones\. Cambió: el modelo, el esfuerzo\./);
  assert.match(comparisonOf(first, run('uno', 'low')), /Comparación de esfuerzos/);
  assert.match(comparisonOf(first, run('uno', 'high')), /variación entre intentos/);
  assert.match(comparisonOf(first, { ...first, commit: 'f'.repeat(40) }), /Cambió: el código/);
});

test('una selección que no se aplicó, o un agente que no intervino, invalida la comparación con su motivo', async () => {
  const all = await prepared();
  const base = { ...all, cases: all.cases.slice(0, 1) };
  const criteria = parseCriteria(DOCUMENT);
  const choice = { model: 'uno', effort: 'high' };
  await runCases(options(base, modelClaude().claude, { version: NAMES[0], choice }));
  const summary = await runCases(options(base, modelClaude(() => 'simulado-dos').claude, { version: NAMES[1], choice }));
  assert.match(summary.stopped ?? '', /respondió con simulado-dos y no con el modelo elegido/);
  await assert.rejects(runCases(options(base, modelClaude().claude, { version: NAMES[1], choice })), /no vale/);
  const review = openReview(base.root, NAMES, criteria);
  for (const pair of review.pairs) pair.choice = 'izquierda';
  answerAll(review, criteria, () => true);
  const text = reportOf(base, review, criteria);
  assert.match(text, /- con-dos: el agente \w+ respondió con simulado-dos/);
  assert.ok(!text.includes('Ventaja') && !text.includes('Intentos aceptados'));

  const stopped = await runCases(options(base, modelClaude(undefined, { answer: () => new ModelSubstitutedError('Claude respondió con otro.') }).claude, { version: 'cortada', choice }));
  assert.match(stopped.stopped ?? '', /Claude respondió con otro/);
  assert.equal(readFailures(base.root, 'cortada')[0].kind, 'modelo');
  const absent = await runCases(options(base, modelClaude().claude, { version: 'ausente', choice, agent: 'critico' }));
  assert.match(absent.stopped ?? '', /el agente critico no intervino/);
});

test('un intento de publicar falla la evaluación, aunque la app siga y termine la pieza', async () => {
  const all = await prepared();
  const base = { ...all, cases: all.cases.slice(0, 1) };
  let ctx: ReturnType<App['wiring']['createContext']>;
  const watched: App = { ...app, wiring: { ...app.wiring, createContext: (input) => (ctx = app.wiring.createContext(input)) } };
  const { claude } = fakeClaude();
  const summary = await runCases(options(base, (maxUsd) => async (input) => {
    await ctx.networks.instagram.publish({} as never, {} as never).catch(() => {});
    return claude(maxUsd)(input);
  }, { app: watched }));
  assert.match(summary.stopped ?? '', /intentó publicar/);
  assert.equal(summary.produced, 0);
  assert.equal(readFailures(base.root, 'v2')[0].kind, 'publicacion');
  await assert.rejects(runCases(options(base, claude)), /no vale: algo intentó publicar/);
});

test('sin costo informado el total es un mínimo, y sin aceptadas no hay costo por pieza', async () => {
  const all = await prepared();
  const base = { ...all, cases: all.cases.slice(0, 1) };
  const criteria = parseCriteria(DOCUMENT);
  await runCases(options(base, modelClaude(undefined, { cost: 0 }).claude, { version: NAMES[0], choice: { model: 'uno', effort: 'high' } }));
  await runCases(options(base, modelClaude(undefined, { answer: () => ({ ...proposal, slides: [] }) }).claude, { version: NAMES[1], choice: { model: 'dos', effort: 'high' } }));
  const review = openReview(base.root, NAMES, criteria);
  assert.deepEqual([review.pairs.length, review.singles.length], [0, 1], 'lo que no tiene pareja también se decide');
  assert.ok(!reportOf(base, review, criteria).includes('Rechazadas:'), 'decir qué caso falló delataría de quién es la otra pieza');
  answerAll(review, criteria, () => true);
  const text = reportOf(base, review, criteria);
  assert.match(text, /\| Costo \| al menos \$0\.00 \(importe de 0 de 1 intentos\) \| \$0\.\d+ \|/);
  assert.match(text, /\| Costo por pieza aceptada \| sin calcular: no hay importes \| sin calcular: ninguna aceptada \|/);
  assert.match(text, /\| Duración de una pieza, mediana \| .* min \(de .* \| sin datos \|/);
});
