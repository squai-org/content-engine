import type { DatabaseSync } from 'node:sqlite';

/**
 * Lo que el agente infirió al mirar cada versión de un recurso. Va por versión: sustituir un archivo deja la
 * descripción anterior con la versión anterior, y la nueva empieza sin ninguna. La clave lleva la biblioteca dueña:
 * un perfil creado como copia comparte los ids con su origen, pero desde ahí cada uno sigue con sus versiones.
 */
export const RESOURCE_DESCRIPTIONS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS resource_descriptions (
    key TEXT PRIMARY KEY,
    description TEXT NOT NULL DEFAULT '',
    error TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );
`;

/** `description` vacía con `error`: no se pudo leer. `attempts` cuenta los intentos fallidos. */
export type InferredDescription = { description: string; error: string | null; attempts: number };

export function createResourceDescriptions(db: DatabaseSync, now: () => string) {
  const get = (key: string): InferredDescription | null =>
    (db.prepare('SELECT description, error, attempts FROM resource_descriptions WHERE key = ?').get(key) as InferredDescription | undefined) ?? null;
  const described = (key: string, description: string): void => {
    db.prepare(
      `INSERT INTO resource_descriptions (key, description, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT (key) DO UPDATE SET description = ?2, error = NULL, updated_at = ?3`,
    ).run(key, description, now());
  };
  return {
    get,
    described,
    failed(key: string, error: string): void {
      db.prepare(
        `INSERT INTO resource_descriptions (key, error, attempts, updated_at) VALUES (?1, ?2, 1, ?3)
         ON CONFLICT (key) DO UPDATE SET error = ?2, attempts = attempts + 1, updated_at = ?3`,
      ).run(key, error, now());
    },
    /** Olvida una lectura fallida para volver a intentarla. */
    forget(key: string): void {
      db.prepare("DELETE FROM resource_descriptions WHERE key = ? AND description = ''").run(key);
    },
    /** La versión restaurada tiene los mismos bytes: hereda lo que ya se leyó de la original. */
    copy(from: string, to: string): void {
      const known = get(from);
      if (known?.description) described(to, known.description);
    },
  };
}

export type ResourceDescriptions = ReturnType<typeof createResourceDescriptions>;
