import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ATTEMPTS_SCHEMA, createAttempts } from './attempts-store.ts';
import {
  type Account,
  type Action,
  type Annotation,
  type Channel,
  type ChannelKey,
  DAY_MS,
  type Hook,
  type Item,
  type ItemEvent,
  type ItemVersion,
  type MusicTrack,
  type SoundDetails,
  type SoundImport,
  type MusicTags,
  type Job,
  type JobEvent,
  type Learning,
  type LearningScope,
  type LearningStatus,
  type LogEntry,
  type LogLevel,
  type LogQuery,
  isConnected,
  type MetricCounts,
  type Network,
  type NewItem,
  type Planning,
  type Profile,
  type Publication,
  type PublicationStatus,
  type PublishedLink,
  type ProfileIdentity,
  type ProfileSkillPreferences,
  SQUAI,
  type Spec,
  type Status,
  type Usage,
  type WorkspaceUpdateInfo,
  isBackdropFile,
} from './domain.ts';
import { createResourceDescriptions, RESOURCE_DESCRIPTIONS_SCHEMA } from './resource-descriptions.ts';
import { ATTACHMENTS_SCHEMA, createAttachments } from './attachments-store.ts';
import { CONVERSATIONS_SCHEMA, createConversations } from './conversations.ts';
import { AGENT_RUNS_SCHEMA, createAgentRuns } from './agent-runs.ts';
import { createSessions, SESSIONS_SCHEMA } from './session-store.ts';
import { CONNECTIONS_SCHEMA, createConnections } from './connections-store.ts';
import { createRoutines, ROUTINES_SCHEMA } from './routines-store.ts';
import { COORDINATION_SCHEMA, createCoordination } from './coordination-store.ts';
import { createResearch, RESEARCH_SCHEMA } from './research-store.ts';
import { COPY_CHANGES_SCHEMA, createCopyChanges, watchCopies } from './copy-changes.ts';
import { COPY_SCHEMA, createCopies, firstCopies } from './copy-store.ts';
import { createEvidence, EVIDENCE_SCHEMA } from './evidence-store.ts';
import { createPieceLetters, PIECE_LETTERS_SCHEMA } from './piece-letters-store.ts';
import { createPieceReports, PIECE_REPORTS_SCHEMA } from './piece-reports-store.ts';
import { createMemory, MEMORY_SCHEMA } from './memory-store.ts';
import { readSpec } from './preproduccion.ts';
import { type Lane, laneActions } from './queue.ts';
import { transaction } from './transaction.ts';
import { INITIAL_PLANNING, LEGACY_PLANNING } from './workspace-updates/117-planificacion-y-taxonomia.ts';


/** Lo mínimo para guardar una pieza: el título; lo demás toma su valor por defecto (el perfil dueño, squai). */
export type ItemSeed = Pick<NewItem, 'title'> &
  Partial<NewItem> &
  Partial<Pick<Item, 'conversation_id' | 'message_id'>> & { profile_id?: string; target_seconds?: number | null };

type Row = Record<string, unknown>;


const SCHEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  pillar TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT 'post',
  service TEXT NOT NULL DEFAULT '',
  funnel TEXT NOT NULL DEFAULT '',
  cta TEXT NOT NULL DEFAULT '',
  scheduled_at TEXT,
  status TEXT NOT NULL DEFAULT 'idea',
  spec TEXT,
  assets TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  annotations TEXT NOT NULL DEFAULT '[]',
  iteration INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS items_scheduled ON items (scheduled_at);
CREATE TABLE IF NOT EXISTS item_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  agent TEXT NOT NULL,
  item_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  run_after TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  target
);
CREATE TABLE IF NOT EXISTS job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  call TEXT,
  helper TEXT
);
CREATE INDEX IF NOT EXISTS job_events_job ON job_events (job_id, id);
CREATE TABLE IF NOT EXISTS hooks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  trigger TEXT NOT NULL,
  status TEXT,
  weekday INTEGER,
  time TEXT,
  action TEXT NOT NULL,
  agent TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fired TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS workspace_updates (
  number INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  applied TEXT NOT NULL,
  manual TEXT NOT NULL,
  reverted TEXT
);
CREATE TABLE IF NOT EXISTS workspace_backups (
  number INTEGER NOT NULL REFERENCES workspace_updates (number),
  path TEXT NOT NULL,
  content BLOB,
  PRIMARY KEY (number, path)
);
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('empresa', 'persona'))
);
CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL REFERENCES profiles (id),
  network TEXT NOT NULL,
  account_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  token TEXT NOT NULL DEFAULT '',
  expires_at INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE (profile_id, network)
);
CREATE TABLE IF NOT EXISTS publications (
  item_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  network TEXT NOT NULL,
  copy TEXT NOT NULL DEFAULT '',
  first_comment TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'programada',
  permalink TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (item_id, profile_id, network)
);
CREATE TABLE IF NOT EXISTS publication_results (
  item_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  network TEXT NOT NULL,
  metrics TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (item_id, profile_id, network)
);
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  level TEXT NOT NULL,
  event TEXT NOT NULL,
  message TEXT NOT NULL,
  item_id TEXT,
  job_id TEXT,
  request_id TEXT,
  details TEXT
);
CREATE INDEX IF NOT EXISTS logs_at ON logs (at);
CREATE TABLE IF NOT EXISTS learnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'global',
  scope_value TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  item_id TEXT,
  promoted_to TEXT NOT NULL DEFAULT '',
  merged_into INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS music (
  id TEXT PRIMARY KEY,
  file TEXT NOT NULL,
  title TEXT NOT NULL,
  mood TEXT NOT NULL DEFAULT '',
  bpm INTEGER,
  duration REAL,
  source TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sound_imports (
  id TEXT PRIMARY KEY,
  sound_id TEXT NOT NULL,
  name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  license TEXT NOT NULL DEFAULT '',
  attribution TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS carousel_drafts (
  profile_id TEXT NOT NULL,
  name TEXT NOT NULL,
  revision INTEGER NOT NULL,
  base TEXT NOT NULL,
  content TEXT NOT NULL,
  original TEXT NOT NULL,
  PRIMARY KEY (profile_id, name)
);
CREATE TABLE IF NOT EXISTS visual_templates (
  profile_id TEXT NOT NULL,
  name TEXT NOT NULL,
  draft TEXT NOT NULL,
  revision INTEGER NOT NULL,
  active INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (profile_id, name)
);
CREATE TABLE IF NOT EXISTS visual_template_versions (
  profile_id TEXT NOT NULL,
  name TEXT NOT NULL,
  number INTEGER NOT NULL,
  document TEXT NOT NULL,
  restored_from INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (profile_id, name, number)
);
CREATE TABLE IF NOT EXISTS visual_template_chats (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS visual_template_chats_template ON visual_template_chats (profile_id, name);
CREATE TABLE IF NOT EXISTS visual_template_turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES visual_template_chats(id),
  request TEXT NOT NULL,
  revision INTEGER NOT NULL,
  selection TEXT NOT NULL,
  status TEXT NOT NULL,
  reply TEXT NOT NULL DEFAULT '',
  operations TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  progress TEXT NOT NULL DEFAULT '',
  cost_usd REAL NOT NULL DEFAULT 0,
  applied_revision INTEGER,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS visual_template_turns_chat ON visual_template_turns (chat_id);
-- skill_drafts, skill_chats y skill_turns eran del catálogo retirado (ADR 0005): se conservan sus filas, ya no se leen.
CREATE TABLE IF NOT EXISTS skill_drafts (
  skill TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  revision INTEGER NOT NULL,
  restored_from INTEGER,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS skill_chats (
  id TEXT PRIMARY KEY,
  skill TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS skill_chats_skill ON skill_chats (skill);
CREATE TABLE IF NOT EXISTS skill_turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES skill_chats(id),
  request TEXT NOT NULL,
  reference TEXT,
  revision INTEGER NOT NULL,
  status TEXT NOT NULL,
  reply TEXT NOT NULL DEFAULT '',
  proposal TEXT,
  error TEXT,
  progress TEXT NOT NULL DEFAULT '',
  cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS skill_turns_chat ON skill_turns (chat_id);
CREATE TABLE IF NOT EXISTS brands (
  profile_id TEXT PRIMARY KEY,
  draft TEXT NOT NULL,
  revision INTEGER NOT NULL,
  active INTEGER,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS brand_versions (
  profile_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  document TEXT NOT NULL,
  restored_from INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (profile_id, number)
);
CREATE TABLE IF NOT EXISTS brand_chats (
  id TEXT PRIMARY KEY,
  skill TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS brand_chats_profile ON brand_chats (skill);
CREATE TABLE IF NOT EXISTS brand_turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES brand_chats(id),
  request TEXT NOT NULL,
  reference TEXT,
  revision INTEGER NOT NULL,
  status TEXT NOT NULL,
  reply TEXT NOT NULL DEFAULT '',
  proposal TEXT,
  error TEXT,
  progress TEXT NOT NULL DEFAULT '',
  cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS brand_turns_chat ON brand_turns (chat_id);
CREATE TABLE IF NOT EXISTS item_versions (
  item_id TEXT NOT NULL,
  iteration INTEGER NOT NULL,
  spec TEXT NOT NULL,
  insumos TEXT,
  music_id TEXT,
  replay TEXT,
  assets TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  PRIMARY KEY (item_id, iteration)
);
`;

/** Marca de que los aprendizajes de la base de antes ya se importaron. */
const LEGACY_LEARNINGS_IMPORTED = 'aprendizajes.importados';

/** La clave en settings de la planificación de un perfil. */
function planningKey(profile: string): string {
  return `planning:${profile}`;
}

/** La clave en settings de los perfiles que tiene en cuenta el planner. */
const PLANNER_PROFILES = 'planner.profiles';

/** Tope de lo que se guarda de cada evento; el prompt trae las bases y skills del perfil y debe caber entero. */
const MAX_EVENT_BODY = 40000;

/** Columnas de uso de `jobs`, que se suman intento a intento. `session_id` guarda la del último. */
const USAGE_SUMS = [
  'cost_usd',
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'turns',
  'duration_ms',
] as const;
const ZERO_USAGE: Usage = {
  cost_usd: 0,
  input_tokens: 0,
  output_tokens: 0,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  turns: 0,
  duration_ms: 0,
  session_id: '',
};
const PUBLICATION_COLUMNS = ['copy', 'first_comment', 'status', 'permalink', 'error', 'attempts', 'assets', 'document', 'withdrawn', 'approved_account', 'format', 'external_id', 'submission'] as const;
export type PublicationPatch = Partial<Pick<Publication, (typeof PUBLICATION_COLUMNS)[number]>>;

const KEEP_JOBS = 300;
export const LOG_RETENTION_MS = 30 * DAY_MS;
const LOG_LIMIT = 200;
const LOG_LIMIT_MAX = 1000;

const ITEM_COLUMNS = [
  'title',
  'message',
  'pillar',
  'format',
  'service',
  'funnel',
  'cta',
  'hook',
  'situation',
  'conversions',
  'scheduled_at',
  'spec',
  'assets',
  'annotations',
  'iteration',
  'footage',
  'story_material',
  'voiceover',
  'keep_visible',
  'approved_at',
  'target_seconds',
  'music_id',
  'insumos',
  'finished_at',
  'cleaned_at',
  'final_file',
] as const;

export type ItemPatch = Partial<Pick<Item, (typeof ITEM_COLUMNS)[number]>>;

function toItem(row: Row): Item {
  return {
    ...(row as unknown as Item),
    spec: row.spec ? readSpec(row.spec as string) : null,
    assets: JSON.parse(row.assets as string) as string[],
    annotations: JSON.parse(row.annotations as string) as Annotation[],
    voiceover: row.voiceover === 1,
    final_file: row.final_file ? (JSON.parse(row.final_file as string) as Item['final_file']) : null,
  };
}

function toLog(row: Row): LogEntry {
  return {
    ...(row as unknown as LogEntry),
    details: row.details ? (JSON.parse(row.details as string) as Record<string, unknown>) : null,
  };
}

function toLearning(row: Row): Learning {
  const { scope, scope_value, ...rest } = row;
  return {
    ...(rest as unknown as Learning),
    scope: { kind: scope, value: scope_value } as LearningScope,
  };
}

/** Lo que se puede cambiar de un aprendizaje. */
export type LearningPatch = Partial<Pick<Learning, 'text' | 'scope' | 'status' | 'reason' | 'promoted_to' | 'merged_into'>>;

function toMusic(row: Row): MusicTrack {
  return {
    id: String(row.id),
    file: String(row.file),
    title: String(row.title),
    mood: String(row.mood),
    bpm: row.bpm === null ? null : Number(row.bpm),
    duration: row.duration === null ? null : Number(row.duration),
    source: String(row.source),
    kind: row.kind === 'efecto' ? 'efecto' : 'musica',
    description: String(row.description),
    tags: JSON.parse(String(row.tags)) as string[],
    author: String(row.author),
    license: String(row.license),
    attribution: String(row.attribution),
    hash: String(row.hash),
    created_at: String(row.created_at),
  };
}

function toHook(row: Row): Hook {
  return { ...(row as unknown as Hook), enabled: row.enabled === 1 };
}

/**
 * Agrega la columna a la tabla si le falta. El ALTER y el relleno de datos (backfill) van en una
 * sola transacción: si el proceso se corta a la mitad, la columna no queda creada sin sus datos y
 * el siguiente arranque vuelve a migrar.
 */
export function addColumn(db: DatabaseSync, table: string, name: string, ddl: string, backfill?: () => void): void {
  if (hasColumn(db, table, name)) return;
  db.exec('BEGIN');
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`.trim());
    backfill?.();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function hasColumn(db: DatabaseSync, table: string, name: string): boolean {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).some((column) => column.name === name);
}

/** Quita las columnas que la tabla todavía tenga, todas en una sola transacción. */
function dropColumns(db: DatabaseSync, table: string, names: string[]): void {
  db.exec('BEGIN');
  try {
    for (const name of names) if (hasColumn(db, table, name)) db.exec(`ALTER TABLE ${table} DROP COLUMN ${name}`);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * La marca de que los reels animados de antes ya pasaron a motion. Se migra una sola vez: después, un reel sin
 * video es uno que espera su grabación.
 */
export const MOTION_MIGRATION = 'migracion:motion';

/** Los reels animados de antes, y los aprendizajes de su formato que salieron de ellos, pasan a motion. */
function migrateMotion(db: DatabaseSync): void {
  if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(MOTION_MIGRATION)) return;
  db.exec('BEGIN');
  try {
    // Un reel sin video grabado (vacío o con una foto de otro formato) era un reel animado: ahora es un motion.
    const animated = (db.prepare("SELECT id, footage FROM items WHERE format = 'reel'").all() as Row[])
      .filter((row) => !row.footage || isBackdropFile(String(row.footage)))
      .map((row) => String(row.id));
    const format = db.prepare("UPDATE items SET format = 'motion' WHERE id = ?");
    for (const id of animated) format.run(id);
    const learning = db.prepare("UPDATE learnings SET scope_value = 'motion' WHERE scope = 'formato' AND scope_value = 'reel' AND item_id = ?");
    for (const id of animated) learning.run(id);
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(MOTION_MIGRATION, new Date().toISOString());
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * Hasta #245 un aprendizaje valía para una lista de perfiles, vacía para todos. Ahora es de uno: el que vale para
 * varios queda en el de su pieza (o en squai) y se copia a los demás, que guardan de cuál salieron. Lo cerrado
 * (descartado, fusionado, archivado o promovido) ya no vale para nadie: se queda en uno, como registro.
 */
function splitLearnings(db: DatabaseSync): void {
  const listed = (db.prepare('PRAGMA table_info(learnings)').all() as Row[]).some(({ name }) => name === 'profiles');
  const everyone = (db.prepare('SELECT id FROM profiles ORDER BY id').all() as Row[]).map(({ id }) => String(id));
  const rows = db.prepare('SELECT learnings.*, items.profile_id AS owner FROM learnings LEFT JOIN items ON items.id = learnings.item_id ORDER BY learnings.id').all() as Row[];
  const assign = db.prepare('UPDATE learnings SET profile_id = ? WHERE id = ?');
  const copy = db.prepare(
    `INSERT INTO learnings (text, scope, scope_value, status, item_id, promoted_to, merged_into, created_at, updated_at, profile_id, copied_from)
     SELECT text, scope, scope_value, status, item_id, promoted_to, merged_into, created_at, updated_at, ?, id FROM learnings WHERE id = ?`,
  );
  for (const row of rows) {
    const chosen = listed ? (JSON.parse(String(row.profiles)) as string[]) : [];
    const profiles = chosen.length ? chosen : everyone;
    const first = [String(row.owner), SQUAI.id].find((id) => profiles.includes(id)) ?? profiles[0];
    assign.run(first, row.id as number);
    if (row.status !== 'aprobado' && row.status !== 'pendiente') continue;
    for (const profile of profiles) if (profile !== first) copy.run(profile, row.id as number);
  }
}

/**
 * Hasta #246 la pieza guardaba aparte la palabra que pedía por mensaje directo. El copy, que ya la lleva escrita, no cambia:
 * la palabra se copia a su respaldo y la columna sale en la misma transacción.
 */
function retireCtaWords(db: DatabaseSync): void {
  if (!hasColumn(db, 'items', 'cta_word')) return;
  db.exec('BEGIN');
  try {
    db.exec('CREATE TABLE IF NOT EXISTS retired_cta_words (item_id TEXT PRIMARY KEY, word TEXT NOT NULL)');
    // Si la columna volvió con la versión anterior, manda lo que tenga ahora: una palabra borrada allí no reaparece.
    db.exec('DELETE FROM retired_cta_words');
    db.exec("INSERT INTO retired_cta_words (item_id, word) SELECT id, cta_word FROM items WHERE cta_word != ''");
    db.exec('ALTER TABLE items DROP COLUMN cta_word');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * Devuelve la columna con lo respaldado, para volver a la versión anterior de la app: ver docs/transicion-editorial.md.
 * Es lo último antes de instalarla, porque abrir la base con esta versión la vuelve a retirar. Dice cuántas recuperó.
 */
export function restoreCtaWords(path: string): number {
  const db = new DatabaseSync(path);
  try {
    let restored = 0;
    addColumn(db, 'items', 'cta_word', "TEXT NOT NULL DEFAULT ''", () => {
      if (!hasColumn(db, 'retired_cta_words', 'word')) return;
      const { changes } = db.prepare('UPDATE items SET cta_word = word FROM retired_cta_words WHERE item_id = items.id').run();
      restored = Number(changes);
    });
    return restored;
  } finally {
    db.close();
  }
}

/** Lo que la pieza guardaba antes de tener publicaciones: ahora vive en cada publicación. */
const LEGACY_ITEM_COLUMNS = ['copy', 'first_comment', 'permalink', 'network'];

export function createStore(path: string, clock: () => Date = () => new Date()) {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  db.exec(RESOURCE_DESCRIPTIONS_SCHEMA);
  db.exec(CONVERSATIONS_SCHEMA);
  db.exec(SESSIONS_SCHEMA);
  db.exec(AGENT_RUNS_SCHEMA);
  db.exec(ATTEMPTS_SCHEMA);
  db.exec(ATTACHMENTS_SCHEMA);
  db.exec(COORDINATION_SCHEMA);
  db.exec(RESEARCH_SCHEMA);
  db.exec(ROUTINES_SCHEMA);
  db.exec(CONNECTIONS_SCHEMA);
  db.exec(COPY_SCHEMA);
  db.exec(EVIDENCE_SCHEMA);
  db.exec(PIECE_REPORTS_SCHEMA);
  db.exec(PIECE_LETTERS_SCHEMA);
  db.exec(COPY_CHANGES_SCHEMA);
  addColumn(db, 'copy_versions', 'figures', 'TEXT');
  db.exec(MEMORY_SCHEMA);
  // Una base de antes de las publicaciones: la pieza todavía guarda su copy.
  const legacy = hasColumn(db, 'items', 'copy');
  if (legacy) addColumn(db, 'items', 'first_comment', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'publications', 'published_account', 'TEXT', () => {
    db.exec(`UPDATE publications SET published_account = (
      SELECT account_id FROM channels WHERE channels.profile_id = publications.profile_id
        AND channels.network = publications.network
    ) WHERE network = 'linkedin' AND permalink IS NOT NULL`);
  });
  addColumn(db, 'publications', 'published_at', 'TEXT');
  // Cómo se respondió cada mensaje del chat: vacía en los de antes.
  addColumn(db, 'conversation_messages', 'activity', 'TEXT');
  addColumn(db, 'agent_runs', 'recovered', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'agent_runs', 'requested', "TEXT NOT NULL DEFAULT ''");
  // De qué intento fue cada respuesta: en las de antes solo se sabe si la ejecución tuvo uno.
  addColumn(db, 'agent_runs', 'attempt', 'INTEGER', () => db.exec('UPDATE agent_runs SET attempt = 1 WHERE job_id IN (SELECT id FROM jobs WHERE attempts = 1)'));
  addColumn(db, 'agent_runs', 'helper', 'TEXT');
  addColumn(db, 'agent_runs', 'helpers', "TEXT NOT NULL DEFAULT '[]'");
  // Una respuesta sin costo ni texto de salida se guardaba en cero porque no informó su uso.
  addColumn(db, 'agent_runs', 'reported', 'INTEGER NOT NULL DEFAULT 1', () => db.exec('UPDATE agent_runs SET reported = 0 WHERE cost_usd = 0 AND output_tokens = 0'));
  addColumn(db, 'channels', 'scopes', 'TEXT');
  addColumn(db, 'items', 'footage', "TEXT NOT NULL DEFAULT ''");
  // De dónde salió una plantilla visual importada de una HTML: el original y el informe de la importación.
  addColumn(db, 'visual_templates', 'origin', 'TEXT');
  // Las skills de generación con que se publicó cada versión de una plantilla visual: el aviso si cambian.
  addColumn(db, 'visual_template_versions', 'skills', 'TEXT');
  addColumn(db, 'items', 'keep_visible', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'items', 'conversation_id', 'TEXT');
  addColumn(db, 'items', 'message_id', 'INTEGER');
  retireCtaWords(db);
  addColumn(db, 'items', 'conversions', 'INTEGER');
  // Las anotaciones libres de antes pasan a ser una anotación general. notes queda sin uso.
  addColumn(db, 'items', 'annotations', "TEXT NOT NULL DEFAULT '[]'", () => {
    const legacy = db.prepare("SELECT id, notes FROM items WHERE trim(notes) != ''").all() as Row[];
    const migrate = db.prepare("UPDATE items SET annotations = ?, notes = '' WHERE id = ?");
    for (const row of legacy) {
      migrate.run(JSON.stringify([{ target: 'general', text: String(row.notes).trim() }]), row.id as string);
    }
  });
  for (const column of ['hook', 'situation']) addColumn(db, 'items', column, "TEXT NOT NULL DEFAULT ''");
  // La preproducción aprobada y la duración objetivo: columnas nuevas, vacías en las piezas de antes.
  addColumn(db, 'items', 'approved_at', 'TEXT');
  addColumn(db, 'items', 'target_seconds', 'REAL');
  // La música de la pieza y sus propuestas: columnas nuevas, vacías en las piezas de antes.
  addColumn(db, 'items', 'music_id', 'TEXT');
  addColumn(db, 'items', 'music_options', "TEXT NOT NULL DEFAULT '[]'");
  // La biblioteca de sonidos guarda también efectos y la procedencia: columnas nuevas, con los temas de antes como música.
  addColumn(db, 'music', 'kind', "TEXT NOT NULL DEFAULT 'musica'");
  addColumn(db, 'music', 'description', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'music', 'tags', "TEXT NOT NULL DEFAULT '[]'");
  addColumn(db, 'music', 'author', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'music', 'license', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'music', 'attribution', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'music', 'hash', "TEXT NOT NULL DEFAULT ''");
  // El selector de la story: foto o video. Las stories de antes quedan como story de foto.
  addColumn(db, 'items', 'story_material', "TEXT NOT NULL DEFAULT 'foto'");
  // La voz en off del motion: los motion de antes quedan sin voz.
  addColumn(db, 'items', 'voiceover', 'INTEGER NOT NULL DEFAULT 0');
  // Las excepciones de skills de la pieza: las piezas de antes heredan todo de su perfil.
  addColumn(db, 'items', 'skill_overrides', "TEXT NOT NULL DEFAULT '{}'");
  // Los insumos aprobados de la pieza: las piezas de antes no los tienen y siguen leyendo el perfil actual.
  addColumn(db, 'items', 'insumos', 'TEXT');
  addColumn(db, 'conversations', 'session_spent_usd', 'REAL NOT NULL DEFAULT 0');
  // Las publicadas de antes terminan donde quedaron: su limpieza cuenta desde su última actualización.
  addColumn(db, 'items', 'finished_at', 'TEXT', () => db.exec("UPDATE items SET finished_at = updated_at WHERE status = 'publicada'"));
  addColumn(db, 'items', 'cleaned_at', 'TEXT');
  addColumn(db, 'item_versions', 'replay', 'TEXT');
  // De las versiones de antes solo quedan los archivos de la que está en uso.
  addColumn(db, 'item_versions', 'assets', "TEXT NOT NULL DEFAULT '[]'", () =>
    db.exec('UPDATE item_versions SET assets = (SELECT assets FROM items WHERE id = item_id) WHERE iteration = (SELECT iteration FROM items WHERE id = item_id)'));
  // Cada pieza de antes queda de squai, con su publicación en el Instagram de squai: el copy, el primer
  // comentario y el permalink de la pieza, y publicada si la pieza ya lo estaba.
  addColumn(db, 'items', 'profile_id', `TEXT NOT NULL DEFAULT '${SQUAI.id}'`, () => {
    if (!legacy) return;
    db.prepare(
      `INSERT OR IGNORE INTO publications (item_id, profile_id, network, copy, first_comment, status, permalink, created_at, updated_at)
       SELECT id, profile_id, 'instagram', copy, first_comment,
              CASE status WHEN 'publicada' THEN 'publicada' WHEN 'publicando' THEN 'publicando' ELSE 'programada' END,
              permalink, created_at, updated_at
       FROM items`,
    ).run();
  });
  // Con las publicaciones ya completas, la pieza suelta lo que ahora vive en ellas.
  if (legacy) dropColumns(db, 'items', LEGACY_ITEM_COLUMNS);
  // Las publicaciones de antes no tienen salida propia: la toman de la pieza al enviarse.
  addColumn(db, 'publications', 'assets', 'TEXT');
  // El texto que ya tenía cada canal es su primera versión, y lo aprobado sigue aprobado.
  addColumn(db, 'publications', 'withdrawn', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'publications', 'approved_account', 'TEXT');
  addColumn(db, 'publications', 'copy_version', 'INTEGER', () => firstCopies(db));
  addColumn(db, 'publications', 'format', 'TEXT');
  addColumn(db, 'publications', 'external_id', 'TEXT');
  addColumn(db, 'publications', 'submission', 'TEXT');
  addColumn(db, 'publications', 'revision', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'publications', 'document', 'TEXT');
  watchCopies(db);
  addColumn(db, 'items', 'final_file', 'TEXT');
  addColumn(db, 'conversations', 'session_state', 'TEXT');
  addColumn(db, 'conversation_messages', 'choice', 'TEXT');
  addColumn(db, 'conversation_messages', 'ran', 'TEXT');
  addColumn(db, 'assignments', 'target', 'TEXT');
  addColumn(db, 'assignments', 'plan', 'TEXT');
  addColumn(db, 'assignments', 'specialist', 'TEXT');
  addColumn(db, 'assignments', 'source', 'TEXT');
  addColumn(db, 'action_proposals', 'undo', 'TEXT');
  addColumn(db, 'action_proposals', 'undone_at', 'TEXT');
  addColumn(db, 'action_proposals', 'resource_id', 'TEXT');
  for (const column of [...USAGE_SUMS, 'session_id']) {
    const type = column === 'session_id' ? "TEXT NOT NULL DEFAULT ''" : column === 'cost_usd' ? 'REAL NOT NULL DEFAULT 0' : 'INTEGER NOT NULL DEFAULT 0';
    addColumn(db, 'jobs', column, type);
  }
  // Sin tipo a propósito: guarda 'copy' como texto y la lámina como número, y los devuelve igual.
  addColumn(db, 'jobs', 'target', '');
  // La foto del perfil sale de su canal: la columna de antes sobra.
  dropColumns(db, 'profiles', ['avatar']);
  db.prepare('INSERT OR IGNORE INTO profiles (id, name, type) VALUES (?, ?, ?)').run(SQUAI.id, SQUAI.name, SQUAI.type);
  // Sin elegir a quién planifica el planner, solo Squai: queda guardado, así nadie lo supone al leerlo.
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(PLANNER_PROFILES, JSON.stringify([SQUAI.id]));
  addColumn(db, 'learnings', 'copied_from', 'INTEGER');
  addColumn(db, 'learnings', 'profile_id', "TEXT NOT NULL DEFAULT ''", () => splitLearnings(db));
  addColumn(db, 'learnings', 'reason', "TEXT NOT NULL DEFAULT ''");
  // De quién es cada paso cuando varios trabajan en la misma ejecución. Los de antes quedan sin ese dato.
  addColumn(db, 'job_events', 'call', 'TEXT');
  addColumn(db, 'job_events', 'helper', 'TEXT');
  dropColumns(db, 'learnings', ['profiles']);
  // La planificación que la versión anterior guardaba para todo pasa a ser la de squai y la clave vieja se borra.
  db.exec('BEGIN');
  try {
    db.prepare("INSERT OR IGNORE INTO settings (key, value) SELECT ?, value FROM settings WHERE key = 'planning'").run(planningKey(SQUAI.id));
    db.exec("DELETE FROM settings WHERE key = 'planning'");
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  // Hasta #117 el perfil que no guardaba su planificación tomaba la de squai del código: la conserva guardada.
  // Un perfil creado después nace con la suya, así que esto solo agrega la de los que ya existían.
  const keep = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const row of db.prepare('SELECT id FROM profiles').all() as Row[]) {
    keep.run(planningKey(row.id as string), JSON.stringify(LEGACY_PLANNING));
  }
  migrateMotion(db);
  const now = () => clock().toISOString();

  /** Las publicaciones de la pieza, una por canal, en el orden en que se activaron. */
  function listPublications(itemId: string): Publication[] {
    return db
      .prepare('SELECT * FROM publications WHERE item_id = ? ORDER BY created_at, rowid')
      .all(itemId)
      .map((row) => ({ ...row, assets: row.assets ? JSON.parse(String(row.assets)) : null, submission: row.submission ? JSON.parse(String(row.submission)) : null, withdrawn: row.withdrawn === 1 }) as unknown as Publication);
  }

  /** Los canales del perfil (o todos), en el orden en que se conectaron por primera vez. */
  function listChannels(profile?: string): Channel[] {
    const rows = (
      profile === undefined
        ? db.prepare('SELECT * FROM channels ORDER BY id').all()
        : db.prepare('SELECT * FROM channels WHERE profile_id = ? ORDER BY id').all(profile)
    ) as Row[];
    return rows.map((row) => ({
      id: Number(row.id),
      profile_id: String(row.profile_id),
      network: row.network as Network,
      accountId: String(row.account_id),
      username: String(row.username),
      avatar: String(row.avatar),
      token: String(row.token),
      expiresAt: row.expires_at === null ? null : Number(row.expires_at),
      ...(row.scopes ? { scopes: JSON.parse(String(row.scopes)) as string[] } : {}),
    }));
  }

  function withChannels(row: Row): Profile {
    const connected = listChannels(String(row.id)).filter((channel) => isConnected(channel, clock()));
    return {
      id: String(row.id),
      name: String(row.name),
      type: row.type as Profile['type'],
      avatar: connected[0]?.avatar ?? '',
      active: connected.length > 0,
    };
  }

  function getItem(id: string): Item | null {
    const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Row | undefined;
    return row ? toItem(row) : null;
  }

  function addEvent(itemId: string, kind: string, detail = ''): void {
    db.prepare('INSERT INTO item_events (item_id, at, kind, detail) VALUES (?, ?, ?, ?)').run(
      itemId,
      now(),
      kind,
      detail,
    );
  }

  function getSetting<T>(key: string, fallback: T): T {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined;
    return row ? (JSON.parse(row.value as string) as T) : fallback;
  }

  function setSetting(key: string, value: unknown): void {
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).run(key, JSON.stringify(value));
  }

  function getLearning(id: number): Learning | null {
    const row = db
      .prepare('SELECT learnings.*, items.title AS item_title FROM learnings LEFT JOIN items ON items.id = learnings.item_id WHERE learnings.id = ?')
      .get(id) as Row | undefined;
    return row ? toLearning(row) : null;
  }

  function sumUsage(where: string, params: string[]): Usage {
    const sums = USAGE_SUMS.map((column) => `COALESCE(SUM(${column}), 0) AS ${column}`).join(', ');
    const row = db.prepare(`SELECT ${sums} FROM jobs ${where}`).get(...params) as Row;
    return { ...ZERO_USAGE, ...(row as unknown as Usage), session_id: '' };
  }

  return {
    getItem,
    addEvent,
    getSetting,
    setSetting,

    deleteSetting(key: string): void {
      db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    },

    /** Guarda la pieza con una publicación por canal, cada una con el primer comentario pedido; sin canales, solo el Instagram de su perfil dueño. */
    createItem(input: ItemSeed, channels?: ChannelKey[]): Item {
      const id = randomUUID();
      const at = now();
      const owner = input.profile_id ?? SQUAI.id;
      db.prepare(
        `INSERT INTO items (id, profile_id, title, message, pillar, format, service, funnel, cta, hook, situation, scheduled_at, target_seconds, story_material, voiceover, conversation_id, message_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        owner,
        input.title,
        input.message ?? '',
        input.pillar ?? '',
        input.format ?? 'post',
        input.service ?? '',
        input.funnel ?? '',
        input.cta ?? '',
        input.hook ?? '',
        input.situation ?? '',
        input.scheduled_at ?? null,
        input.target_seconds ?? null,
        input.story_material ?? 'foto',
        input.voiceover ? 1 : 0,
        input.conversation_id ?? null,
        input.message_id ?? null,
        at,
        at,
      );
      const publish = db.prepare(
        'INSERT INTO publications (item_id, profile_id, network, first_comment, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const channel of channels ?? [{ profile_id: owner, network: 'instagram' }]) {
        publish.run(id, channel.profile_id, channel.network, input.first_comment ?? '', at, at);
      }
      addEvent(id, 'creada');
      return getItem(id) as Item;
    },

    listItems(range: { from?: string; to?: string; status?: Status } = {}): Item[] {
      const where: string[] = [];
      const params: string[] = [];
      if (range.from) {
        where.push('(scheduled_at IS NULL OR scheduled_at >= ?)');
        params.push(range.from);
      }
      if (range.to) {
        where.push('(scheduled_at IS NULL OR scheduled_at < ?)');
        params.push(range.to);
      }
      if (range.status) {
        where.push('status = ?');
        params.push(range.status);
      }
      const sql = `SELECT * FROM items ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY scheduled_at IS NULL, scheduled_at, created_at`;
      return (db.prepare(sql).all(...params) as Row[]).map(toItem);
    },

    recentTitles(profile: string, limit: number): string[] {
      const rows = db
        .prepare('SELECT title FROM items WHERE profile_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(profile, limit) as Row[];
      return rows.map((row) => row.title as string);
    },

    /** Las piezas en `status` con fecha hasta `untilIso`, la más antigua primero. */
    scheduledUntil(status: Status, untilIso: string): Item[] {
      const rows = db
        .prepare(
          `SELECT * FROM items WHERE status = ? AND scheduled_at IS NOT NULL AND scheduled_at <= ? ORDER BY scheduled_at`,
        )
        .all(status, untilIso) as Row[];
      return rows.map(toItem);
    },

    updateItem(id: string, patch: ItemPatch): Item {
      const sets: string[] = [];
      const params: (string | number | null)[] = [];
      for (const column of ITEM_COLUMNS) {
        if (!(column in patch)) continue;
        const value = patch[column];
        sets.push(`${column} = ?`);
        if (column === 'spec' || column === 'final_file') params.push(value ? JSON.stringify(value) : null);
        else if (column === 'assets' || column === 'annotations') params.push(JSON.stringify(value));
        else if (column === 'voiceover') params.push(value ? 1 : 0);
        else params.push(value as string | number | null);
      }
      sets.push('updated_at = ?');
      params.push(now(), id);
      db.prepare(`UPDATE items SET ${sets.join(', ')} WHERE id = ?`).run(...params);
      return getItem(id) as Item;
    },

    setStatus(id: string, status: Status, error: string | null): Item {
      db.prepare('UPDATE items SET status = ?, error = ?, updated_at = ? WHERE id = ?').run(
        status,
        error,
        now(),
        id,
      );
      return getItem(id) as Item;
    },

    deleteItem(id: string): void {
      db.prepare('DELETE FROM items WHERE id = ?').run(id);
      db.prepare('DELETE FROM item_versions WHERE item_id = ?').run(id);
      db.prepare('DELETE FROM item_events WHERE item_id = ?').run(id);
      db.prepare('DELETE FROM publications WHERE item_id = ?').run(id);
      db.prepare('DELETE FROM publication_results WHERE item_id = ?').run(id);
      db.prepare('DELETE FROM copy_versions WHERE item_id = ?').run(id);
      db.prepare('DELETE FROM copy_reports WHERE item_id = ?').run(id);
      db.prepare('DELETE FROM output_evidence WHERE item_id = ?').run(id);
      db.prepare('DELETE FROM piece_reports WHERE item_id = ?').run(id);
      db.prepare('DELETE FROM piece_letters WHERE item_id = ?').run(id);
      db.prepare('DELETE FROM piece_sessions WHERE item_id = ?').run(id);
      db.prepare(`UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE item_id = ? AND status = 'queued'`).run(
        now(),
        id,
      );
    },

    listPublications,

    /** Historial de resultados de las cuentas y piezas del perfil, incluidas las cuentas reemplazadas. */
    resultPublications(profile: string, item?: string) {
      return (db.prepare(`SELECT i.*, p.network, p.published_account, p.published_at, p.permalink,
          p.updated_at AS publication_updated_at
        FROM publications p JOIN items i ON i.id = p.item_id
        WHERE p.profile_id = :profile AND i.profile_id = :profile AND (:item IS NULL OR p.item_id = :item)
          AND (p.status = 'publicada' OR p.permalink IS NOT NULL)
        ORDER BY p.updated_at DESC`).all({ profile, item: item ?? null }) as Row[]).map(row => ({
        item: toItem(row),
        network: row.network as Network,
        account: row.published_account as string | null,
        publishedAt: row.published_at as string | null,
        updatedAt: row.publication_updated_at as string,
        permalink: row.permalink as string | null,
      }));
    },

    /** Cuántas publicaciones del canal están en el estado. */
    /** El permalink de cada publicación que ya salió: con él la analítica reconoce la pieza en la red. */
    channelPosts(channel: Channel) {
      return db.prepare(`SELECT p.item_id, p.permalink, p.copy, COALESCE(p.published_at, p.updated_at) AS published_at, i.format
        FROM publications p JOIN items i ON i.id = p.item_id
        WHERE p.profile_id = ? AND p.network = ? AND p.permalink IS NOT NULL
          AND (p.published_account = ? OR (p.network = 'instagram' AND p.published_account IS NULL))
        ORDER BY p.updated_at DESC`).all(channel.profile_id, channel.network, channel.accountId) as
        (PublishedLink & Pick<Publication, 'copy'> & { published_at: string; format: string })[];
    },

    listPermalinks(): PublishedLink[] {
      return db.prepare('SELECT item_id, permalink FROM publications WHERE permalink IS NOT NULL').all() as PublishedLink[];
    },

    countPublications(profile: string, network: Network, status: PublicationStatus): number {
      const row = db
        .prepare('SELECT COUNT(*) AS total FROM publications WHERE profile_id = ? AND network = ? AND status = ?')
        .get(profile, network, status) as { total: number };
      return row.total;
    },

    /** Las publicaciones de piezas aprobadas que esperan salir en el canal, con la cuenta aprobada. Las de antes de `since` ya no: el programador las da por vencidas. */
    outgoingPublications(profile: string, network: Network, since: string): Pick<Publication, 'approved_account'>[] {
      return db.prepare(
        `SELECT p.approved_account FROM publications p JOIN items i ON i.id = p.item_id
         WHERE p.profile_id = ? AND p.network = ? AND p.withdrawn = 0 AND i.scheduled_at >= ? AND i.status IN ('aprobada', 'publicando')
           AND p.status IN ('programada', 'esperando-reconexion')`,
      ).all(profile, network, since) as Pick<Publication, 'approved_account'>[];
    },

    /** Activa la pieza en el canal del perfil en la red: una publicación programada con su copy. */
    addPublication(itemId: string, profile: string, network: Network, text: Partial<Pick<Publication, 'copy' | 'first_comment'>> = {}): void {
      const at = now();
      db.prepare(
        `INSERT INTO publications (item_id, profile_id, network, copy, first_comment, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(itemId, profile, network, text.copy ?? '', text.first_comment ?? '', at, at);
    },

    /** Las últimas cifras que la red dio de esa publicación. */
    publicationResults({ item_id, profile_id, network }: Pick<Publication, 'item_id' | 'profile_id' | 'network'>): { metrics: MetricCounts; readAt: number } | null {
      const row = db.prepare('SELECT metrics, read_at FROM publication_results WHERE item_id = ? AND profile_id = ? AND network = ?').get(item_id, profile_id, network) as Row | undefined;
      return row ? { metrics: JSON.parse(String(row.metrics)) as MetricCounts, readAt: Number(row.read_at) } : null;
    },

    savePublicationResults({ item_id, profile_id, network }: Pick<Publication, 'item_id' | 'profile_id' | 'network'>, metrics: MetricCounts, readAt: number): void {
      db.prepare('INSERT OR REPLACE INTO publication_results (item_id, profile_id, network, metrics, read_at) VALUES (?, ?, ?, ?, ?)').run(item_id, profile_id, network, JSON.stringify(metrics), readAt);
    },

    /** Desactiva la pieza en el canal: su publicación se borra. */
    removePublication(itemId: string, profile: string, network: Network): void {
      db.prepare('DELETE FROM publications WHERE item_id = ? AND profile_id = ? AND network = ?').run(itemId, profile, network);
      db.prepare('DELETE FROM publication_results WHERE item_id = ? AND profile_id = ? AND network = ?').run(itemId, profile, network);
      db.prepare('DELETE FROM copy_versions WHERE item_id = ? AND profile_id = ? AND network = ?').run(itemId, profile, network);
      db.prepare('DELETE FROM copy_reports WHERE item_id = ? AND profile_id = ? AND network = ?').run(itemId, profile, network);
    },

    /** Las que se enviaron sin que se sepa si salieron. */
    uncertainPublications(): (ChannelKey & Pick<Publication, 'item_id'>)[] {
      return db.prepare("SELECT item_id, profile_id, network FROM publications WHERE status = 'por-comprobar' ORDER BY updated_at").all() as (ChannelKey & Pick<Publication, 'item_id'>)[];
    },

    updatePublication(itemId: string, profile: string, network: Network, patch: PublicationPatch, publishedAccount?: string, publishedAt?: string): Publication {
      const columns: string[] = PUBLICATION_COLUMNS.filter((column) => column in patch);
      const values: (string | number | null)[] = columns.map(column =>
        column === 'withdrawn' ? Number(patch.withdrawn) : column === 'assets' || column === 'submission' ? (patch[column] ? JSON.stringify(patch[column]) : null) : (patch[column as keyof PublicationPatch] as string | number | null) ?? null);
      const at = now();
      const sets = columns.map(column => `${column} = ?`);
      if (patch.status === 'publicada' || patch.permalink) {
        sets.push('published_account = COALESCE(published_account, ?)', 'published_at = COALESCE(published_at, ?)');
        values.push(publishedAccount ?? listChannels(profile).find(channel => channel.network === network)?.accountId ?? null, publishedAt ?? at);
      }
      db.prepare(
        `UPDATE publications SET ${[...sets, 'updated_at = ?'].join(', ')}
         WHERE item_id = ? AND profile_id = ? AND network = ?`,
      ).run(...values, at, itemId, profile, network);
      return listPublications(itemId).find((entry) => entry.profile_id === profile && entry.network === network) as Publication;
    },

    /** Guarda el plan final de una versión con los insumos con que se produjo; la misma versión dos veces no se duplica. */
    addItemVersion(itemId: string, version: Omit<ItemVersion, 'created_at' | 'assets'> & { assets?: string[] }): void {
      db.prepare('INSERT OR REPLACE INTO item_versions (item_id, iteration, spec, insumos, music_id, replay, assets, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        itemId,
        version.iteration,
        JSON.stringify(version.spec),
        version.insumos,
        version.music_id,
        version.replay,
        JSON.stringify(version.assets ?? []),
        now(),
      );
    },

    /** Borra los registros de versiones de la pieza. */
    deleteItemVersions(itemId: string): void {
      db.prepare('DELETE FROM item_versions WHERE item_id = ?').run(itemId);
    },

    /** Los archivos de la carpeta de medios de la pieza que también usa otra pieza, como salida, material o publicación. */
    mediaSharedWithOthers(itemId: string): string[] {
      const folder = `${itemId}/`;
      const rows = db
        .prepare(
          `SELECT assets FROM items WHERE id != ?1 AND instr(assets, ?2) > 0
           UNION ALL SELECT json_array(footage) FROM items WHERE id != ?1 AND instr(footage, ?2) > 0
           UNION ALL SELECT assets FROM publications WHERE item_id != ?1 AND instr(assets, ?2) > 0`,
        )
        .all(itemId, folder) as { assets: string }[];
      return rows.flatMap((row) => JSON.parse(row.assets) as string[]).filter((asset) => asset.startsWith(folder));
    },

    /** Las versiones guardadas de la pieza, de la primera a la última. */
    listItemVersions(itemId: string): ItemVersion[] {
      return (db.prepare('SELECT iteration, spec, insumos, music_id, replay, assets, created_at FROM item_versions WHERE item_id = ? ORDER BY iteration').all(itemId) as Row[])
        .map((row) => ({ ...(row as unknown as ItemVersion), spec: readSpec(row.spec as string), assets: JSON.parse(row.assets as string) as string[] }));
    },

    listEvents(itemId: string): ItemEvent[] {
      return db
        .prepare('SELECT * FROM item_events WHERE item_id = ? ORDER BY id DESC')
        .all(itemId) as unknown as ItemEvent[];
    },

    enqueue(action: Action, agent: string, itemId: string | null, target: Job['target'] = null): Job | null {
      if (itemId) {
        const pending = db
          .prepare(
            `SELECT id FROM jobs WHERE item_id = ? AND action = ? AND status IN ('queued', 'running')`,
          )
          .get(itemId, action);
        if (pending) return null;
      }
      // Una lectura en cola ya recogerá todos los recursos pendientes; la que está corriendo quizá no vio el nuevo.
      // La memoria recoge igual todos los perfiles con hechos por anotar.
      if ((action === 'describe' || action === 'memoria') && db.prepare(`SELECT id FROM jobs WHERE action = ? AND status = 'queued'`).get(action)) return null;
      const id = randomUUID();
      const at = now();
      db.prepare(
        'INSERT INTO jobs (id, action, agent, item_id, target, run_after, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(id, action, agent, itemId, target, at, at);
      return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as unknown as Job;
    },

    requeueInterrupted(): void {
      db.exec(`UPDATE jobs SET status = 'queued' WHERE status = 'running'`);
    },

    /** Para ceder el carril tras guardar un tramo, sin interrumpir ni duplicar trabajos. */
    productionWaiting(): boolean {
      return !!db.prepare(`SELECT 1 FROM jobs WHERE status = 'queued' AND run_after <= ? AND action != 'montaje'
        AND action IN (SELECT value FROM json_each(?)) LIMIT 1`).get(now(), JSON.stringify(laneActions('produccion')));
    },

    claimJob(nowIso: string, lane: Lane = 'produccion'): Job | null {
      const row = db
        .prepare(
          `SELECT * FROM jobs WHERE status = 'queued' AND run_after <= ? AND action IN (SELECT value FROM json_each(?))
           ORDER BY (action = 'montaje'), created_at, rowid LIMIT 1`,
        )
        .get(nowIso, JSON.stringify(laneActions(lane))) as Row | undefined;
      if (!row) return null;
      db.prepare(
        `UPDATE jobs SET status = 'running', started_at = ?, attempts = attempts + 1 WHERE id = ?`,
      ).run(nowIso, row.id as string);
      return db.prepare('SELECT * FROM jobs WHERE id = ?').get(row.id as string) as unknown as Job;
    },

    finishJob(id: string): void {
      db.prepare(`UPDATE jobs SET status = 'done', error = NULL, finished_at = ? WHERE id = ?`).run(
        now(),
        id,
      );
    },

    retryJob(id: string, error: string, runAfter: string): void {
      db.prepare(`UPDATE jobs SET status = 'queued', error = ?, run_after = ? WHERE id = ?`).run(
        error,
        runAfter,
        id,
      );
    },

    failJob(id: string, error: string): void {
      db.prepare(`UPDATE jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?`).run(
        error,
        now(),
        id,
      );
    },

    cancelJob(id: string): void {
      db.prepare(
        `UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE id = ? AND status IN ('queued', 'running')`,
      ).run(now(), id);
    },

    getJob(id: string): Job | null {
      const row = db
        .prepare(
          'SELECT jobs.*, items.title AS item_title FROM jobs LEFT JOIN items ON items.id = jobs.item_id WHERE jobs.id = ?',
        )
        .get(id) as Row | undefined;
      return row ? (row as unknown as Job) : null;
    },

    listJobs(limit = 50): Job[] {
      return db
        .prepare(
          'SELECT jobs.*, items.title AS item_title FROM jobs LEFT JOIN items ON items.id = jobs.item_id ORDER BY jobs.created_at DESC, jobs.rowid DESC LIMIT ?',
        )
        .all(limit) as unknown as Job[];
    },

    /** Las ejecuciones de la cola: lo que espera o corre, y todo lo del planner, que no pertenece a ninguna pieza. */
    listQueue(): Job[] {
      return db
        .prepare(
          `SELECT jobs.*, items.title AS item_title FROM jobs LEFT JOIN items ON items.id = jobs.item_id
           WHERE jobs.status IN ('queued', 'running') OR jobs.action = 'plan'
           ORDER BY jobs.created_at DESC, jobs.rowid DESC`,
        )
        .all() as unknown as Job[];
    },

    /** Lo que espera o corre, en el orden en que la cola lo toma. */
    activeJobs(): Job[] {
      return db
        .prepare(
          `SELECT jobs.*, items.title AS item_title FROM jobs LEFT JOIN items ON items.id = jobs.item_id
           WHERE jobs.status IN ('queued', 'running') ORDER BY (jobs.status = 'queued'), (jobs.action = 'montaje'), jobs.created_at, jobs.rowid`,
        )
        .all() as unknown as Job[];
    },

    /** Lo que terminó, falló o se detuvo desde `sinceIso`, de lo más antiguo a lo más reciente. */
    endedJobs(sinceIso: string): Job[] {
      return db
        .prepare(`SELECT * FROM jobs WHERE status IN ('done', 'failed', 'cancelled') AND finished_at >= ? ORDER BY created_at, rowid`)
        .all(sinceIso) as unknown as Job[];
    },

    latestJob(itemId: string): Job | null {
      const row = db
        .prepare('SELECT * FROM jobs WHERE item_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
        .get(itemId) as Row | undefined;
      return row ? (row as unknown as Job) : null;
    },

    /** Suma el uso de un intento al de la ejecución. */
    addJobUsage(id: string, usage: Usage): void {
      const sums = USAGE_SUMS.map((column) => `${column} = ${column} + ?`).join(', ');
      db.prepare(`UPDATE jobs SET ${sums}, session_id = ? WHERE id = ?`).run(
        ...USAGE_SUMS.map((column) => usage[column]),
        usage.session_id,
        id,
      );
    },

    /** Uso acumulado de las ejecuciones de una pieza. */
    itemUsage(itemId: string): Usage {
      return sumUsage(`WHERE item_id = ?`, [itemId]);
    },

    /** Uso acumulado de las ejecuciones creadas desde `sinceIso`. */
    usageSince(sinceIso: string): Usage {
      return sumUsage(`WHERE created_at >= ?`, [sinceIso]);
    },

    /** Las ejecuciones de la pieza, de la más antigua a la más reciente. */
    listItemJobs(itemId: string): Job[] {
      return db
        .prepare('SELECT * FROM jobs WHERE item_id = ? ORDER BY created_at, rowid')
        .all(itemId) as unknown as Job[];
    },

    countJobsSince(sinceIso: string): number {
      const row = db.prepare('SELECT COUNT(*) AS total FROM jobs WHERE created_at >= ?').get(sinceIso) as Row;
      return Number(row.total);
    },

    addJobEvent(jobId: string, kind: string, name: string, body: string, { call, helper }: Partial<Pick<JobEvent, 'call' | 'helper'>> = {}): void {
      db.prepare('INSERT INTO job_events (job_id, at, kind, name, body, call, helper) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        jobId,
        now(),
        kind,
        name,
        body.slice(0, MAX_EVENT_BODY),
        call ?? null,
        helper ?? null,
      );
    },

    listJobEvents(jobId: string, afterId = 0): JobEvent[] {
      return db
        .prepare('SELECT * FROM job_events WHERE job_id = ? AND id > ? ORDER BY id')
        .all(jobId, afterId) as unknown as JobEvent[];
    },

    /** Lo último que pidió o recibió una ejecución de sus herramientas en su intento más reciente, sin contar a quien la ayuda. */
    lastToolEvent(jobId: string): JobEvent | null {
      const row = db
        .prepare(
          `SELECT * FROM job_events WHERE job_id = ?1 AND kind IN ('tool', 'tool_result') AND helper IS NULL
             AND id > COALESCE((SELECT MAX(id) FROM job_events WHERE job_id = ?1 AND kind = 'prompt' AND helper IS NULL), 0)
           ORDER BY id DESC LIMIT 1`,
        )
        .get(jobId);
      return (row as unknown as JobEvent) ?? null;
    },

    /** El chat se cuenta aparte: sus muchas ejecuciones no desplazan el historial de las piezas. */
    pruneJobs(keep = KEEP_JOBS): void {
      for (const chat of [0, 1]) {
        db.prepare(
          `DELETE FROM jobs WHERE status IN ('done', 'failed', 'cancelled') AND (action = 'chat') = ?1
           AND id NOT IN (SELECT id FROM jobs WHERE (action = 'chat') = ?1 ORDER BY created_at DESC LIMIT ?2)`,
        ).run(chat, keep);
      }
      db.exec('DELETE FROM job_events WHERE job_id NOT IN (SELECT id FROM jobs)');
    },

    /** Las automatizaciones. `aprobar-boceto` era del motor de video anterior: su fila se conserva, pero ya no corre. */
    listHooks(): Hook[] {
      return (db.prepare("SELECT * FROM hooks WHERE id <> 'aprobar-boceto' ORDER BY rowid").all() as Row[]).map(toHook);
    },

    /** Inserta las que falten; las que ya existen quedan como están. */
    seedHooks(hooks: Omit<Hook, 'last_fired'>[]): void {
      const insert = db.prepare(
        `INSERT OR IGNORE INTO hooks (id, name, trigger, status, weekday, time, action, agent, enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const hook of hooks) {
        insert.run(
          hook.id,
          hook.name,
          hook.trigger,
          hook.status,
          hook.weekday,
          hook.time,
          hook.action,
          hook.agent,
          hook.enabled ? 1 : 0,
        );
      }
    },

    getHook(id: string): Hook | null {
      return this.listHooks().find((hook) => hook.id === id) ?? null;
    },

    updateHook(
      id: string,
      patch: Partial<Pick<Hook, 'enabled' | 'agent' | 'weekday' | 'time' | 'last_fired'>>,
    ): void {
      const sets: string[] = [];
      const params: (string | number | null)[] = [];
      if (patch.enabled !== undefined) {
        sets.push('enabled = ?');
        params.push(patch.enabled ? 1 : 0);
      }
      if (patch.agent !== undefined) {
        sets.push('agent = ?');
        params.push(patch.agent);
      }
      if (patch.weekday !== undefined) {
        sets.push('weekday = ?');
        params.push(patch.weekday);
      }
      if (patch.time !== undefined) {
        sets.push('time = ?');
        params.push(patch.time);
      }
      if (patch.last_fired !== undefined) {
        sets.push('last_fired = ?');
        params.push(patch.last_fired);
      }
      if (!sets.length) return;
      params.push(id);
      db.prepare(`UPDATE hooks SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    },

    /** Guarda un registro y lo devuelve. */
    addLog(
      level: LogLevel,
      event: string,
      message: string,
      refs: { item_id?: string; job_id?: string; request_id?: string; details?: Record<string, unknown> } = {},
    ): LogEntry {
      const result = db
        .prepare(
          'INSERT INTO logs (at, level, event, message, item_id, job_id, request_id, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          now(),
          level,
          event,
          message,
          refs.item_id ?? null,
          refs.job_id ?? null,
          refs.request_id ?? null,
          refs.details ? JSON.stringify(refs.details) : null,
        );
      return toLog(db.prepare('SELECT * FROM logs WHERE id = ?').get(result.lastInsertRowid) as Row);
    },

    /** Los registros que cumplen los filtros, del más reciente al más antiguo. */
    listLogs(query: LogQuery = {}): LogEntry[] {
      const where: string[] = [];
      const params: (string | number)[] = [];
      const equals = (column: string, value: string | undefined) => {
        if (!value) return;
        where.push(`${column} = ?`);
        params.push(value);
      };
      equals('level', query.level);
      equals('item_id', query.item);
      equals('job_id', query.job);
      if (query.from) {
        where.push('at >= ?');
        params.push(query.from);
      }
      if (query.to) {
        where.push('at < ?');
        params.push(query.to);
      }
      if (query.q) {
        where.push(`instr(lower(event || char(10) || message || char(10) || coalesce(details, '')), lower(?)) > 0`);
        params.push(query.q);
      }
      const limit = Math.min(LOG_LIMIT_MAX, Math.max(1, Math.floor(query.limit ?? LOG_LIMIT) || LOG_LIMIT));
      const sql = `SELECT * FROM logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC, id DESC LIMIT ?`;
      return (db.prepare(sql).all(...params, limit) as Row[]).map(toLog);
    },

    /** Borra los registros y las respuestas de agentes de más de 30 días. */
    pruneLogs(): void {
      const limit = new Date(clock().getTime() - LOG_RETENTION_MS).toISOString();
      db.prepare('DELETE FROM logs WHERE at < ?').run(limit);
      db.prepare('DELETE FROM agent_runs WHERE at < ?').run(limit);
      db.prepare('DELETE FROM job_attempts WHERE started_at < ?').run(limit);
    },

    addLearning(input: {
      text: string;
      scope: LearningScope;
      profile_id: string;
      status: LearningStatus;
      item_id: string | null;
      reason?: string;
    }): Learning {
      const at = now();
      const { lastInsertRowid } = db
        .prepare(
          'INSERT INTO learnings (text, scope, scope_value, profile_id, status, item_id, reason, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(input.text, input.scope.kind, input.scope.value, input.profile_id, input.status, input.item_id, input.reason ?? '', at, at);
      return getLearning(Number(lastInsertRowid)) as Learning;
    },

    getLearning,

    /** Los aprendizajes, del más nuevo al más viejo, con el título de la pieza que los originó. */
    listLearnings(status?: LearningStatus): Learning[] {
      const rows = db
        .prepare(
          `SELECT learnings.*, items.title AS item_title FROM learnings LEFT JOIN items ON items.id = learnings.item_id
           ${status ? 'WHERE learnings.status = ?' : ''} ORDER BY learnings.id DESC`,
        )
        .all(...(status ? [status] : [])) as Row[];
      return rows.map(toLearning);
    },

    updateLearning(id: number, patch: LearningPatch): Learning {
      const { scope, ...rest } = patch;
      const fields: Record<string, unknown> = {
        ...rest,
        ...(scope ? { scope: scope.kind, scope_value: scope.value } : {}),
      };
      const columns = Object.keys(fields);
      db.prepare(`UPDATE learnings SET ${columns.map((column) => `${column} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(
        ...(columns.map((column) => fields[column]) as (string | number | null)[]),
        now(),
        id,
      );
      return getLearning(id) as Learning;
    },

    /**
     * Importa como aprobados globales de squai los aprendizajes de su base de antes, una sola vez: la marca
     * se guarda en la misma transacción. Devuelve cuántos importó.
     */
    importLegacyLearnings(texts: string[]): number {
      if (getSetting(LEGACY_LEARNINGS_IMPORTED, false)) return 0;
      const at = now();
      const insert = db.prepare(
        `INSERT INTO learnings (text, scope, profile_id, status, created_at, updated_at) VALUES (?, 'global', '${SQUAI.id}', 'aprobado', ?, ?)`,
      );
      db.exec('BEGIN');
      try {
        for (const text of texts) insert.run(text, at, at);
        setSetting(LEGACY_LEARNINGS_IMPORTED, true);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return texts.length;
    },

    /** Los perfiles por nombre, con la foto y el estado que salen de sus canales. */
    listProfiles(): Profile[] {
      return (db.prepare('SELECT id, name, type FROM profiles ORDER BY name').all() as Row[]).map((row) => withChannels(row));
    },

    getProfile(id: string): Profile | null {
      const row = db.prepare('SELECT id, name, type FROM profiles WHERE id = ?').get(id) as Row | undefined;
      return row ? withChannels(row) : null;
    },

    /** Crea el perfil con la planificación inicial: no hereda la cantidad ni los horarios de squai. */
    createProfile(profile: ProfileIdentity): void {
      db.prepare('INSERT INTO profiles (id, name, type) VALUES (?, ?, ?)').run(profile.id, profile.name, profile.type);
      setSetting(planningKey(profile.id), INITIAL_PLANNING);
    },

    withWorkspaceTransaction(run: () => void): void {
      db.exec('BEGIN IMMEDIATE');
      try {
        run();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    hasWorkspaceUpdate(number: number): boolean {
      return !!db.prepare('SELECT 1 FROM workspace_updates WHERE number = ?').get(number);
    },

    registerWorkspaceUpdate(number: number, title: string, manual: string[], backups: Map<string, Buffer | null>): void {
      db.prepare('INSERT INTO workspace_updates (number, title, applied, manual) VALUES (?, ?, ?, ?)')
        .run(number, title, now(), JSON.stringify(manual));
      const insert = db.prepare('INSERT INTO workspace_backups (number, path, content) VALUES (?, ?, ?)');
      for (const [path, content] of backups) insert.run(number, path, content);
    },

    workspaceBackups(number: number) {
      return db.prepare('SELECT path, content FROM workspace_backups WHERE number = ?').all(number) as
        { path: string; content: Uint8Array | null }[];
    },

    markWorkspaceUpdateReverted(number: number): void {
      db.prepare('UPDATE workspace_updates SET reverted = ? WHERE number = ?').run(now(), number);
    },

    /** Los temas de música de la biblioteca de sonidos, del más nuevo al más viejo. */
    listMusic(): MusicTrack[] {
      return this.listSounds().filter((sound) => sound.kind === 'musica');
    },

    /** Todos los sonidos importados, música y efectos, del más nuevo al más viejo. */
    listSounds(): MusicTrack[] {
      return (db.prepare('SELECT * FROM music ORDER BY created_at DESC, rowid DESC').all() as Row[]).map(toMusic);
    },

    setSoundHash(id: string, hash: string): void {
      db.prepare('UPDATE music SET hash = ? WHERE id = ?').run(hash, id);
    },

    /** Anota de dónde llegó una importación; el mismo contenido importado dos veces suma dos anotaciones. */
    addSoundImport(soundId: string, origin: Omit<SoundImport, 'id' | 'sound_id' | 'created_at'>): void {
      db.prepare('INSERT INTO sound_imports (id, sound_id, name, source, author, license, attribution, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(randomUUID(), soundId, origin.name, origin.source, origin.author, origin.license, origin.attribution, now());
    },

    soundImports(soundId: string): SoundImport[] {
      return (db.prepare('SELECT * FROM sound_imports WHERE sound_id = ? ORDER BY created_at, rowid').all(soundId) as Row[])
        .map((row) => ({
          id: String(row.id), sound_id: String(row.sound_id), name: String(row.name), source: String(row.source), author: String(row.author),
          license: String(row.license), attribution: String(row.attribution), created_at: String(row.created_at),
        }));
    },

    getMusic(id: string): MusicTrack | null {
      const row = db.prepare('SELECT * FROM music WHERE id = ?').get(id) as Row | undefined;
      return row ? toMusic(row) : null;
    },

    addMusic(file: string, title: string, details: Partial<MusicTags & SoundDetails & { hash: string }> = {}): MusicTrack {
      const id = randomUUID();
      db.prepare(
        `INSERT INTO music (id, file, title, mood, bpm, duration, source, kind, description, tags, author, license, attribution, hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id, file, title, details.mood ?? '', details.bpm ?? null, details.duration ?? null, details.source ?? '', details.kind ?? 'musica',
        details.description ?? '', JSON.stringify(details.tags ?? []), details.author ?? '', details.license ?? '', details.attribution ?? '',
        details.hash ?? '', now(),
      );
      return toMusic(db.prepare('SELECT * FROM music WHERE id = ?').get(id) as Row);
    },

    tagMusic(id: string, tags: Partial<MusicTags & SoundDetails>): void {
      const fields = Object.keys(tags) as (keyof (MusicTags & SoundDetails))[];
      if (!fields.length) return;
      db.prepare(`UPDATE music SET ${fields.map((field) => `${field} = ?`).join(', ')} WHERE id = ?`)
        .run(...fields.map((field) => (field === 'tags' ? JSON.stringify(tags.tags ?? []) : tags[field] ?? null)), id);
    },

    removeMusic(id: string): void {
      db.prepare('DELETE FROM sound_imports WHERE sound_id = ?').run(id);
      db.prepare('DELETE FROM music WHERE id = ?').run(id);
    },

    /** Los títulos de las piezas que tienen el tema como música y todavía no se publican. */
    musicInUse(id: string): string[] {
      const rows = db.prepare("SELECT title FROM items WHERE music_id = ? AND status != 'publicada' ORDER BY created_at").all(id) as Row[];
      return rows.map((row) => String(row.title));
    },

    listWorkspaceUpdates(): WorkspaceUpdateInfo[] {
      const rows = db.prepare('SELECT number, title, applied, manual, reverted FROM workspace_updates ORDER BY number DESC').all();
      return rows.map(row => ({
        number: Number(row.number), title: String(row.title), applied: String(row.applied), manual: JSON.parse(String(row.manual)),
        reverted: row.reverted as string | null,
      }));
    },

    listChannels,

    getChannel(profile: string, network: Network): Channel | null {
      return listChannels(profile).find((channel) => channel.network === network) ?? null;
    },

    /**
     * Guarda la cuenta que se conectó como el canal del perfil en esa red; reconectar la reemplaza. Lo que salió en
     * Instagram antes de anotar la cuenta se le atribuye a la del canal (`channelPosts`): se anota antes de cambiarla.
     */
    saveChannel(profile: string, network: Network, account: Account): Channel {
      if (network === 'instagram') {
        db.prepare(
          `UPDATE publications SET published_account = (SELECT account_id FROM channels WHERE profile_id = :profile AND network = :network)
           WHERE profile_id = :profile AND network = :network AND published_account IS NULL AND permalink IS NOT NULL`,
        ).run({ profile, network });
      }
      db.prepare(
        `INSERT INTO channels (profile_id, network, account_id, username, avatar, token, expires_at, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (profile_id, network) DO UPDATE SET account_id = excluded.account_id, username = excluded.username,
           avatar = excluded.avatar, token = excluded.token, expires_at = excluded.expires_at, scopes = excluded.scopes`,
      ).run(profile, network, account.accountId, account.username, account.avatar, account.token, account.expiresAt, account.scopes ? JSON.stringify(account.scopes) : null, now());
      return listChannels(profile).find((channel) => channel.network === network) as Channel;
    },

    /**
     * El canal queda desconectado: sin token, pero con su cuenta para mostrar a quién reconectar. Con `token`, solo si
     * todavía es ese: la persona pudo cambiar la cuenta mientras la red lo rechazaba.
     */
    disconnectChannel(profile: string, network: Network, token: string | null = null): void {
      db.prepare("UPDATE channels SET token = '' WHERE profile_id = ? AND network = ? AND token = COALESCE(?, token)").run(profile, network, token);
    },

    /**
     * La planificación del perfil. Un número que no guardó (porque se agregó después) toma el inicial del
     * documento de la actualización 117.
     */
    getPlanning(profile: string): Planning {
      return { ...INITIAL_PLANNING, ...getSetting<Partial<Planning>>(planningKey(profile), {}) };
    },

    setPlanning(profile: string, planning: Planning): void {
      setSetting(planningKey(profile), planning);
    },

    /** Las preferencias del catálogo retirado (ADR 0005): solo las leen y las escriben las actualizaciones del workspace. */
    getSkillPreferences(profile: string): ProfileSkillPreferences {
      return { formats: {}, networks: {}, ...getSetting<Partial<ProfileSkillPreferences>>(`skills:${profile}`, {}) };
    },

    setSkillPreferences(profile: string, preferences: ProfileSkillPreferences): void {
      setSetting(`skills:${profile}`, preferences);
    },

    /** Los perfiles que planifica el planner, en el orden elegido. */
    getPlannerProfiles(): string[] {
      return getSetting<string[]>(PLANNER_PROFILES, []);
    },

    setPlannerProfiles(profiles: string[]): void {
      setSetting(PLANNER_PROFILES, profiles);
    },

    /** Lo que se infirió del contenido de cada versión de un recurso. */
    resourceDescriptions: createResourceDescriptions(db, now),
    /** Los hilos del chat de cada perfil. */
    conversations: createConversations(db, now),
    sessions: createSessions(db, now),
    agentRuns: createAgentRuns(db, now),
    attempts: createAttempts(db, now),
    attachments: createAttachments(db, now),
    /** Lo que el coordinador delega y propone en esos hilos. */
    coordination: createCoordination(db, now),
    /** Lo leído y lo gastado de las investigaciones con una lista de fuentes. */
    research: createResearch(db, now),
    /** Cuándo despierta el coordinador de cada perfil. */
    routines: createRoutines(db, now),
    /** Las cuentas que se conectan desde esos hilos. */
    connections: createConnections(db, now),
    /** Las versiones del texto de cada canal de una pieza. */
    copies: createCopies(db, now),
    /** Lo que consta de los archivos de cada pieza, por la huella de sus bytes. */
    evidence: createEvidence(db, now),
    pieceReports: createPieceReports(db, now),
    pieceLetters: createPieceLetters(db, now),
    /** Qué textos y aprobaciones cambiaron en las piezas de cada perfil, para las ventanas abiertas. */
    copyChanges: createCopyChanges(db),
    /** Lo que `run` escribe queda todo o nada. No puede esperar nada. */
    atomic: <T>(run: () => T): T => transaction(db, run),
    /** Los hechos, lo quitado y los órdenes de la memoria de cada perfil. */
    memory: createMemory(db, now),

    close(): void {
      db.close();
    },
  };
}

export type Store = ReturnType<typeof createStore>;
