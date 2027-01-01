import type { DatabaseSync } from 'node:sqlite';
import type { FileFacts } from './domain.ts';

/**
 * Lo que consta de los archivos de una pieza. Cada fila vale para una huella de bytes, no para un nombre ni una versión:
 * otros bytes no tienen evidencia, y volver a los de antes la recupera. Nada se borra al limpiar los archivos intermedios.
 */
export const EVIDENCE_SCHEMA = `
CREATE TABLE IF NOT EXISTS output_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL,
  print TEXT NOT NULL,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS output_evidence_print ON output_evidence (item_id, print, kind);
`;

/** Lo que dejó quien produjo una salida. */
export type DeliveryEvidence = {
  /** Lo que declaró que revisó. */
  declared: string;
  /** Lo que declaró del audio del MP4 entregado tras recibir su medición; vacío si no la recibió. */
  heard: string;
  /** De un video, los segundos que vio en un borrador de esa misma composición, y cuántas hojas de capturas abrió. */
  seconds: number[];
  sheets: number;
  /** Cuántas imágenes vio que ya no son lo entregado. */
  outdated: number;
};
/** Lo que vio y anotó la mirada nueva de una salida completa. */
export type LookEvidence = { images: number; notes: string[] };

/** `medidas` y `vista` son de un archivo; `entrega`, `mirada` y `documento` (el PDF ya hecho con esas láminas), del conjunto que sale. `vista`: el productor recibió esos mismos bytes. */
export type Evidence = { medidas: FileFacts; vista: true; entrega: DeliveryEvidence; mirada: LookEvidence; documento: { asset: string } };

export function createEvidence(db: DatabaseSync, now: () => string) {
  const last = <K extends keyof Evidence>(item: string, print: string, kind: K): Evidence[K] | null => {
    const row = db.prepare('SELECT data FROM output_evidence WHERE item_id = ? AND print = ? AND kind = ? ORDER BY id DESC LIMIT 1').get(item, print, kind) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Evidence[K]) : null;
  };
  return {
    /** Lo último que consta de esos bytes. */
    last,
    add<K extends keyof Evidence>(item: string, print: string, kind: K, data: Evidence[K]): void {
      if (JSON.stringify(last(item, print, kind)) === JSON.stringify(data)) return;
      db.prepare('INSERT INTO output_evidence (item_id, print, kind, data, created_at) VALUES (?, ?, ?, ?, ?)').run(item, print, kind, JSON.stringify(data), now());
    },
  };
}
