import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ActionProposal, Assignment, Item, Job, Plan } from './domain.ts';
import { transaction as inTransaction } from './transaction.ts';

/** Lo que el coordinador hace en un hilo además de responder: encargos a especialistas y acciones por confirmar. */
export const COORDINATION_SCHEMA = `
CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  brief TEXT NOT NULL,
  refs TEXT NOT NULL,
  status TEXT NOT NULL,
  job_id TEXT NOT NULL,
  question TEXT,
  item_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  used TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS assignments_conversation ON assignments (conversation_id);
CREATE INDEX IF NOT EXISTS assignments_job ON assignments (job_id);
CREATE INDEX IF NOT EXISTS assignments_item ON assignments (item_id);
CREATE TABLE IF NOT EXISTS action_proposals (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  target TEXT,
  expected_version TEXT,
  summary TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  outcome TEXT,
  item_id TEXT,
  confirmed_by TEXT,
  confirmed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS action_proposals_conversation ON action_proposals (conversation_id);
CREATE TABLE IF NOT EXISTS result_queries (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  query TEXT NOT NULL,
  report TEXT NOT NULL,
  suggestion TEXT,
  UNIQUE (message_id, query)
);
CREATE INDEX IF NOT EXISTS result_queries_conversation ON result_queries (conversation_id);
CREATE TABLE IF NOT EXISTS shown_pieces (
  conversation_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, item_id)
);
`;

type Row = Record<string, unknown>;
type Origin = Pick<Assignment, 'profile_id' | 'conversation_id' | 'message_id'>;
export type NewAssignment = Origin & Pick<Assignment, 'kind' | 'brief' | 'refs' | 'target'> & Partial<Pick<Assignment, 'specialist' | 'source'>>;
export type NewProposal = Origin & Pick<ActionProposal, 'kind' | 'payload' | 'target' | 'expected_version' | 'summary' | 'item_id'>;
/** Con qué terminó un encargo: una pieza nueva, un plan o una investigación sin piezas, o una pregunta para la persona. */
export type Outcome = { question: string } | (({ create: () => Item } | { plan: Plan } | { montage: true; proposal?: NewProposal }) & Pick<Assignment, 'note' | 'used'>);

const parsed = (value: unknown) => (value ? JSON.parse(String(value)) : null);
const toAssignment = (row: Row) =>
  ({ ...row, refs: parsed(row.refs), target: parsed(row.target), source: parsed(row.source), plan: parsed(row.plan), used: parsed(row.used) }) as unknown as Assignment;
const toProposal = (row: Row) =>
  ({ ...row, payload: JSON.parse(String(row.payload)), summary: JSON.parse(String(row.summary)), undo: parsed(row.undo) }) as unknown as ActionProposal;

export function createCoordination(db: DatabaseSync, now: () => string) {
  // Lo que se guarda al terminar un encargo ya va en su transacción.
  const transaction = <T>(run: () => T): T => inTransaction(db, run);
  const assignments = (where: string, ...values: (string | number)[]) =>
    (db.prepare(`SELECT * FROM assignments WHERE ${where} ORDER BY rowid`).all(...values) as Row[]).map(toAssignment);
  const proposals = (where: string, ...values: (string | number)[]) =>
    (db.prepare(`SELECT * FROM action_proposals WHERE ${where} ORDER BY rowid`).all(...values) as Row[]).map(toProposal);

  function saveProposal(input: NewProposal): ActionProposal {
    const payload = JSON.stringify(input.payload);
    const [same] = proposals('message_id = ? AND kind = ? AND payload = ? AND expected_version IS ?', input.message_id, input.kind, payload, input.expected_version as string);
    if (same) return same;
    if (input.target) {
      db.prepare("UPDATE action_proposals SET status = 'reemplazada' WHERE conversation_id = ? AND kind = ? AND target = ? AND status = 'propuesta'").run(
        input.conversation_id,
        input.kind,
        input.target,
      );
    }
    const id = randomUUID();
    db.prepare(
      `INSERT INTO action_proposals (id, profile_id, conversation_id, message_id, kind, payload, target, expected_version, summary, item_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'propuesta', ?)`,
    ).run(
      id, input.profile_id, input.conversation_id, input.message_id, input.kind, payload,
      input.target, input.expected_version, JSON.stringify(input.summary), input.item_id, now(),
    );
    return proposals('id = ?', id)[0];
  }

  return {
    /** El encargo, solo si es de ese perfil. */
    assignment: (profile: string, id: string): Assignment | null => assignments('id = ? AND profile_id = ?', id, profile)[0] ?? null,
    assignmentOfJob: (job: string): Assignment | null => assignments('job_id = ?', job)[0] ?? null,
    assignmentOfItem: (profile: string, item: string): Assignment | null => assignments(
      "profile_id = ? AND (item_id = ? OR EXISTS (SELECT 1 FROM json_each(plan, '$.ideas') WHERE json_extract(value, '$.item_id') = ?))", profile, item, item,
    )[0] ?? null,
    /** Los encargos cuya pieza sale de `item`. */
    derivedFrom: (profile: string, item: string): Assignment[] => assignments("profile_id = ? AND item_id IS NOT NULL AND json_extract(source, '$.item_id') = ?", profile, item),
    /** Los textos de una pieza que se están escribiendo o corrigiendo, desde cualquier hilo. */
    textsInProgress: (item: string): Assignment[] => assignments("status = 'pendiente' AND json_extract(target, '$.item_id') = ?", item),
    assignments: (conversation: string): Assignment[] => assignments('conversation_id = ?', conversation),
    pendingEdits(): Set<string> {
      const rows = db.prepare(`SELECT a.id, p.expected_version AS script FROM assignments a
        LEFT JOIN action_proposals p ON p.id = json_extract(a.refs, '$[0]') AND p.kind = 'montaje'
        WHERE a.status = 'pendiente' AND a.kind IN ('guion-youtube', 'corte-youtube', 'final-youtube')`).all() as { id: string; script: string | null }[];
      return new Set(rows.flatMap(row => row.script ? [row.id, row.script] : [row.id]));
    },

    /** El encargo, su ejecución y lo que `enqueue` guarde de él van juntos o no se guardan. */
    assign(input: NewAssignment, enqueue: (id: string) => Job): Assignment {
      return transaction(() => {
        const id = randomUUID();
        db.prepare(
          `INSERT INTO assignments (id, profile_id, conversation_id, message_id, kind, brief, refs, target, source, specialist, status, job_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente', ?, ?)`,
        ).run(id, input.profile_id, input.conversation_id, input.message_id, input.kind, input.brief, JSON.stringify(input.refs), input.target && JSON.stringify(input.target), input.source ? JSON.stringify(input.source) : null, input.specialist ?? null, enqueue(id).id, now());
        return assignments('id = ?', id)[0];
      });
    },

    /** Vuelve a poner en marcha el mismo encargo, con lo que se aclaró. */
    resume(id: string, brief: string, enqueue: () => Job): void {
      transaction(() => {
        db.prepare("UPDATE assignments SET status = 'pendiente', brief = ?, job_id = ?, question = NULL, error = NULL WHERE id = ?").run(brief, enqueue().id, id);
      });
    },

    /** La pieza y el encargo que la pidió se guardan juntos: una ejecución repetida ya lo encuentra hecho. */
    finish(id: string, outcome: Outcome): void {
      transaction(() => {
        if ('question' in outcome) {
          db.prepare("UPDATE assignments SET status = 'aclaracion', question = ? WHERE id = ?").run(outcome.question, id);
          return;
        }
        if ('montage' in outcome && outcome.proposal) saveProposal(outcome.proposal);
        const item_id = 'create' in outcome ? outcome.create().id : null;
        const plan = 'plan' in outcome ? JSON.stringify(outcome.plan) : null;
        db.prepare("UPDATE assignments SET status = 'hecho', item_id = ?, plan = ?, note = ?, used = ? WHERE id = ?").run(item_id, plan, outcome.note, JSON.stringify(outcome.used), id);
      });
    },

    /** Cambia el plan de un encargo; lo que `change` cree se guarda con él o no se guarda. */
    changePlan(id: string, change: (plan: Plan) => Plan): void {
      transaction(() => {
        const [{ plan }] = assignments('id = ?', id);
        if (plan) db.prepare('UPDATE assignments SET plan = ? WHERE id = ?').run(JSON.stringify(change(plan)), id);
      });
    },

    /** Suma algo que la persona tiene que saber del encargo; repetirlo no lo duplica. */
    addNote(id: string, note: string): void {
      db.prepare("UPDATE assignments SET note = trim(note || ' ' || ?1) WHERE id = ?2 AND instr(note, ?1) = 0").run(note, id);
    },

    end(id: string, status: 'fallido' | 'cancelado', error: string): void {
      db.prepare("UPDATE assignments SET status = ?, error = ? WHERE id = ? AND status = 'pendiente'").run(status, error, id);
    },

    /** La misma consulta del mismo mensaje se actualiza; una sugerencia ya hecha no se pierde al repetirla. */
    saveResults(origin: Origin, query: string, report: unknown, suggestion: string | null): void {
      db.prepare(
        `INSERT INTO result_queries (id, conversation_id, message_id, query, report, suggestion) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (message_id, query) DO UPDATE SET report = excluded.report, suggestion = COALESCE(excluded.suggestion, suggestion)`,
      ).run(randomUUID(), origin.conversation_id, origin.message_id, query, JSON.stringify(report), suggestion);
    },
    results: (conversation: string) =>
      (db.prepare('SELECT * FROM result_queries WHERE conversation_id = ? ORDER BY rowid').all(conversation) as Row[]).map(
        (row) => ({ ...row, report: JSON.parse(String(row.report)) }) as unknown as { id: string; message_id: number; report: unknown; suggestion: string | null },
      ),

    /** Las piezas que la persona pidió ver en un hilo, con el último mensaje en que lo pidió. */
    shownPieces: (conversation: string) =>
      db.prepare('SELECT item_id, message_id FROM shown_pieces WHERE conversation_id = ?').all(conversation) as unknown as { item_id: string; message_id: number }[],
    showPiece({ conversation_id, message_id }: Origin, item: string): void {
      db.prepare(
        `INSERT INTO shown_pieces (conversation_id, item_id, message_id) VALUES (?, ?, ?)
         ON CONFLICT DO UPDATE SET message_id = excluded.message_id`,
      ).run(conversation_id, item, message_id);
    },

    /** La propuesta, solo si es de ese perfil. */
    proposal: (profile: string, id: string): ActionProposal | null => proposals('id = ? AND profile_id = ?', id, profile)[0] ?? null,
    proposalsOfItem: (profile: string, item: string): ActionProposal[] => proposals('profile_id = ? AND item_id = ?', profile, item),
    proposals: (conversation: string): ActionProposal[] => proposals('conversation_id = ?', conversation),
    /** Lo que la persona confirmó en cualquier hilo del perfil, en el orden en que lo hizo. */
    confirmed(profile: string): ActionProposal[] {
      const at = ({ confirmed_at, created_at }: ActionProposal) => confirmed_at ?? created_at;
      return proposals("profile_id = ? AND status = 'confirmada'", profile).sort((a, b) => at(a).localeCompare(at(b)));
    },
    /** Cuándo se confirmó lo siguiente que se pidió sobre la misma pieza, o null. */
    nextConfirmed({ item_id, confirmed_at }: ActionProposal): string | null {
      const row = db.prepare("SELECT MIN(confirmed_at) AS at FROM action_proposals WHERE item_id = ? AND confirmed_at > ? AND status IN ('confirmando', 'confirmada', 'fallida')").get(item_id, confirmed_at) as { at: string | null };
      return row.at;
    },

    /**
     * Guarda la propuesta. Un turno repetido que propone lo mismo recibe la que ya estaba, y una nueva sobre lo mismo
     * reemplaza a la que esperaba: nunca hay dos por confirmar.
     */
    propose(input: NewProposal): ActionProposal {
      return transaction(() => saveProposal(input));
    },

    /** El hilo y el mensaje desde los que se confirmó lo último que se pidió sobre la pieza; null si nunca se pidió en un hilo. */
    askedFrom: (profile: string, item: string): Origin | null =>
      proposals('profile_id = ? AND item_id = ? AND confirmed_at IS NOT NULL', profile, item).reduce<ActionProposal | null>(
        (last, each) => (last && (last.confirmed_at ?? '') > (each.confirmed_at ?? '') ? last : each), null),

    /** Cierra las propuestas que siguen abiertas sobre algo que ya se decidió en otro sitio. */
    closeOpen(profile: string, target: string, to: ActionProposal['status'], outcome: string | null): void {
      db.prepare("UPDATE action_proposals SET status = ?, outcome = ? WHERE profile_id = ? AND target = ? AND status = 'propuesta'").run(to, outcome, profile, target);
    },

    /** Reserva la ejecución. true solo para una de las confirmaciones, aunque lleguen varias a la vez. */
    claim(id: string, by: string): boolean {
      const { changes } = db
        .prepare("UPDATE action_proposals SET status = 'confirmando', error = NULL, confirmed_by = ?, confirmed_at = ? WHERE id = ? AND status = 'propuesta'")
        .run(by, now(), id);
      return changes === 1;
    },

    /** Pasa de un estado a otro; no cambia nada si ya no está en `from`. `item_id` y `resource_id`: la pieza que creó y el recurso que guardó. `undo`: con qué se deshace. */
    settle(id: string, from: ActionProposal['status'], to: ActionProposal['status'], { error = null, outcome = null, item_id = null, resource_id = null, undo = null }: Partial<Pick<ActionProposal, 'error' | 'outcome' | 'item_id' | 'resource_id' | 'undo'>> = {}): void {
      db.prepare('UPDATE action_proposals SET status = ?, error = ?, outcome = ?, item_id = COALESCE(?, item_id), resource_id = ?, undo = ? WHERE id = ? AND status = ?').run(to, error, outcome, item_id, resource_id, undo === null ? null : JSON.stringify(undo), id, from);
    },

    /** Anota que lo confirmado se deshizo: ya no se puede deshacer otra vez. */
    undone(id: string, outcome: string): void {
      db.prepare('UPDATE action_proposals SET undo = NULL, undone_at = ?, outcome = ? WHERE id = ?').run(now(), outcome, id);
    },

    /** Al arrancar: de lo que se estaba ejecutando no se sabe si terminó, así que no se repite solo. */
    interruptConfirming(error: string): void {
      db.prepare("UPDATE action_proposals SET status = 'fallida', error = ? WHERE status = 'confirmando'").run(error);
    },
  };
}
