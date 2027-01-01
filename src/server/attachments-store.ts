import type { DatabaseSync } from 'node:sqlite';
import { type Attachment, DELIVERED, InputError, MAX_ATTACHMENTS } from './domain.ts';

/** Los adjuntos del chat. Sin `message_id` están subidos y a la espera de enviarse. */
export const ATTACHMENTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  message_id INTEGER,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  use TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS attachments_message ON attachments (message_id, position);
`;

export type NewAttachment = Omit<Attachment, 'message_id'>;

export function createAttachments(db: DatabaseSync, now: () => string) {
  const read = (rows: unknown[]) =>
    rows.map((row) => {
      const { position: _position, created_at: _created, ...attachment } = row as Record<string, unknown>;
      return attachment as unknown as Attachment;
    });
  const get = (id: string): Attachment | null => read(db.prepare('SELECT * FROM attachments WHERE id = ?').all(id))[0] ?? null;

  return {
    /** El adjunto con ese id, de cualquier perfil: quien llama comprueba de quién es. */
    get,

    /** Guarda un adjunto subido. Si ese id ya existe, no cambia nada. */
    add({ id, profile_id, kind, name, mime, size, use }: NewAttachment): void {
      db.prepare(
        `INSERT INTO attachments (id, profile_id, kind, name, mime, size, use, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
      ).run(id, profile_id, kind, name, mime, size, use, now());
    },

    /** Los de un mensaje. Lo que el agente entrega mientras responde no es de la pregunta: se ve cuando pasa a su respuesta. */
    of: (messageId: number, author: string): Attachment[] =>
      read(db.prepare(`SELECT * FROM attachments WHERE message_id = ?${author === 'coordinador' ? '' : ` AND use <> '${DELIVERED}'`} ORDER BY position`).all(messageId)),

    /** Un archivo que dejó el agente para el mensaje que está respondiendo. */
    deliver(messageId: number, attachment: NewAttachment): void {
      const { given } = db.prepare(`SELECT COUNT(*) AS given FROM attachments WHERE message_id = ? AND use = '${DELIVERED}'`).get(messageId) as { given: number };
      if (given >= MAX_ATTACHMENTS) throw new InputError(`Una respuesta lleva hasta ${MAX_ATTACHMENTS} archivos.`);
      this.add(attachment);
      db.prepare('UPDATE attachments SET message_id = ?, position = ? WHERE id = ?').run(messageId, given, attachment.id);
    },

    /** Lo entregado pasa a la respuesta; con null, la respuesta falló y caduca como algo que nadie envió. */
    hand(questionId: number, answerId: number | null): void {
      db.prepare(`UPDATE attachments SET message_id = ? WHERE message_id = ? AND use = '${DELIVERED}'`).run(answerId, questionId);
    },

    /** Une los adjuntos a su mensaje, con el uso con que se enviaron. Va dentro de la transacción que guarda el mensaje. */
    attach(messageId: number, attachments: NewAttachment[]): void {
      attachments.forEach((attachment, position) => {
        this.add(attachment);
        db.prepare('UPDATE attachments SET message_id = ?, use = ?, position = ? WHERE id = ?').run(messageId, attachment.use, position, attachment.id);
      });
    },

    remove(id: string): void {
      db.prepare('DELETE FROM attachments WHERE id = ? AND message_id IS NULL').run(id);
    },

    /** Los que se subieron antes de esa fecha y nunca se enviaron. */
    unsentBefore: (date: string): Attachment[] => read(db.prepare('SELECT * FROM attachments WHERE message_id IS NULL AND created_at < ?').all(date)),
  };
}
