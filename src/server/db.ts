import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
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
  type Network,
  type NewItem,
  type Planning,
  type Profile,
  type Publication,
  type PublicationStatus,
  type PublishedLink,
  type ProfileIdentity,
  type ProfileSkillPreferences,
  type RegenerationTarget,
  type SkillPreferences,
  SQUAI,
  type Spec,
  type Status,
  type TemplateDocument,
  type TemplateChat,
  type TemplateTurn,
  type SkillDraft,
  type SkillTurn,
  type TurnStatus,
  type BrandDocument,
  type BrandDraft,
  type BrandVersion,
  type TemplateOrigin,
  type VisualTemplateDraft,
  type VisualTemplateSummary,
  type VisualTemplateVersion,
  type SkillStamp,
  type Usage,
  type WorkspaceUpdateInfo,
  isBackdropFile,
} from './domain.ts';
import { INITIAL_PLANNING, LEGACY_PLANNING } from './workspace-updates/117-planificacion-y-taxonomia.ts';


/** Lo mínimo para guardar una pieza: el título; lo demás toma su valor por defecto (el perfil dueño, squai). */
export type ItemSeed = Pick<NewItem, 'title'> & Partial<NewItem> & { profile_id?: string; target_seconds?: number | null };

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
  body TEXT NOT NULL DEFAULT ''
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
const PUBLICATION_COLUMNS = ['copy', 'first_comment', 'status', 'permalink', 'error', 'attempts'] as const;
export type PublicationPatch = Partial<Pick<Publication, (typeof PUBLICATION_COLUMNS)[number]>>;

const KEEP_JOBS = 300;
const LOG_RETENTION_MS = 30 * DAY_MS;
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
  'cta_word',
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
  'music_options',
  'skill_overrides',
  'insumos',
  'finished_at',
  'cleaned_at',
] as const;

export type ItemPatch = Partial<Pick<Item, (typeof ITEM_COLUMNS)[number]>>;

function toItem(row: Row): Item {
  return {
    ...(row as unknown as Item),
    spec: row.spec ? (JSON.parse(row.spec as string) as Spec) : null,
    assets: JSON.parse(row.assets as string) as string[],
    annotations: JSON.parse(row.annotations as string) as Annotation[],
    music_options: JSON.parse(row.music_options as string) as string[],
    skill_overrides: JSON.parse(row.skill_overrides as string) as SkillPreferences,
    voiceover: row.voiceover === 1,
  };
}

function toLog(row: Row): LogEntry {
  return {
    ...(row as unknown as LogEntry),
    details: row.details ? (JSON.parse(row.details as string) as Record<string, unknown>) : null,
  };
}

function toLearning(row: Row): Learning {
  const { scope, scope_value, profiles, ...rest } = row;
  return {
    ...(rest as unknown as Learning),
    scope: { kind: scope, value: scope_value } as LearningScope,
    profiles: JSON.parse(profiles as string) as string[],
  };
}

/** Lo que se puede cambiar de un aprendizaje. */
export type LearningPatch = Partial<Pick<Learning, 'text' | 'scope' | 'profiles' | 'status' | 'promoted_to' | 'merged_into'>>;

function toMusic(row: Row): MusicTrack {
  return {
    id: String(row.id),
    file: String(row.file),
    title: String(row.title),
    mood: String(row.mood),
    bpm: row.bpm === null ? null : Number(row.bpm),
    duration: row.duration === null ? null : Number(row.duration),
    source: String(row.source),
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

/** Lo que la pieza guardaba antes de tener publicaciones: ahora vive en cada publicación. */
const LEGACY_ITEM_COLUMNS = ['copy', 'first_comment', 'permalink', 'network'];

/** Un turno del chat de una plantilla tal como lo guarda la base. */
function turnFrom(row: Row): TemplateTurn {
  return {
    ...(row as unknown as TemplateTurn),
    selection: JSON.parse(row.selection as string) as string[],
    operations: JSON.parse(row.operations as string) as TemplateTurn['operations'],
  };
}

export function createStore(path: string, clock: () => Date = () => new Date()) {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  // Una base de antes de las publicaciones: la pieza todavía guarda su copy.
  const legacy = hasColumn(db, 'items', 'copy');
  if (legacy) addColumn(db, 'items', 'first_comment', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'items', 'footage', "TEXT NOT NULL DEFAULT ''");
  // De dónde salió una plantilla visual importada de una HTML: el original y el informe de la importación.
  addColumn(db, 'visual_templates', 'origin', 'TEXT');
  // Las skills de generación con que se publicó cada versión de una plantilla visual: el aviso si cambian.
  addColumn(db, 'visual_template_versions', 'skills', 'TEXT');
  addColumn(db, 'items', 'keep_visible', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'items', 'cta_word', "TEXT NOT NULL DEFAULT ''");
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
  // El selector de la story: foto o video. Las stories de antes quedan como story de foto.
  addColumn(db, 'items', 'story_material', "TEXT NOT NULL DEFAULT 'foto'");
  // La voz en off del motion: los motion de antes quedan sin voz.
  addColumn(db, 'items', 'voiceover', 'INTEGER NOT NULL DEFAULT 0');
  // Las excepciones de skills de la pieza: las piezas de antes heredan todo de su perfil.
  addColumn(db, 'items', 'skill_overrides', "TEXT NOT NULL DEFAULT '{}'");
  // Los insumos aprobados de la pieza: las piezas de antes no los tienen y siguen leyendo el perfil actual.
  addColumn(db, 'items', 'insumos', 'TEXT');
  // Las publicadas de antes terminan donde quedaron: su limpieza cuenta desde su última actualización.
  addColumn(db, 'items', 'finished_at', 'TEXT', () => db.exec("UPDATE items SET finished_at = updated_at WHERE status = 'publicada'"));
  addColumn(db, 'items', 'cleaned_at', 'TEXT');
  addColumn(db, 'item_versions', 'replay', 'TEXT');
  // Los aprendizajes de antes quedan sin perfiles: siguen llegando a las piezas de todos.
  addColumn(db, 'learnings', 'profiles', "TEXT NOT NULL DEFAULT '[]'");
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
  for (const column of [...USAGE_SUMS, 'session_id']) {
    const type = column === 'session_id' ? "TEXT NOT NULL DEFAULT ''" : column === 'cost_usd' ? 'REAL NOT NULL DEFAULT 0' : 'INTEGER NOT NULL DEFAULT 0';
    addColumn(db, 'jobs', column, type);
  }
  // Sin tipo a propósito: guarda 'copy' como texto y la lámina como número, y los devuelve igual.
  addColumn(db, 'jobs', 'target', '');
  // La foto del perfil sale de su canal: la columna de antes sobra.
  dropColumns(db, 'profiles', ['avatar']);
  db.prepare('INSERT OR IGNORE INTO profiles (id, name, type) VALUES (?, ?, ?)').run(SQUAI.id, SQUAI.name, SQUAI.type);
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
      .all(itemId) as unknown as Publication[];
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

  function templateChats(profile: string, name: string, id: string | null): TemplateChat[] {
    return db
      .prepare(
        `SELECT c.id, c.created_at, c.updated_at,
           coalesce((SELECT request FROM visual_template_turns WHERE chat_id = c.id ORDER BY id LIMIT 1), '') AS title
         FROM visual_template_chats c WHERE c.profile_id = ? AND c.name = ? AND (? IS NULL OR c.id = ?)
         ORDER BY c.updated_at DESC, c.rowid DESC`,
      )
      .all(profile, name, id, id).map((row) => ({ ...row })) as TemplateChat[];
  }

  /**
   * Conversaciones con propuestas completas (la de una skill, la de la marca de un perfil): cada una en sus
   * tablas `<kind>_chats` y `<kind>_turns`, con la clave de lo que se edita en la columna `skill`.
   */
  function proposalChats<K extends 'skill' | 'brand'>(kind: K) {
    const [chats, turns] = [`${kind}_chats`, `${kind}_turns`];
    const Kind = kind === 'skill' ? 'Skill' : 'Brand';
    const methods = {
      /** Las conversaciones, la más reciente primero, con su primer pedido como título. */
      list(subject: string, id: string | null = null): TemplateChat[] {
        return db
          .prepare(
            `SELECT c.id, c.created_at, c.updated_at,
               coalesce((SELECT request FROM ${turns} WHERE chat_id = c.id ORDER BY id LIMIT 1), '') AS title
             FROM ${chats} c WHERE c.skill = ? AND (? IS NULL OR c.id = ?) ORDER BY c.updated_at DESC, c.rowid DESC`,
          )
          .all(subject, id, id).map((row) => ({ ...row })) as TemplateChat[];
      },
      create(subject: string): TemplateChat {
        const id = randomUUID();
        const at = now();
        db.prepare(`INSERT INTO ${chats} (id, skill, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(id, subject, at, at);
        return { id, title: '', created_at: at, updated_at: at };
      },
      turns(chat: string): SkillTurn[] {
        return (db.prepare(`SELECT * FROM ${turns} WHERE chat_id = ? ORDER BY id`).all(chat) as Row[]).map((row) => ({ ...row }) as unknown as SkillTurn);
      },
      /** El turno `id` si es de una conversación de `subject`. */
      turn(subject: string, id: number): SkillTurn | null {
        const row = db.prepare(`SELECT t.* FROM ${turns} t JOIN ${chats} c ON c.id = t.chat_id WHERE t.id = ? AND c.skill = ?`).get(id, subject) as Row | undefined;
        return row ? ({ ...row } as unknown as SkillTurn) : null;
      },
      addTurn(chat: string, request: string, revision: number, reference: string | null): SkillTurn {
        const at = now();
        const { lastInsertRowid } = db
          .prepare(`INSERT INTO ${turns} (chat_id, request, reference, revision, status, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(chat, request, reference, revision, 'running', at);
        db.prepare(`UPDATE ${chats} SET updated_at = ? WHERE id = ?`).run(at, chat);
        return { ...(db.prepare(`SELECT * FROM ${turns} WHERE id = ?`).get(lastInsertRowid) as Row) } as unknown as SkillTurn;
      },
      /** Cambia el turno si sigue en `from`, como los de la plantilla: cancelar y responder no se pisan. */
      updateTurn(id: number, from: TurnStatus, changes: Partial<Pick<SkillTurn, 'status' | 'reply' | 'proposal' | 'error' | 'progress'>>): boolean {
        const values: Row = { ...changes };
        if (changes.status && changes.status !== 'running') values.finished_at = now();
        const columns = Object.keys(values);
        if (!columns.length) return false;
        const { changes: count } = db
          .prepare(`UPDATE ${turns} SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE id = ? AND status = ?`)
          .run(...(Object.values(values) as (string | number | null)[]), id, from);
        return count > 0;
      },
      addTurnCost(id: number, usd: number): void {
        db.prepare(`UPDATE ${turns} SET cost_usd = cost_usd + ? WHERE id = ?`).run(usd, id);
      },
    };
    return {
      [`list${Kind}Chats`]: methods.list,
      [`create${Kind}Chat`]: methods.create,
      [`list${Kind}Turns`]: methods.turns,
      [`get${Kind}Turn`]: methods.turn,
      [`add${Kind}Turn`]: methods.addTurn,
      [`update${Kind}Turn`]: methods.updateTurn,
      [`add${Kind}TurnCost`]: methods.addTurnCost,
    } as {
      [M in keyof typeof methods as `${{ list: 'list'; create: 'create'; turns: 'list'; turn: 'get'; addTurn: 'add'; updateTurn: 'update'; addTurnCost: 'add' }[M]}${K extends 'skill' ? 'Skill' : 'Brand'}${{ list: 'Chats'; create: 'Chat'; turns: 'Turns'; turn: 'Turn'; addTurn: 'Turn'; updateTurn: 'Turn'; addTurnCost: 'TurnCost' }[M]}`]: (typeof methods)[M];
    };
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
        `INSERT INTO items (id, profile_id, title, message, pillar, format, service, funnel, cta, hook, situation, scheduled_at, target_seconds, story_material, voiceover, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

    recentTitles(limit: number): string[] {
      const rows = db
        .prepare('SELECT title FROM items ORDER BY created_at DESC LIMIT ?')
        .all(limit) as Row[];
      return rows.map((row) => row.title as string);
    },

    /** Las palabras de CTA de las `limit` piezas con fecha más recientes, sin contar `exceptId`. */
    recentCtaWords(exceptId: string, limit: number): string[] {
      const rows = db
        .prepare(
          `SELECT cta_word FROM items WHERE id != ? AND cta_word != '' AND scheduled_at IS NOT NULL
           ORDER BY scheduled_at DESC LIMIT ?`,
        )
        .all(exceptId, limit) as Row[];
      return rows.map((row) => row.cta_word as string);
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
        if (column === 'spec') params.push(value ? JSON.stringify(value) : null);
        else if (column === 'assets' || column === 'annotations' || column === 'music_options' || column === 'skill_overrides') params.push(JSON.stringify(value));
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
      db.prepare(`UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE item_id = ? AND status = 'queued'`).run(
        now(),
        id,
      );
    },

    listPublications,

    /** Cuántas publicaciones del canal están en el estado. */
    /** El permalink de cada publicación que ya salió: con él la analítica reconoce la pieza en la red. */
    listPermalinks(): PublishedLink[] {
      return db.prepare('SELECT item_id, permalink FROM publications WHERE permalink IS NOT NULL').all() as PublishedLink[];
    },

    countPublications(profile: string, network: Network, status: PublicationStatus): number {
      const row = db
        .prepare('SELECT COUNT(*) AS total FROM publications WHERE profile_id = ? AND network = ? AND status = ?')
        .get(profile, network, status) as { total: number };
      return row.total;
    },

    /** Activa la pieza en el canal del perfil en la red: una publicación programada con su copy. */
    addPublication(itemId: string, profile: string, network: Network, text: Partial<Pick<Publication, 'copy' | 'first_comment'>> = {}): void {
      const at = now();
      db.prepare(
        `INSERT INTO publications (item_id, profile_id, network, copy, first_comment, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(itemId, profile, network, text.copy ?? '', text.first_comment ?? '', at, at);
    },

    /** Desactiva la pieza en el canal: su publicación se borra. */
    removePublication(itemId: string, profile: string, network: Network): void {
      db.prepare('DELETE FROM publications WHERE item_id = ? AND profile_id = ? AND network = ?').run(itemId, profile, network);
    },

    updatePublication(itemId: string, profile: string, network: Network, patch: PublicationPatch): Publication {
      const columns = PUBLICATION_COLUMNS.filter((column) => column in patch);
      db.prepare(
        `UPDATE publications SET ${[...columns, 'updated_at'].map((column) => `${column} = ?`).join(', ')}
         WHERE item_id = ? AND profile_id = ? AND network = ?`,
      ).run(...columns.map((column) => patch[column] as string | number | null), now(), itemId, profile, network);
      return listPublications(itemId).find((entry) => entry.profile_id === profile && entry.network === network) as Publication;
    },

    /** Guarda el plan final de una versión con los insumos con que se produjo; la misma versión dos veces no se duplica. */
    addItemVersion(itemId: string, version: Omit<ItemVersion, 'created_at'>): void {
      db.prepare('INSERT OR REPLACE INTO item_versions (item_id, iteration, spec, insumos, music_id, replay, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        itemId,
        version.iteration,
        JSON.stringify(version.spec),
        version.insumos,
        version.music_id,
        version.replay,
        now(),
      );
    },

    /** Las versiones guardadas de la pieza, de la primera a la última. */
    listItemVersions(itemId: string): ItemVersion[] {
      return (db.prepare('SELECT iteration, spec, insumos, music_id, replay, created_at FROM item_versions WHERE item_id = ? ORDER BY iteration').all(itemId) as Row[])
        .map((row) => ({ ...(row as unknown as ItemVersion), spec: JSON.parse(row.spec as string) as Spec }));
    },

    listEvents(itemId: string): ItemEvent[] {
      return db
        .prepare('SELECT * FROM item_events WHERE item_id = ? ORDER BY id DESC')
        .all(itemId) as unknown as ItemEvent[];
    },

    enqueue(action: Action, agent: string, itemId: string | null, target: RegenerationTarget | null = null): Job | null {
      if (itemId) {
        const pending = db
          .prepare(
            `SELECT id FROM jobs WHERE item_id = ? AND action = ? AND status IN ('queued', 'running')`,
          )
          .get(itemId, action);
        if (pending) return null;
      }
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

    claimJob(nowIso: string): Job | null {
      const row = db
        .prepare(
          `SELECT * FROM jobs WHERE status = 'queued' AND run_after <= ? ORDER BY created_at LIMIT 1`,
        )
        .get(nowIso) as Row | undefined;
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

    /** La Cola: lo que espera o corre, y todo lo del planner, que no pertenece a ninguna pieza. */
    listQueue(): Job[] {
      return db
        .prepare(
          `SELECT jobs.*, items.title AS item_title FROM jobs LEFT JOIN items ON items.id = jobs.item_id
           WHERE jobs.status IN ('queued', 'running') OR jobs.action = 'plan'
           ORDER BY jobs.created_at DESC, jobs.rowid DESC`,
        )
        .all() as unknown as Job[];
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

    addJobEvent(jobId: string, kind: string, name: string, body: string): void {
      db.prepare('INSERT INTO job_events (job_id, at, kind, name, body) VALUES (?, ?, ?, ?, ?)').run(
        jobId,
        now(),
        kind,
        name,
        body.slice(0, MAX_EVENT_BODY),
      );
    },

    listJobEvents(jobId: string, afterId = 0): JobEvent[] {
      return db
        .prepare('SELECT * FROM job_events WHERE job_id = ? AND id > ? ORDER BY id')
        .all(jobId, afterId) as unknown as JobEvent[];
    },

    pruneJobs(keep = KEEP_JOBS): void {
      db.prepare(
        `DELETE FROM jobs WHERE status IN ('done', 'failed', 'cancelled')
         AND id NOT IN (SELECT id FROM jobs ORDER BY created_at DESC LIMIT ?)`,
      ).run(keep);
      db.exec('DELETE FROM job_events WHERE job_id NOT IN (SELECT id FROM jobs)');
    },

    listHooks(): Hook[] {
      return (db.prepare('SELECT * FROM hooks ORDER BY rowid').all() as Row[]).map(toHook);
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
      const row = db.prepare('SELECT * FROM hooks WHERE id = ?').get(id) as Row | undefined;
      return row ? toHook(row) : null;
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

    /** Borra los registros de más de 30 días. */
    pruneLogs(): void {
      db.prepare('DELETE FROM logs WHERE at < ?').run(new Date(clock().getTime() - LOG_RETENTION_MS).toISOString());
    },

    addLearning(input: {
      text: string;
      scope: LearningScope;
      profiles?: string[];
      status: LearningStatus;
      item_id: string | null;
    }): Learning {
      const at = now();
      const { lastInsertRowid } = db
        .prepare(
          'INSERT INTO learnings (text, scope, scope_value, profiles, status, item_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(input.text, input.scope.kind, input.scope.value, JSON.stringify(input.profiles ?? []), input.status, input.item_id, at, at);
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
      const { scope, profiles, ...rest } = patch;
      const fields: Record<string, unknown> = {
        ...rest,
        ...(scope ? { scope: scope.kind, scope_value: scope.value } : {}),
        ...(profiles ? { profiles: JSON.stringify(profiles) } : {}),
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
     * Importa como aprobados globales los aprendizajes de la base de antes, una sola vez: la marca
     * se guarda en la misma transacción. Devuelve cuántos importó.
     */
    importLegacyLearnings(texts: string[]): number {
      if (getSetting(LEGACY_LEARNINGS_IMPORTED, false)) return 0;
      const at = now();
      const insert = db.prepare(
        `INSERT INTO learnings (text, scope, status, created_at, updated_at) VALUES (?, 'global', 'aprobado', ?, ?)`,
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

    /** Los temas de la biblioteca de sonidos, del más nuevo al más viejo. */
    listMusic(): MusicTrack[] {
      return (db.prepare('SELECT * FROM music ORDER BY created_at DESC, rowid DESC').all() as Row[]).map(toMusic);
    },

    getMusic(id: string): MusicTrack | null {
      const row = db.prepare('SELECT * FROM music WHERE id = ?').get(id) as Row | undefined;
      return row ? toMusic(row) : null;
    },

    addMusic(file: string, title: string): MusicTrack {
      const id = randomUUID();
      db.prepare('INSERT INTO music (id, file, title, created_at) VALUES (?, ?, ?, ?)').run(id, file, title, now());
      return toMusic(db.prepare('SELECT * FROM music WHERE id = ?').get(id) as Row);
    },

    tagMusic(id: string, tags: Partial<MusicTags>): void {
      const fields = Object.keys(tags) as (keyof MusicTags)[];
      if (!fields.length) return;
      db.prepare(`UPDATE music SET ${fields.map((field) => `${field} = ?`).join(', ')} WHERE id = ?`)
        .run(...fields.map((field) => tags[field] ?? null), id);
    },

    removeMusic(id: string): void {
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

    /** Guarda la cuenta que se conectó como el canal del perfil en esa red; reconectar la reemplaza. */
    saveChannel(profile: string, network: Network, account: Account): Channel {
      db.prepare(
        `INSERT INTO channels (profile_id, network, account_id, username, avatar, token, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (profile_id, network) DO UPDATE SET account_id = excluded.account_id, username = excluded.username,
           avatar = excluded.avatar, token = excluded.token, expires_at = excluded.expires_at`,
      ).run(profile, network, account.accountId, account.username, account.avatar, account.token, account.expiresAt, now());
      return listChannels(profile).find((channel) => channel.network === network) as Channel;
    },

    /** El canal queda desconectado: sin token, pero con su cuenta para mostrar a quién reconectar. */
    disconnectChannel(profile: string, network: Network): void {
      db.prepare("UPDATE channels SET token = '' WHERE profile_id = ? AND network = ?").run(profile, network);
    },

    /**
     * La planificación del perfil. Un número que no guardó (porque se agregó después) toma el inicial del
     * documento de la actualización 117.
     */
    getPlanning(profile = SQUAI.id): Planning {
      return { ...INITIAL_PLANNING, ...getSetting<Partial<Planning>>(planningKey(profile), {}) };
    },

    setPlanning(profile: string, planning: Planning): void {
      setSetting(planningKey(profile), planning);
    },

    /** Las preferencias de skills de video del perfil; un perfil nuevo no tiene ninguna y todo queda en automático. */
    getSkillPreferences(profile: string): ProfileSkillPreferences {
      return { formats: {}, networks: {}, ...getSetting<Partial<ProfileSkillPreferences>>(`skills:${profile}`, {}) };
    },

    setSkillPreferences(profile: string, preferences: ProfileSkillPreferences): void {
      setSetting(`skills:${profile}`, preferences);
    },

    /** Si el perfil pidió las pruebas con IA de sus plantillas: apagadas hasta que se activan. */
    getAiTests(profile: string): boolean {
      return getSetting<boolean>(`pruebas-ia:${profile}`, false);
    },

    setAiTests(profile: string, enabled: boolean): void {
      setSetting(`pruebas-ia:${profile}`, enabled);
    },

    /** Los perfiles que planifica el planner, en el orden elegido; sin elegir, squai. */
    getPlannerProfiles(): string[] {
      return getSetting<string[]>(PLANNER_PROFILES, [SQUAI.id]);
    },

    setPlannerProfiles(profiles: string[]): void {
      setSetting(PLANNER_PROFILES, profiles);
    },

    carouselDraft(profile: string, name: string) {
      return db.prepare('SELECT revision, base, content, original FROM carousel_drafts WHERE profile_id = ? AND name = ?')
        .get(profile, name) as { revision: number; base: string; content: string; original: string } | undefined;
    },

    saveCarouselDraft(profile: string, name: string, revision: number, base: string, content: string, original: string) {
      const result = revision === 0
        ? db.prepare('INSERT OR IGNORE INTO carousel_drafts (profile_id, name, revision, base, content, original) VALUES (?, ?, 1, ?, ?, ?)')
          .run(profile, name, base, content, original)
        : db.prepare('UPDATE carousel_drafts SET revision = revision + 1, base = ?, content = ? WHERE profile_id = ? AND name = ? AND revision = ?')
          .run(base, content, profile, name, revision);
      return result.changes === 1;
    },

    /** Las plantillas visuales del perfil, por nombre, sin sus documentos. */
    listVisualTemplates(profile: string): VisualTemplateSummary[] {
      return db
        .prepare('SELECT name, revision, active, updated_at, json_extract(origin, \'$.template\') AS source FROM visual_templates WHERE profile_id = ? ORDER BY name')
        .all(profile).map(({ source, ...row }) => source ? { ...row, source } : row) as VisualTemplateSummary[];
    },

    getVisualTemplate(profile: string, name: string): VisualTemplateDraft | null {
      const row = db
        .prepare('SELECT name, draft, revision, active, updated_at FROM visual_templates WHERE profile_id = ? AND name = ?')
        .get(profile, name) as Row | undefined;
      if (!row) return null;
      const { draft, ...summary } = row;
      return { ...(summary as VisualTemplateSummary), document: JSON.parse(draft as string) as TemplateDocument };
    },

    /** Crea la plantilla con su primer borrador (revisión 1) y sin versión activa; `origin`, si es una importación. */
    createVisualTemplate(profile: string, name: string, document: TemplateDocument, origin: TemplateOrigin | null = null): void {
      const at = now();
      db.prepare('INSERT INTO visual_templates (profile_id, name, draft, revision, origin, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)')
        .run(profile, name, JSON.stringify(document), origin && JSON.stringify(origin), at, at);
    },

    /** El original y el informe de una plantilla visual importada; null si no se importó. */
    getVisualOrigin(profile: string, name: string): TemplateOrigin | null {
      const row = db.prepare('SELECT origin FROM visual_templates WHERE profile_id = ? AND name = ?').get(profile, name) as { origin: string | null } | undefined;
      return row?.origin ? (JSON.parse(row.origin) as TemplateOrigin) : null;
    },

    /**
     * Guarda el borrador si sigue en la revisión `revision` y devuelve la nueva; null si otra escritura ya lo
     * cambió (revisión desactualizada) y no guarda nada.
     */
    saveVisualDraft(profile: string, name: string, revision: number, document: TemplateDocument): number | null {
      const { changes } = db
        .prepare('UPDATE visual_templates SET draft = ?, revision = revision + 1, updated_at = ? WHERE profile_id = ? AND name = ? AND revision = ?')
        .run(JSON.stringify(document), now(), profile, name, revision);
      return changes ? revision + 1 : null;
    },

    /** Guarda `document` como la versión siguiente y la deja activa; devuelve su número. */
    addVisualVersion(profile: string, name: string, document: TemplateDocument, restoredFrom: number | null = null, skills: SkillStamp[] | null = null): number {
      const last = db
        .prepare('SELECT max(number) AS number FROM visual_template_versions WHERE profile_id = ? AND name = ?')
        .get(profile, name) as { number: number | null };
      const number = (last.number ?? 0) + 1;
      const at = now();
      db.prepare('INSERT INTO visual_template_versions (profile_id, name, number, document, restored_from, skills, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(profile, name, number, JSON.stringify(document), restoredFrom, skills && JSON.stringify(skills), at);
      db.prepare('UPDATE visual_templates SET active = ?, updated_at = ? WHERE profile_id = ? AND name = ?').run(number, at, profile, name);
      return number;
    },

    /** Las versiones publicadas de la plantilla, de la más nueva a la más vieja, sin sus documentos. */
    listVisualVersions(profile: string, name: string): VisualTemplateVersion[] {
      return db
        .prepare('SELECT number, restored_from, created_at FROM visual_template_versions WHERE profile_id = ? AND name = ? ORDER BY number DESC')
        .all(profile, name).map((row) => ({ ...row })) as VisualTemplateVersion[];
    },

    getVisualVersion(profile: string, name: string, number: number): TemplateDocument | null {
      const row = db
        .prepare('SELECT document FROM visual_template_versions WHERE profile_id = ? AND name = ? AND number = ?')
        .get(profile, name, number) as { document: string } | undefined;
      return row ? (JSON.parse(row.document) as TemplateDocument) : null;
    },

    /** Las skills de generación con que se publicó la versión; null si se publicó antes de registrarlas. */
    getVisualVersionSkills(profile: string, name: string, number: number): SkillStamp[] | null {
      const row = db
        .prepare('SELECT skills FROM visual_template_versions WHERE profile_id = ? AND name = ? AND number = ?')
        .get(profile, name, number) as { skills: string | null } | undefined;
      return row?.skills ? (JSON.parse(row.skills) as SkillStamp[]) : null;
    },

    /** Las conversaciones de la plantilla, de la más reciente a la más vieja, con su primer pedido como título. */
    listTemplateChats(profile: string, name: string): TemplateChat[] {
      return templateChats(profile, name, null);
    },

    getTemplateChat(profile: string, name: string, id: string): TemplateChat | null {
      return templateChats(profile, name, id)[0] ?? null;
    },

    createTemplateChat(profile: string, name: string): TemplateChat {
      const id = randomUUID();
      const at = now();
      db.prepare('INSERT INTO visual_template_chats (id, profile_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, profile, name, at, at);
      return { id, title: '', created_at: at, updated_at: at };
    },

    listTemplateTurns(chat: string): TemplateTurn[] {
      return (db.prepare('SELECT * FROM visual_template_turns WHERE chat_id = ? ORDER BY id').all(chat) as Row[]).map(turnFrom);
    },

    /** El turno `id` si es de una conversación de esa plantilla del perfil. */
    getTemplateTurn(profile: string, name: string, id: number): TemplateTurn | null {
      const row = db
        .prepare(
          `SELECT t.* FROM visual_template_turns t JOIN visual_template_chats c ON c.id = t.chat_id
           WHERE t.id = ? AND c.profile_id = ? AND c.name = ?`,
        )
        .get(id, profile, name) as Row | undefined;
      return row ? turnFrom(row) : null;
    },

    /** Agrega el turno en curso a la conversación y la deja como la más reciente. */
    addTemplateTurn(chat: string, request: string, revision: number, selection: string[]): TemplateTurn {
      const at = now();
      const { lastInsertRowid } = db
        .prepare('INSERT INTO visual_template_turns (chat_id, request, revision, selection, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(chat, request, revision, JSON.stringify(selection), 'running', at);
      db.prepare('UPDATE visual_template_chats SET updated_at = ? WHERE id = ?').run(at, chat);
      return turnFrom(db.prepare('SELECT * FROM visual_template_turns WHERE id = ?').get(lastInsertRowid) as Row);
    },

    /**
     * Cambia el turno si sigue en `from`: así una cancelación y la respuesta de Claude no se pisan. Devuelve si
     * lo cambió. Un estado final deja la hora en que terminó.
     */
    updateTemplateTurn(
      id: number,
      from: TurnStatus,
      changes: Partial<Pick<TemplateTurn, 'status' | 'reply' | 'operations' | 'error' | 'progress' | 'applied_revision'>>,
    ): boolean {
      const values: Row = { ...changes };
      if ('operations' in values) values.operations = JSON.stringify(values.operations);
      if (changes.status && changes.status !== 'running') values.finished_at = now();
      const columns = Object.keys(values);
      if (!columns.length) return false;
      const { changes: count } = db
        .prepare(`UPDATE visual_template_turns SET ${columns.map((column) => `${column} = ?`).join(', ')} WHERE id = ? AND status = ?`)
        .run(...(Object.values(values) as (string | number | null)[]), id, from);
      return count > 0;
    },

    addTemplateTurnCost(id: number, usd: number): void {
      db.prepare('UPDATE visual_template_turns SET cost_usd = cost_usd + ? WHERE id = ?').run(usd, id);
    },

    getSkillDraft(skill: string): SkillDraft | null {
      const row = db.prepare('SELECT * FROM skill_drafts WHERE skill = ?').get(skill) as Row | undefined;
      return row ? ({ ...row } as unknown as SkillDraft) : null;
    },

    /**
     * Guarda el texto del borrador si sigue en la revisión `from` (null: no hay borrador). Devuelve el borrador
     * nuevo, o null si otro cambio llegó antes.
     */
    saveSkillDraft(skill: string, text: string, from: number | null, restoredFrom: number | null = null): SkillDraft | null {
      const at = now();
      const { changes } = from === null
        ? db.prepare('INSERT OR IGNORE INTO skill_drafts (skill, text, revision, restored_from, updated_at) VALUES (?, ?, 1, ?, ?)').run(skill, text, restoredFrom, at)
        : db.prepare('UPDATE skill_drafts SET text = ?, revision = revision + 1, restored_from = ?, updated_at = ? WHERE skill = ? AND revision = ?')
          .run(text, restoredFrom, at, skill, from);
      return changes ? ({ ...(db.prepare('SELECT * FROM skill_drafts WHERE skill = ?').get(skill) as Row) } as unknown as SkillDraft) : null;
    },

    deleteSkillDraft(skill: string): void {
      db.prepare('DELETE FROM skill_drafts WHERE skill = ?').run(skill);
    },

    ...proposalChats('skill'),
    /** Las conversaciones de la marca de un perfil: las mismas que las de una skill, en sus propias tablas. */
    ...proposalChats('brand'),

    getBrand(profile: string): BrandDraft | null {
      const row = db.prepare('SELECT draft, revision, active, updated_at FROM brands WHERE profile_id = ?').get(profile) as Row | undefined;
      return row ? { ...(row as unknown as BrandDraft), document: JSON.parse(row.draft as string) as BrandDocument } : null;
    },

    /** Guarda el borrador de la marca si sigue en `from` (0: el perfil aún no la editó). Devuelve la revisión nueva o null. */
    saveBrandDraft(profile: string, document: BrandDocument, from: number): number | null {
      const at = now();
      const json = JSON.stringify(document);
      const { changes } = from === 0
        ? db.prepare('INSERT OR IGNORE INTO brands (profile_id, draft, revision, updated_at) VALUES (?, ?, 1, ?)').run(profile, json, at)
        : db.prepare('UPDATE brands SET draft = ?, revision = revision + 1, updated_at = ? WHERE profile_id = ? AND revision = ?').run(json, at, profile, from);
      return changes ? from + 1 : null;
    },

    /** Agrega una versión de la marca y la deja activa. */
    addBrandVersion(profile: string, document: BrandDocument, restoredFrom: number | null = null): number {
      const at = now();
      const { number: last } = db.prepare('SELECT max(number) AS number FROM brand_versions WHERE profile_id = ?').get(profile) as { number: number | null };
      const number = (last ?? 0) + 1;
      db.prepare('INSERT INTO brand_versions (profile_id, number, document, restored_from, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(profile, number, JSON.stringify(document), restoredFrom, at);
      db.prepare('UPDATE brands SET active = ?, updated_at = ? WHERE profile_id = ?').run(number, at, profile);
      return number;
    },

    listBrandVersions(profile: string): BrandVersion[] {
      return db.prepare('SELECT number, restored_from, created_at FROM brand_versions WHERE profile_id = ? ORDER BY number DESC')
        .all(profile).map((row) => ({ ...row })) as BrandVersion[];
    },

    getBrandVersion(profile: string, number: number): BrandDocument | null {
      const row = db.prepare('SELECT document FROM brand_versions WHERE profile_id = ? AND number = ?').get(profile, number) as Row | undefined;
      return row ? (JSON.parse(row.document as string) as BrandDocument) : null;
    },

    close(): void {
      db.close();
    },
  };
}

export type Store = ReturnType<typeof createStore>;
