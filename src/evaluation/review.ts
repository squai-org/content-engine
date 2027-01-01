// La revisión de la persona, a ciegas. Ve dos piezas del mismo caso sin saber qué versión hizo cada una y elige; después
// califica piezas sueltas con los criterios del documento. Qué versión es cada lado queda en el archivo de la revisión,
// que la página nunca recibe.
import { randomInt, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { type Case, readJson, writeJson } from './cases.ts';
import type { Criterion } from './judge.ts';
import { reviewPage } from './page.ts';
import { readTrials, type SavedTrial, type Trial } from './runs.ts';

export const CHOICES = ['izquierda', 'derecha', 'igual', 'ninguna'] as const;
export type Choice = (typeof CHOICES)[number];
export const VERDICTS = ['cumple', 'no cumple', 'no se puede saber'] as const;
export type Verdict = (typeof VERDICTS)[number];

/** `trial` es la carpeta del intento dentro de la evaluación. */
export type Side = { version: string; trial: string };
export type Pair = { id: string; case_id: string; sides: [Side, Side]; choice: Choice | null; reason: string };
/** Una nota sobre un criterio. `fingerprint` es la del criterio con que se puso: si cambia, la nota ya no vale. */
export type Grade = { criterion: string; fingerprint: string; verdict: Verdict; reason: string };
export type Graded = Side & { id: string; case_id: string; grades: Grade[] };
/** Una pieza sin pareja: la otra versión no la terminó. Solo se acepta o no. */
export type Single = Side & { id: string; case_id: string };
/**
 * `accepted`: si cada pieza, por su carpeta, se publicaría así. No depende de cuál se prefiere en el par: pueden servir las dos
 * o ninguna. `criteria`: los criterios con que empezó la revisión.
 */
export type Review = { versions: [string, string]; pairs: Pair[]; pieces: Graded[]; singles: Single[]; accepted: Record<string, boolean>; criteria: Pick<Criterion, 'name' | 'fingerprint'>[] };

/** Cuántas piezas califica la persona: alcanzan para comparar al modelo con ella (`MIN_GRADES`) aunque alguna no se pueda juzgar. */
export const PIECES_TO_GRADE = 24;

function shuffle<T>(list: T[]): T[] {
  const mixed = [...list];
  for (let index = mixed.length - 1; index > 0; index -= 1) {
    const other = randomInt(index + 1);
    [mixed[index], mixed[other]] = [mixed[other], mixed[index]];
  }
  return mixed;
}

/**
 * Prepara la revisión: un par por intento de cada caso, con sus lados y su turno al azar, las piezas que quedaron sin
 * pareja y las que se califican, mitad de cada versión.
 */
export function createReview(root: string, versions: [string, string], criteria: Criterion[] = []): Review {
  const [left, right] = versions.map((version) => readTrials(root, version).map((trial: SavedTrial) => ({ ...trial, side: { version, trial: trial.path } })));
  const byAttempt = (a: Trial, b: Trial) => a.attempt - b.attempt;
  const cases = [...new Set(left.map((trial) => trial.case_id))];
  const pairs = cases.flatMap((case_id): Pair[] => {
    const a = left.filter((trial) => trial.case_id === case_id).sort(byAttempt);
    const b = right.filter((trial) => trial.case_id === case_id).sort(byAttempt);
    return Array.from({ length: Math.min(a.length, b.length) }, (_, index) => {
      const sides: [Side, Side] = randomInt(2) ? [a[index].side, b[index].side] : [b[index].side, a[index].side];
      return { id: randomUUID(), case_id, sides, choice: null, reason: '' };
    });
  });
  if (!left.length && !right.length) throw new Error(`${versions.join(' y ')} no tienen piezas.`);
  const paired = new Set(pairs.flatMap((pair) => pair.sides.map((side) => side.trial)));
  const singles = [...left, ...right].filter((trial) => !paired.has(trial.path)).map((trial): Single => ({ ...trial.side, id: randomUUID(), case_id: trial.case_id }));
  const pieces = [left, right].flatMap((trials) => shuffle(trials).slice(0, PIECES_TO_GRADE / 2))
    .map((trial): Graded => ({ ...trial.side, id: randomUUID(), case_id: trial.case_id, grades: [] }));
  return { versions, pairs: shuffle(pairs), pieces: shuffle(pieces), singles: shuffle(singles), accepted: {}, criteria: criteria.map(({ name, fingerprint }) => ({ name, fingerprint })) };
}

export const reviewFile = (root: string, [a, b]: [string, string]) => join(root, 'revisiones', `${a}-y-${b}.json`);

export function openReview(root: string, versions: [string, string], criteria: Criterion[] = []): Review {
  const file = reviewFile(root, versions);
  // Una revisión de antes de pedir la aceptación continúa: le faltan esas respuestas.
  if (existsSync(file)) return { singles: [], accepted: {}, criteria: [], ...readJson<Partial<Review>>(file) } as Review;
  const review = createReview(root, versions, criteria);
  writeJson(file, review);
  return review;
}

const TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4' };
const MAX_BODY = 20_000;

/** Lo que recibe la página: el pedido y las piezas, con direcciones que no dicen de qué versión son. */
export function reviewView(root: string, review: Review, cases: Case[], criteria: Criterion[]) {
  const briefs = new Map(cases.map((entry) => [entry.id, entry]));
  const brief = (id: string) => {
    const entry = briefs.get(id);
    return { title: entry?.title ?? '', message: entry?.message ?? '', profile: entry?.profile_id ?? '', format: entry?.format ?? '' };
  };
  const piece = (trial: string, address: string) => {
    const { piece: shown } = readJson<Trial>(join(root, trial, 'pieza.json'));
    return { accepted: review.accepted[trial] ?? null, copies: shown.copies, script: shown.script, files: shown.files.map((name, index) => ({ url: `/medios/${address}/${index}`, video: extname(name) === '.mp4' })) };
  };
  return {
    criteria: criteria.map(({ name, text }) => ({ name, text })),
    pairs: review.pairs.map((pair) => ({ id: pair.id, brief: brief(pair.case_id), choice: pair.choice, reason: pair.reason, sides: pair.sides.map((side, index) => piece(side.trial, `${pair.id}/${index}`)) })),
    singles: review.singles.map((entry) => ({ id: entry.id, brief: brief(entry.case_id), piece: piece(entry.trial, `${entry.id}/0`) })),
    pieces: review.pieces.map((entry) => ({
      id: entry.id,
      brief: brief(entry.case_id),
      piece: piece(entry.trial, `${entry.id}/0`),
      grades: criteria.map((criterion) => {
        const grade = entry.grades.find((saved) => saved.criterion === criterion.name && saved.fingerprint === criterion.fingerprint);
        return { criterion: criterion.name, verdict: grade?.verdict ?? null, reason: grade?.reason ?? '' };
      }),
    })),
  };
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of request) {
    text += String(chunk);
    if (text.length > MAX_BODY) throw new Error('El cuerpo es demasiado largo.');
  }
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object') throw new Error('El cuerpo no es un objeto.');
  return value as Record<string, unknown>;
}

/** La página de revisión, solo para esta máquina. Cada respuesta se guarda al darla. */
export function reviewServer(root: string, versions: [string, string], cases: Case[], criteria: Criterion[]): Server {
  const review = openReview(root, versions, criteria);
  const save = () => writeJson(reviewFile(root, versions), review);
  const send = (response: ServerResponse, status: number, type: string, content: string) => {
    response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    response.end(content);
  };
  const json = (response: ServerResponse, status: number, value: unknown) => send(response, status, 'application/json; charset=utf-8', JSON.stringify(value));

  function trialOf(id: string, side: number): string | undefined {
    return review.pairs.find((pair) => pair.id === id)?.sides[side]?.trial ?? [...review.pieces, ...review.singles].find((piece) => piece.id === id && side === 0)?.trial;
  }

  function media(request: IncomingMessage, response: ServerResponse, id: string, side: number, index: number): void {
    const trial = trialOf(id, side);
    const name = trial && readJson<Trial>(join(root, trial, 'pieza.json')).piece.files[index];
    if (!trial || !name) return send(response, 404, 'text/plain; charset=utf-8', 'No existe.');
    const path = join(root, trial, name);
    const { size } = statSync(path);
    const type = TYPES[extname(name)] ?? 'application/octet-stream';
    // El video pide partes: sin ellas, Safari no lo reproduce.
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) {
      response.writeHead(416, { 'content-range': `bytes */${size}` });
      response.end();
      return;
    }
    response.writeHead(range ? 206 : 200, {
      'content-type': type,
      'content-length': end - start + 1,
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
    });
    createReadStream(path, { start, end }).pipe(response);
  }

  function choose(input: Record<string, unknown>): boolean {
    const pair = review.pairs.find((entry) => entry.id === input.id);
    if (!pair || !CHOICES.includes(input.choice as Choice)) return false;
    pair.choice = input.choice as Choice;
    pair.reason = String(input.reason ?? '').trim();
    return true;
  }

  function accept(input: Record<string, unknown>): boolean {
    const trial = trialOf(String(input.id), Number(input.side));
    if (!trial || typeof input.accepted !== 'boolean') return false;
    review.accepted[trial] = input.accepted;
    return true;
  }

  function grade(input: Record<string, unknown>): boolean {
    const piece = review.pieces.find((entry) => entry.id === input.id);
    const criterion = criteria.find((entry) => entry.name === input.criterion);
    if (!piece || !criterion || !VERDICTS.includes(input.verdict as Verdict)) return false;
    piece.grades = [
      ...piece.grades.filter((entry) => entry.criterion !== criterion.name),
      { criterion: criterion.name, fingerprint: criterion.fingerprint, verdict: input.verdict as Verdict, reason: String(input.reason ?? '').trim() },
    ];
    return true;
  }

  return createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      // Otra página abierta en el mismo navegador no puede leer ni responder: el nombre pedido tiene que ser el local.
      if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(request.headers.host ?? '')) return send(response, 403, 'text/plain; charset=utf-8', 'Solo se abre en esta máquina.');
      const [, area, id, side, index] = /^\/(medios)\/([\w-]+)\/([01])\/(\d+)$/.exec(url.pathname) ?? [];
      if (request.method === 'GET' && area) return media(request, response, id, Number(side), Number(index));
      if (request.method === 'GET' && url.pathname === '/') return send(response, 200, 'text/html; charset=utf-8', reviewPage());
      if (request.method === 'GET' && url.pathname === '/api/revision') return json(response, 200, reviewView(root, review, cases, criteria));
      const action = { '/api/eleccion': choose, '/api/aceptacion': accept, '/api/nota': grade }[url.pathname];
      if (request.method !== 'POST' || !action) return json(response, 404, { error: 'No existe.' });
      if (!/^application\/json\b/.test(request.headers['content-type'] ?? '')) return json(response, 415, { error: 'Se espera JSON.' });
      if (!action(await body(request))) return json(response, 400, { error: 'La respuesta no es válida.' });
      save();
      return json(response, 200, { ok: true });
    })().catch((error: unknown) => {
      if (!response.headersSent) json(response, 400, { error: error instanceof Error ? error.message : String(error) });
      else response.destroy();
    });
  });
}
