import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Job, Profile } from './domain.ts';

/** Los hilos y sus mensajes: la historia del producto. La sesión del proveedor es una optimización que puede faltar. */
export const CONVERSATIONS_SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  title TEXT NOT NULL,
  session_id TEXT,
  session_context TEXT,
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
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS conversation_messages_conversation ON conversation_messages (conversation_id, id);
CREATE INDEX IF NOT EXISTS conversation_messages_job ON conversation_messages (job_id);
`;

/** Lo que un mensaje cita, con la versión que tenía al enviarlo. */
export type Reference = { kind: 'pieza'; id: string; version: number };
export type Message = {
  id: number;
  conversation_id: string;
  author: 'persona' | 'coordinador';
  text: string;
  refs: Reference[];
  /** De un mensaje de la persona: si ya tiene respuesta. Una respuesta nace `respondido`. */
  status: 'pendiente' | 'respondido' | 'fallido';
  error: string | null;
  /** El mensaje de la persona que responde. */
  reply_to: number | null;
  created_at: string;
};
/** La sesión del proveedor de un hilo y la huella del contexto con que se abrió. */
export type ProviderSession = { id: string; context: string };
export type Conversation = {
  id: string;
  profile_id: string;
  title: string;
  session: ProviderSession | null;
  created_at: string;
  updated_at: string;
};

/** Un hilo en la lista de su perfil. */
export type ConversationSummary = Pick<Conversation, 'id' | 'title' | 'updated_at'> & { status: Message['status'] };
/** Un hilo como lo entrega la API: cada referencia con su título de ahora, o null si el perfil ya no tiene esa pieza. */
export type ConversationView = Pick<Conversation, 'id' | 'profile_id' | 'title'> & {
  messages: (Omit<Message, 'conversation_id' | 'reply_to' | 'refs'> & { refs: (Reference & { title: string | null })[] })[];
};

/** Un mensaje de la persona por guardar. `key` lo identifica: repetir el envío no lo duplica. */
export type Question = { key: string; text: string; refs: Reference[] };

type Row = Record<string, unknown>;

function toMessage({ key: _key, job_id: _job, ...row }: Row): Message {
  return { ...(row as unknown as Message), refs: JSON.parse(String(row.refs)) as Reference[] };
}

function toConversation({ session_id, session_context, ...row }: Row): Conversation {
  const session = session_id ? { id: String(session_id), context: String(session_context) } : null;
  return { ...(row as unknown as Conversation), session };
}

export function createConversations(db: DatabaseSync, now: () => string) {
  function transaction<T>(run: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function insertQuestion(conversationId: string, { key, text, refs }: Question, job: Job): void {
    const at = now();
    db.prepare(
      `INSERT INTO conversation_messages (conversation_id, author, text, refs, status, key, job_id, created_at)
       VALUES (?, 'persona', ?, ?, 'pendiente', ?, ?, ?)`,
    ).run(conversationId, text, JSON.stringify(refs), key, job.id, at);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(at, conversationId);
  }

  const messages = (id: string): Message[] =>
    (db.prepare('SELECT * FROM conversation_messages WHERE conversation_id = ? ORDER BY id').all(id) as Row[]).map(toMessage);

  return {
    list(profile: Profile['id']): ConversationSummary[] {
      return db
        .prepare(
          `SELECT id, title, updated_at,
             (SELECT status FROM conversation_messages WHERE conversation_id = conversations.id ORDER BY id DESC LIMIT 1) AS status
           FROM conversations WHERE profile_id = ? ORDER BY updated_at DESC, rowid DESC`,
        )
        .all(profile) as unknown as ConversationSummary[];
    },

    /** El hilo, solo si es de ese perfil. */
    get(profile: Profile['id'], id: string): Conversation | null {
      const row = db.prepare('SELECT * FROM conversations WHERE id = ? AND profile_id = ?').get(id, profile) as Row | undefined;
      return row ? toConversation(row) : null;
    },

    messages,

    /** El hilo que ya guardó un mensaje con esa clave, de cualquier perfil. */
    withKey(key: string): Pick<Conversation, 'id' | 'profile_id'> | null {
      const row = db
        .prepare('SELECT id, profile_id FROM conversations WHERE id = (SELECT conversation_id FROM conversation_messages WHERE key = ?)')
        .get(key) as Pick<Conversation, 'id' | 'profile_id'> | undefined;
      return row ?? null;
    },

    /** Abre un hilo con su primer mensaje. El mensaje y su ejecución se guardan juntos o no se guardan. */
    open(profile: Profile['id'], title: string, question: Question, enqueue: () => Job): string {
      return transaction(() => {
        const id = randomUUID();
        const at = now();
        db.prepare('INSERT INTO conversations (id, profile_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, profile, title, at, at);
        insertQuestion(id, question, enqueue());
        return id;
      });
    },

    add(id: string, question: Question, enqueue: () => Job): void {
      transaction(() => insertQuestion(id, question, enqueue()));
    },

    retry(messageId: number, enqueue: () => Job): void {
      transaction(() => {
        db.prepare("UPDATE conversation_messages SET status = 'pendiente', error = NULL, job_id = ? WHERE id = ?").run(enqueue().id, messageId);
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
    answer(message: Message, text: string, refs: Reference[], session: ProviderSession | null): void {
      transaction(() => {
        const at = now();
        db.prepare("UPDATE conversation_messages SET status = 'respondido', error = NULL WHERE id = ?").run(message.id);
        db.prepare(
          `INSERT INTO conversation_messages (conversation_id, author, text, refs, status, reply_to, created_at)
           VALUES (?, 'coordinador', ?, ?, 'respondido', ?, ?)`,
        ).run(message.conversation_id, text, JSON.stringify(refs), message.id, at);
        db.prepare('UPDATE conversations SET session_id = ?, session_context = ?, updated_at = ? WHERE id = ?').run(
          session?.id ?? null,
          session?.context ?? null,
          at,
          message.conversation_id,
        );
      });
    },

    fail(messageId: number, error: string): void {
      db.prepare("UPDATE conversation_messages SET status = 'fallido', error = ? WHERE id = ?").run(error, messageId);
    },
  };
}
