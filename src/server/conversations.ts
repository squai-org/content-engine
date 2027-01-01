import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { createAttachments, type NewAttachment } from './attachments-store.ts';
import { type Activity, type Conversation, type ConversationSummary, type Job, type Message, principalOf, type Profile, type Reference, type ThreadSession, type TurnChoice, type TurnModel } from './domain.ts';
import { transaction as inTransaction } from './transaction.ts';

/** Los hilos y sus mensajes: la historia del producto. La sesión del proveedor es una optimización que puede faltar. */
export const CONVERSATIONS_SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  title TEXT NOT NULL,
  session_id TEXT,
  session_context TEXT,
  session_spent_usd REAL NOT NULL DEFAULT 0,
  session_state TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS conversations_profile ON conversations (profile_id, updated_at);
CREATE TABLE IF NOT EXISTS conversation_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  refs TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,
  error TEXT,
  key TEXT UNIQUE,
  job_id TEXT,
  reply_to INTEGER UNIQUE,
  activity TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS conversation_messages_conversation ON conversation_messages (conversation_id, id);
CREATE INDEX IF NOT EXISTS conversation_messages_job ON conversation_messages (job_id);
`;

/** Un mensaje por responder, de la persona o de una rutina. `key` lo identifica: repetir el envío no lo duplica. */
export type Question = { key: string; text: string; refs: Reference[]; attachments: NewAttachment[]; author?: 'persona' | 'rutina'; choice?: TurnChoice | null };

type Row = Record<string, unknown>;

/** Lo que se guarda aparte de la sesión de un hilo; una de antes de este dato no lo trae. */
type SessionState = Pick<ThreadSession, 'pieces' | 'work' | 'tokens' | 'warm_until' | 'sources'>;
const UNKNOWN: SessionState = { pieces: {}, tokens: 0, warm_until: '' };

function toConversation({ session_id, session_context, session_spent_usd, session_state, ...row }: Row): Conversation {
  const state = session_state ? (JSON.parse(String(session_state)) as SessionState) : UNKNOWN;
  const session = session_id ? { id: String(session_id), context: String(session_context), spent_usd: Number(session_spent_usd), ...state } : null;
  return { ...(row as unknown as Conversation), session };
}

export function createConversations(db: DatabaseSync, now: () => string) {
  const attachments = createAttachments(db, now);

  function toMessage({ key: _key, job_id: _job, ...row }: Row): Message {
    return {
      ...(row as unknown as Message),
      refs: JSON.parse(String(row.refs)) as Reference[],
      attachments: attachments.of(Number(row.id), String(row.author)),
      activity: row.activity ? (JSON.parse(String(row.activity)) as Activity) : null,
      choice: row.choice ? (JSON.parse(String(row.choice)) as TurnChoice) : null,
      ran: row.ran ? (JSON.parse(String(row.ran)) as TurnModel) : null,
    };
  }

  const transaction = <T>(run: () => T): T => inTransaction(db, run);

  function insertQuestion(conversationId: string, { key, text, refs, attachments: sent, author = 'persona', choice }: Question, job: Job): void {
    const at = now();
    const { lastInsertRowid } = db.prepare(
      `INSERT INTO conversation_messages (conversation_id, author, text, refs, status, key, job_id, choice, created_at)
       VALUES (?, ?, ?, ?, 'pendiente', ?, ?, ?, ?)`,
    ).run(conversationId, author, text, JSON.stringify(refs), key, job.id, choice ? JSON.stringify(choice) : null, at);
    attachments.attach(Number(lastInsertRowid), sent);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(at, conversationId);
  }

  const messages = (id: string): Message[] =>
    (db.prepare('SELECT * FROM conversation_messages WHERE conversation_id = ? ORDER BY id').all(id) as Row[]).map(toMessage);

  return {
    /** Los hilos que la persona abrió aparte. La conversación de Principal no va: siempre está a la mano. */
    list(profile: Profile['id']): (Omit<ConversationSummary, 'proposal'> & { asked_by: Message['author'] })[] {
      return db
        .prepare(
          `SELECT id, title, updated_at,
             (SELECT status FROM conversation_messages WHERE conversation_id = conversations.id ORDER BY id DESC LIMIT 1) AS status,
             (SELECT author FROM conversation_messages WHERE conversation_id = conversations.id AND author <> 'coordinador' ORDER BY id DESC LIMIT 1) AS asked_by
           FROM conversations WHERE profile_id = ? AND id <> ? ORDER BY updated_at DESC, rowid DESC`,
        )
        .all(profile, principalOf(profile)) as unknown as ReturnType<typeof this.list>;
    },

    /** El hilo, solo si es de ese perfil. */
    get(profile: Profile['id'], id: string): Conversation | null {
      const row = db.prepare('SELECT * FROM conversations WHERE id = ? AND profile_id = ?').get(id, profile) as Row | undefined;
      return row ? toConversation(row) : null;
    },

    messages,

    hasAttachment(conversationId: string, attachmentId: string): boolean {
      return !!db.prepare(
        'SELECT 1 FROM attachments a JOIN conversation_messages m ON m.id = a.message_id WHERE a.id = ? AND m.conversation_id = ?',
      ).get(attachmentId, conversationId);
    },

    /** El hilo que ya guardó un mensaje con esa clave, de cualquier perfil. */
    withKey(key: string): Pick<Conversation, 'id' | 'profile_id'> | null {
      const row = db
        .prepare('SELECT id, profile_id FROM conversations WHERE id = (SELECT conversation_id FROM conversation_messages WHERE key = ?)')
        .get(key) as Pick<Conversation, 'id' | 'profile_id'> | undefined;
      return row ?? null;
    },

    /** Abre un hilo con su primer mensaje. El mensaje y su ejecución se guardan juntos o no se guardan. */
    open(profile: Profile['id'], title: string, question: Question, enqueue: () => Job, id: string = randomUUID()): string {
      return transaction(() => {
        const at = now();
        db.prepare('INSERT INTO conversations (id, profile_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, profile, title, at, at);
        insertQuestion(id, question, enqueue());
        return id;
      });
    },

    add(id: string, question: Question, enqueue: () => Job): void {
      transaction(() => insertQuestion(id, question, enqueue()));
    },

    /** Repite el mensaje como se envió: también con el modelo que se eligió para él. */
    retry(messageId: number, enqueue: () => Job): void {
      transaction(() => {
        db.prepare("UPDATE conversation_messages SET status = 'pendiente', error = NULL, activity = NULL, ran = NULL, job_id = ? WHERE id = ?").run(enqueue().id, messageId);
      });
    },

    /** La ejecución que está respondiendo un mensaje; null si ya terminó. */
    jobOf(messageId: number): string | null {
      const row = db.prepare("SELECT job_id FROM conversation_messages WHERE id = ? AND status = 'pendiente'").get(messageId) as Row | undefined;
      return row ? String(row.job_id) : null;
    },

    /** El turno de una ejecución: su hilo y el mensaje por responder; null si ya se respondió o falló. */
    turn(jobId: string): { conversation: Conversation; message: Message } | null {
      const row = db.prepare("SELECT * FROM conversation_messages WHERE job_id = ? AND status = 'pendiente'").get(jobId) as Row | undefined;
      if (!row) return null;
      const message = toMessage(row);
      const conversation = db.prepare('SELECT * FROM conversations WHERE id = ?').get(message.conversation_id) as Row;
      return { conversation: toConversation(conversation), message };
    },

    /** Guarda la respuesta y la sesión que la dio; sin sesión, el siguiente turno parte del hilo guardado. */
    answer(message: Message, text: string, refs: Reference[], session: ThreadSession | null): void {
      transaction(() => {
        const at = now();
        db.prepare("UPDATE conversation_messages SET status = 'respondido', error = NULL WHERE id = ?").run(message.id);
        const { lastInsertRowid } = db.prepare(
          `INSERT INTO conversation_messages (conversation_id, author, text, refs, status, reply_to, created_at)
           VALUES (?, 'coordinador', ?, ?, 'respondido', ?, ?)`,
        ).run(message.conversation_id, text, JSON.stringify(refs), message.id, at);
        attachments.hand(message.id, Number(lastInsertRowid));
        db.prepare('UPDATE conversations SET session_id = ?, session_context = ?, session_spent_usd = ?, session_state = ?, updated_at = ? WHERE id = ?').run(
          session?.id ?? null,
          session?.context ?? null,
          session?.spent_usd ?? 0,
          session ? JSON.stringify({ pieces: session.pieces, work: session.work, tokens: session.tokens, warm_until: session.warm_until, sources: session.sources } satisfies SessionState) : null,
          at,
          message.conversation_id,
        );
      });
    },

    /** Lo que lleva gastado la sesión del hilo, también si el turno no llega a responder. */
    spent(id: string, usd: number): void {
      db.prepare('UPDATE conversations SET session_spent_usd = ? WHERE id = ?').run(usd, id);
    },

    /** Cómo se respondió un mensaje, o hasta dónde se llegó. */
    saveActivity(messageId: number, activity: Activity): void {
      db.prepare('UPDATE conversation_messages SET activity = ? WHERE id = ?').run(JSON.stringify(activity), messageId);
    },

    /** Con qué modelo se respondió un mensaje, o se intentó. */
    saveModel(messageId: number, ran: TurnModel): void {
      db.prepare('UPDATE conversation_messages SET ran = ? WHERE id = ?').run(JSON.stringify(ran), messageId);
    },

    /** Olvida la sesión del hilo: el siguiente turno parte de lo guardado. */
    dropSession(id: string): void {
      db.prepare('UPDATE conversations SET session_id = NULL, session_context = NULL, session_spent_usd = 0, session_state = NULL WHERE id = ?').run(id);
    },

    fail(messageId: number, error: string): void {
      db.prepare("UPDATE conversation_messages SET status = 'fallido', error = ? WHERE id = ?").run(error, messageId);
      attachments.hand(messageId, null);
    },
  };
}
