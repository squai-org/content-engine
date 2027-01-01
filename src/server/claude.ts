// Adapter de Claude Code detrás del seam `Executor`: lanza `claude -p` y lee su stream-json.
// La lectura del stream (`claudeStream`) no hace I/O, así que se prueba con transcripts grabados
// en tests/fixtures/claude; `claudeExecutor` solo lanza el proceso, le pasa stdout y vigila
// el tiempo máximo y la cancelación.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import type { AgentEvent, Executor, ExecutorInput, Media, Writing } from './agents.ts';
import { type AgentSettings, type AgentTrace, FinalError, LimitReachedError, ModelSubstitutedError, PROFILES_DIR, PlainAnswerError, ProviderAuthError, SAFE_TOOLS, SessionLostError, type Usage } from './domain.ts';
import { agentDefinition, agentSettings, RESEARCH_DIR, VERSIONS_DIR } from './workspace.ts';
import { absoluteRule, deniedReads, deniedWrites, memoryFolder } from './isolation.ts';
import { CHECKED_VERSION, installedVersion } from './claude-version.ts';
import { sameModel } from './models.ts';
import { type StreamEvent, writingReader } from './claude-writing.ts';
import { type McpServer, serveStdio } from './mcp.ts';
import { publicProxy } from './public-proxy.ts';
import { claudeEnvironment, inSala, insidePid, salaProblem } from './sala.ts';

/** Lo que dura una ejecución si su agente no declara `maxMinutes`. */
const DEFAULT_MINUTES = 20;
const MAX_RESULT_CHARS = 6000;

type Block = {
  type?: string;
  id?: string;
  tool_use_id?: string;
  text?: string;
  thinking?: string;
  name?: string;
  input?: unknown;
  content?: unknown;
  is_error?: boolean;
};
type CallUsage = {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_1h_input_tokens?: number };
};
type StreamLine = {
  type?: string;
  subtype?: string;
  message?: { id?: string; model?: string; content?: Block[] | string; usage?: CallUsage };
  /** En una línea `stream_event`: un evento de la API, con un trozo de lo que se está escribiendo. */
  event?: StreamEvent;
  /** En lo que hace un subagente: la llamada con que se le pidió ayuda. */
  parent_tool_use_id?: string | null;
  /** En una línea `assistant`: por qué falló la llamada al modelo (`authentication_failed`, `rate_limit`...). */
  error?: string;
  is_error?: boolean;
  result?: string;
  /** En una línea `result` con error: los mensajes del CLI. */
  errors?: string[];
  structured_output?: unknown;
  total_cost_usd?: number;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  num_turns?: number;
  duration_ms?: number;
  session_id?: string;
  /** En la línea `init`: el modelo y la versión con que arrancó. */
  model?: string;
  claude_code_version?: string;
  /** En una línea `api_retry`: qué intento es y cuánto espera antes de repetir la llamada. */
  attempt?: number;
  max_retries?: number;
  retry_delay_ms?: number;
  error_status?: number | null;
  /** En la línea `init`: las carpetas de memoria con que arrancó; sin ella, la memoria está apagada. */
  memory_paths?: { auto?: string };
  /** En la línea `init`: las herramientas con que arrancó. */
  tools?: string[];
  /** En una línea `user`: repite algo que entró por stdin, cuando el agente lo lee. */
  isReplay?: boolean;
};

/**
 * Lo que devolvió el agente; `null` si el stream terminó sin línea `result`. `limit` marca que
 * el agente se cortó por un tope (turnos o presupuesto), no por un error que valga reintentar;
 * `auth`, que Claude no tiene la sesión iniciada en este servidor; `lost`, que la sesión retomada ya no está o no cabe;
 * `text`, lo que dijo cuando terminó bien pero sin el JSON pedido.
 */
export type Answer = { output: unknown } | { error: string; limit?: true; auth?: true; lost?: true; text?: string } | null;

export type ClaudeStream = {
  /** Lee un trozo de stdout y devuelve los eventos de las líneas que quedaron completas. */
  push(chunk: string): AgentEvent[];
  /** La carpeta de memoria con que arrancó Claude, `null` si está apagada; sin definir hasta leer la línea de arranque. */
  memory(): string | null | undefined;
  /** El identificador de la sesión, desde la línea de arranque. */
  session(): string | undefined;
  /** Los modelos que ha informado, desde el arranque, sin los de quien ayuda. */
  models(): string[];
  /** Las herramientas con que arrancó Claude; sin definir hasta leer la línea de arranque. */
  tools(): string[] | undefined;
  /** Cuántos mensajes de los que entraron por stdin ya leyó, contando el pedido. */
  heard(): number;
  /** Si ya respondió y no ha empezado con otro mensaje; `con-error` si se cortó. */
  answered(): boolean | 'con-error';
  /** Las llamadas al modelo que lleva, sus reintentos y con qué modelo y versión corre. */
  trace(): AgentTrace;
  /** Lee la última línea, aunque no termine en salto, y entrega la respuesta y el uso (`null` sin línea `result`). */
  end(): { events: AgentEvent[]; answer: Answer; usage: Usage | null };
};

function blockText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part: Block) => (typeof part === 'string' ? part : (part.text ?? '')))
    .join('\n');
}

export function agentEvents(line: StreamLine): AgentEvent[] {
  const content = line.message?.content;
  if (!Array.isArray(content)) return [];
  const events: AgentEvent[] = [];
  for (const block of content) {
    if (line.type === 'assistant' && block.type === 'text' && block.text?.trim()) {
      events.push({ kind: 'text', name: '', body: block.text });
    } else if (line.type === 'assistant' && block.type === 'thinking' && block.thinking?.trim()) {
      events.push({ kind: 'thinking', name: '', body: block.thinking });
    } else if (line.type === 'assistant' && block.type === 'tool_use') {
      events.push({ kind: 'tool', name: block.name ?? '', body: JSON.stringify(block.input ?? {}), ...(block.id ? { call: block.id } : {}) });
    } else if (line.type === 'user' && block.type === 'tool_result') {
      events.push({
        kind: 'tool_result',
        name: block.is_error ? 'error' : '',
        body: blockText(block.content).slice(0, MAX_RESULT_CHARS),
        ...(block.tool_use_id ? { call: block.tool_use_id } : {}),
      });
    }
  }
  return events;
}

function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('Claude no devolvió JSON.');
  return JSON.parse(text.slice(start, end + 1));
}

/** Lo que dice Claude Code cuando la sesión que se retoma ya no existe, o cuando su historia ya no cabe en el modelo. */
const LOST_SESSION = /No conversation found with session ID|Prompt is too long/i;

/** La respuesta sale de structured_output, del JSON en result o del JSON del último texto. */
function answerOf(result: StreamLine | null, lastText: string, unauthenticated: boolean): Answer {
  if (!result) return null;
  if (result.subtype === 'error_max_turns') {
    return { error: `El agente alcanzó su tope de turnos sin terminar (${result.num_turns ?? 0} turnos).`, limit: true };
  }
  if (result.subtype === 'error_max_budget_usd') {
    const spent = (result.total_cost_usd ?? 0).toFixed(4);
    return { error: `El agente superó el presupuesto máximo de la ejecución sin terminar (gastó $${spent}).`, limit: true };
  }
  if (result.is_error) {
    const error = result.result ?? (result.errors?.join('\n') || 'Claude devolvió un error.');
    return { error, ...(unauthenticated ? { auth: true } : {}), ...(LOST_SESSION.test(error) ? { lost: true } : {}) };
  }
  if (result.structured_output !== undefined) return { output: result.structured_output };
  try {
    try {
      return { output: extractJson(result.result ?? '') };
    } catch {
      return { output: extractJson(lastText) };
    }
  } catch (error) {
    const text = result.result?.trim() || lastText.trim();
    return { error: (error as Error).message, ...(text ? { text } : {}) };
  }
}

/**
 * Lo que llega cuando el agente ya había respondido lo hace responder otra vez: vale lo último, y si no repite el JSON, el
 * que ya dio. El costo informado es el de toda la sesión; lo demás, el de cada respuesta.
 */
function continued(before: StreamLine, line: StreamLine): StreamLine {
  const add = (key: 'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens') => (before.usage?.[key] ?? 0) + (line.usage?.[key] ?? 0);
  return {
    ...line,
    structured_output: line.structured_output ?? before.structured_output,
    num_turns: (before.num_turns ?? 0) + (line.num_turns ?? 0),
    duration_ms: (before.duration_ms ?? 0) + (line.duration_ms ?? 0),
    usage: { ...line.usage, input_tokens: add('input_tokens'), output_tokens: add('output_tokens'), cache_read_input_tokens: add('cache_read_input_tokens'), cache_creation_input_tokens: add('cache_creation_input_tokens') },
  };
}

function usageOf(result: StreamLine | null): Usage | null {
  if (!result) return null;
  return {
    cost_usd: result.total_cost_usd ?? 0,
    input_tokens: result.usage?.input_tokens ?? 0,
    output_tokens: result.usage?.output_tokens ?? 0,
    cache_read_tokens: result.usage?.cache_read_input_tokens ?? 0,
    cache_write_tokens: result.usage?.cache_creation_input_tokens ?? 0,
    turns: result.num_turns ?? 0,
    duration_ms: result.duration_ms ?? 0,
    session_id: result.session_id ?? '',
  };
}

/** Cuánto conserva la API lo que guardó en caché: https://code.claude.com/docs/en/prompt-caching#cache-lifetime */
const SHORT_CACHE_MINUTES = 5;
const LONG_CACHE_MINUTES = 60;

const retryText = ({ attempt, max_retries, error, error_status, retry_delay_ms }: StreamLine) =>
  `La API no respondió (${[error, error_status].filter(Boolean).join(' ') || 'sin detalle'}). Intento ${attempt ?? 1} de ${max_retries ?? '?'}, en ${Math.ceil((retry_delay_ms ?? 0) / 1000)} s.`;

/** `onWriting` recibe lo que Claude va escribiendo, si la ejecución pidió los eventos parciales. */
export function claudeStream(onWriting?: (writing: Writing) => void, clock: () => number = Date.now): ClaudeStream {
  const started = clock();
  const trace: AgentTrace = { model: '', version: '', calls: [], retries: 0, cache_minutes: SHORT_CACHE_MINUTES };
  /** Las llamadas ya contadas: cada una llega repetida, una vez por bloque de su respuesta. */
  const counted = new Set<string>();
  const writing = onWriting && writingReader(onWriting);
  let pending = '';
  let lastText = '';
  let result: StreamLine | null = null;
  let heard = 0;
  let answered: boolean | 'con-error' = false;
  let unauthenticated = false;
  let memory: string | null | undefined;
  let session: string | undefined;
  let tools: string[] | undefined;
  const models: string[] = [];
  /** El último que informa es con el que responde. Los mensajes que escribe el propio Claude Code no llevan uno de verdad. */
  const seen = (model?: string) => {
    if (!model || model.startsWith('<')) return;
    trace.model = model;
    if (!models.includes(model)) models.push(model);
  };
  /** A quién se le pidió ayuda en cada llamada. */
  const helpers = new Map<string, string>();

  function read(raw: string): AgentEvent[] {
    if (!raw.trim()) return [];
    let line: StreamLine;
    try {
      line = JSON.parse(raw) as StreamLine;
    } catch {
      return [];
    }
    if (line.type === 'stream_event') {
      if (line.event && !line.parent_tool_use_id) {
        seen(line.event.message?.model);
        writing?.(line.event);
      }
      return [];
    }
    if (line.type === 'result') {
      result = result ? continued(result, line) : line;
      answered = line.is_error || line.subtype?.startsWith('error') ? 'con-error' : true;
    }
    if (line.isReplay && !line.parent_tool_use_id) {
      heard += 1;
      answered = false;
    }
    session ??= line.session_id;
    if (line.type === 'system' && line.subtype === 'init') memory = line.memory_paths?.auto?.replace(/[\\/]+$/, '') || null;
    if (line.type === 'system' && line.subtype === 'init') {
      seen(line.model);
      trace.version = line.claude_code_version ?? '';
      tools = line.tools;
    }
    if (line.type === 'system' && line.subtype === 'api_retry') {
      trace.retries += 1;
      return [{ kind: 'step', name: 'Reintento de Claude', body: retryText(line) }];
    }
    const { id: call, usage } = line.message ?? {};
    if (line.type === 'assistant' && call && usage && !counted.has(call)) {
      counted.add(call);
      if (usage.cache_creation?.ephemeral_1h_input_tokens) trace.cache_minutes = LONG_CACHE_MINUTES;
      trace.calls.push({
        at_ms: clock() - started, input: usage.input_tokens ?? 0, cache_read: usage.cache_read_input_tokens ?? 0, cache_write: usage.cache_creation_input_tokens ?? 0,
        ...(line.parent_tool_use_id ? { helper: line.parent_tool_use_id } : {}),
      });
    }
    if (line.type === 'assistant' && !line.parent_tool_use_id) {
      seen(line.message?.model);
      unauthenticated = line.error === 'authentication_failed';
    }
    const events = agentEvents(line);
    if (Array.isArray(line.message?.content)) {
      for (const { type, id, name, input } of line.message.content) {
        if (type === 'tool_use' && id && name === 'Agent' && !helpers.has(id)) {
          const agent = String((input as { subagent_type?: unknown })?.subagent_type ?? 'subagente');
          helpers.set(id, agent);
          (trace.helpers ??= []).push({ id, agent });
        }
      }
    }
    if (line.parent_tool_use_id) {
      const who = helpers.get(line.parent_tool_use_id) ?? 'subagente';
      return events.map((event) => ({ ...event, name: event.name ? `${who} · ${event.name}` : who, helper: line.parent_tool_use_id as string }));
    }
    for (const event of events) if (event.kind === 'text') lastText = event.body;
    return events;
  }

  return {
    memory: () => memory,
    session: () => session,
    models: () => models,
    tools: () => tools,
    heard: () => heard,
    answered: () => answered,
    trace: () => trace,
    push(chunk) {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      return lines.flatMap(read);
    },
    end() {
      const events = read(pending);
      pending = '';
      return { events, answer: answerOf(result, lastText, unauthenticated), usage: usageOf(result) };
    },
  };
}

/**
 * Lo que ningún agente lee por su cuenta: el research semanal es contenido traído de la web, no
 * confiable, y su historial guarda lo mismo. El planner lo recibe en el prompt, marcado así.
 * Rutas relativas al cwd, que es el workspace; la regla de `Read` también vale para Glob y Grep.
 */
export const UNTRUSTED_READS = [
  `Read(./${PROFILES_DIR}/*/${RESEARCH_DIR}/**)`,
  `Read(./${VERSIONS_DIR}/${PROFILES_DIR}/*/${RESEARCH_DIR}/**)`,
];

/**
 * Los argumentos de `claude -p`. Modelo, tope de turnos y esfuerzo salen del frontmatter del agente
 * y van como flags explícitos: con `--agent`, la sesión principal no garantiza tomarlos del
 * frontmatter. El presupuesto del server es para el agente que no declara el suyo. Las herramientas
 * son las del frontmatter que están en SAFE_TOOLS (todas si no declara ninguna), y `--tools` deja disponibles solo esas.
 * `dirs` son carpetas fuera del cwd que puede leer, con `--add-dir`; `denied`, lo que no lee del workspace por ser de otro
 * perfil; `memory`, la carpeta de notas de Claude del perfil, si la tiene.
 */
/** Las herramientas que escriben archivos: solo existen con carpeta de escritura, y solo para esa carpeta. */
const WRITE_TOOLS = ['Write', 'Edit'];
/** Las que salen a la red: nunca al componer, porque de esa carpeta sale la pieza. */
const NETWORK_TOOLS = ['WebSearch', 'WebFetch'];
/**
 * Con una cuenta de claude.ai, Claude Code puede cambiar `WebFetch` por un ayudante propio que solo se alcanza con `Agent`.
 * Aquí nadie tiene ese ayudante, así que el agente se quedaría sin leer páginas. Negarlo conserva `WebFetch`:
 * https://code.claude.com/docs/en/tools-reference#turn-off-the-web-fetch-subagent
 */
const NO_WEB_HELPER = 'Agent(web-fetch)';

/** La app, lo que corre junto a ella y los datos de la nube no son páginas: quien lee la web no los pide. */
const INTERNAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0', '169.254.169.254'];

const READ_TOOLS = ['Read', 'Glob', 'Grep'];
/** Lo que trae Claude Code para trabajar con archivos y programas. Solo con sala. */
const WORK_TOOLS = [...READ_TOOLS, ...WRITE_TOOLS, 'Bash'];
const readsOnly = (tool: string) => !WORK_TOOLS.includes(tool) || READ_TOOLS.includes(tool);

/**
 * La consola corre aislada dentro de la sala: escribe solo en la carpeta del trabajo, sale a internet y no a esta máquina, y
 * no ve el inicio de sesión de Claude. Ningún comando sale de ese aislamiento, aunque lo pida, y sin él Claude no arranca.
 */
const consoleSettings = (proxy: string | null, env: NodeJS.ProcessEnv = process.env) => {
  // Con la salida de la app, que no conecta con la red del servidor. Por SOCKS no habla: eso queda cerrado.
  const port = proxy && Number(new URL(proxy).port);
  const home = env.HOME ?? homedir();
  const config = env.CLAUDE_CONFIG_DIR ?? join(home, '.claude');
  return {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    network: { allowedDomains: ['*'], deniedDomains: INTERNAL_HOSTS, strictAllowlist: true, ...(port ? { httpProxyPort: port, socksProxyPort: port } : {}) },
    // Ahí están las sesiones de los otros hilos del perfil y con qué cuenta se inició sesión. Claude Code sí necesita las dos que siguen.
    filesystem: { denyRead: [config, join(home, '.claude.json')], allowRead: ['shell-snapshots', 'session-env'].map((name) => join(config, name)) },
    credentials: {
      files: [{ path: join(config, '.credentials.json'), mode: 'deny' }],
      envVars: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'].map((name) => ({ name, mode: 'deny' })),
    },
  };
};

/**
 * Qué puede hacer la ejecución: `dontAsk` niega sin preguntar todo lo que estas reglas no permiten, así que nada suelto
 * da lectura del disco. Lee el workspace, menos lo que se le niega, y las carpetas de su pieza. Con `writable` compone en
 * esa carpeta: Write y Edit solo ahí, sin red ni consola. Con `drafts` escribe borradores en una carpeta aparte: como nada
 * de ahí se dibuja, se ejecuta ni se entrega, conserva la web que tenga su archivo. `closed`: no lee el workspace, solo la carpeta donde escribe.
 * `works`: además de lo de su archivo, todo lo de trabajar con archivos y programas.
 */
function permissions(tools: string[], readable: string[], { writable, drafts, closed, works }: { writable?: string; drafts?: string; closed?: boolean; works?: boolean }): { available: string[]; rules: string[] } {
  const own = tools.filter((tool) =>
    writable ? (SAFE_TOOLS.includes(tool) || WRITE_TOOLS.includes(tool)) && !NETWORK_TOOLS.includes(tool) : SAFE_TOOLS.includes(tool));
  const available = works ? [...new Set([...own, ...WORK_TOOLS])] : drafts || (writable && closed) ? [...new Set([...own, 'Read', ...WRITE_TOOLS])] : own;
  const folder = [writable, drafts].flatMap((dir) => (dir ? [absoluteRule(dir)] : []));
  return {
    available,
    rules: [
      ...(available.some((tool) => READ_TOOLS.includes(tool)) ? [...(closed ? [] : ['./**']), ...folder, ...readable.map(absoluteRule)].map((path) => `Read(${path})`) : []),
      ...(available.some((tool) => WRITE_TOOLS.includes(tool)) ? folder.map((path) => `Edit(${path})`) : []),
      ...available.filter((tool) => ![...READ_TOOLS, ...WRITE_TOOLS].includes(tool)),
    ],
  };
}

/**
 * El CLI limita las herramientas de `--agent` al `tools` de su archivo, aunque `--tools` pida más, y el
 * frontmatter solo admite SAFE_TOOLS. Con carpeta de escritura, borradores, ayudantes o servidores propios se redefine con las
 * de esta ejecución, y también cuando la pieza conserva otras instrucciones.
 */
function agentOverride(agent: string, markdown: string, tools: string[]) {
  const { description, prompt, skills } = agentDefinition(markdown);
  return { [agent]: { description: description || agent, prompt, tools, ...(skills.length ? { skills } : {}) } };
}

/**
 * Los agentes a los que este puede pedir ayuda: cada uno con las herramientas de su archivo que también tenga quien le
 * pide, y sin escribir. Las reglas que niegan lecturas y el presupuesto son los de la ejecución, así que valen para todos.
 */
function helperOverrides(helpers: Record<string, string>, available: string[], servers: string[]) {
  return Object.fromEntries(Object.entries(helpers).map(([name, markdown]) => {
    const { model, maxTurns, effort, tools } = agentSettings(markdown).settings;
    const { description, prompt } = agentDefinition(markdown);
    const shared = available.filter((tool) => readsOnly(tool) && (!tools.length || tools.includes(tool)));
    return [name, { description: description || name, prompt, tools: [...shared, ...servers], ...(model ? { model } : {}), ...(maxTurns ? { maxTurns } : {}), ...(effort ? { effort } : {}) }];
  }));
}

/** `--mcp-config` en línea: cada servidor propio, por HTTP en esta máquina. */
function mcpConfig(servers: McpServer[]) {
  return { mcpServers: Object.fromEntries(servers.map(({ name, ...server }) => [name, { type: 'url' in server ? 'http' : 'stdio', ...server }])) };
}

const TOOL_TIMEOUT_MS = 15 * 60_000;

/** El mensaje que entra por stdin cuando el pedido trae adjuntos. */
export function claudeInput(prompt: string, media: Media[]): string {
  const content = media.flatMap(({ label, mime, data }) => [
    { type: 'text', text: label },
    { type: mime.startsWith('image/') ? 'image' : 'document', source: { type: 'base64', media_type: mime, data } },
  ]);
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }, ...content] } })}\n`;
}

export function claudeArgs(
  { agent, instructions, prompt, schema, tools, model, maxTurns, maxBudgetUsd: ownBudgetUsd, effort, dirs = [], noTools: closed, console: works, delegates, web, writable, drafts, servers = [], session, media, definition, denied = [], memory = null, skills, helpers = {}, cwd, admits, onWriting, mailbox, proxy = null }: Pick<ExecutorInput, 'agent' | 'instructions' | 'prompt' | 'schema' | 'dirs' | 'noTools' | 'console' | 'delegates' | 'web' | 'writable' | 'drafts' | 'servers' | 'session' | 'media' | 'skills' | 'admits' | 'onWriting' | 'mailbox'> &
    AgentSettings & { cwd?: string; definition?: string; helpers?: Record<string, string>; denied?: string[]; memory?: string | null; proxy?: string | null },
  maxBudgetUsd: number,
): string[] {
  const noTools = closed && !works;
  // Sin `tools` declaradas en el frontmatter rige el conjunto SAFE_TOOLS completo.
  const folders = [...dirs, ...(skills ? [skills.folder] : [])];
  const declared = tools.length ? tools : SAFE_TOOLS;
  const { available, rules } = permissions(noTools ? declared.filter((tool) => web && NETWORK_TOOLS.includes(tool)) : declared, folders, { writable, drafts, closed: noTools, works });
  const written = [writable, drafts].filter((dir) => dir !== undefined);
  // `noTools` quita las herramientas del CLI, menos las de la web si las pide, y no los servidores que pasa esta ejecución.
  const mcp = servers;
  const help = noTools && !delegates ? [] : Object.keys(helpers).map((name) => `Agent(${name})`);
  const redefined = instructions ?? (writable || drafts || mcp.length || help.length ? definition : undefined);
  const allowed = [...rules, ...help, ...mcp.map((server) => `mcp__${server.name}`)];
  return [
    '-p',
    ...(media || mailbox ? ['--input-format', 'stream-json'] : [prompt]),
    // Avisa cuando el agente lee cada mensaje.
    ...(mailbox ? ['--replay-user-messages'] : []),
    '--agent',
    agent,
    ...(redefined
      ? ['--agents', JSON.stringify({
          ...agentOverride(agent, redefined, [...available, ...help, ...mcp.map((server) => `mcp__${server.name}`)]),
          ...(help.length ? helperOverrides(helpers, available, delegates ? mcp.map((server) => `mcp__${server.name}`) : []) : {}),
        })]
      : []),
    '--output-format',
    'stream-json',
    '--verbose',
    ...(onWriting ? ['--include-partial-messages'] : []),
    '--json-schema',
    JSON.stringify(schema),
    // Una ejecución arma su prompt completo y no guarda sesión: no se juntan transcripts en disco. Solo un hilo del chat
    // la guarda, y retoma únicamente su identificador: nunca la última de la carpeta, que comparten todos los perfiles.
    ...(session ? (session.resume ? ['--resume', session.resume] : []) : ['--no-session-persistence']),
    '--max-budget-usd',
    String(ownBudgetUsd ?? maxBudgetUsd),
    ...(model ? ['--model', model] : []),
    ...(maxTurns ? ['--max-turns', String(maxTurns)] : []),
    ...(effort ? ['--effort', effort] : []),
    // Lo que el agente lee fuera del workspace: sus skills, el material y el render de su pieza.
    '--permission-mode',
    'dontAsk',
    ...(written.length || folders.length ? ['--add-dir', ...written, ...folders] : []),
    // La memoria de Claude es una por carpeta de trabajo, que es la misma para todos los perfiles: solo se enciende en la
    // del perfil (ADR-0007).
    '--settings',
    JSON.stringify({
      ...(memory ? { autoMemoryEnabled: true, autoMemoryDirectory: memory } : { autoMemoryEnabled: false }),
      // Las que trae Claude Code son para programar: ocuparían el contexto de un agente creativo.
      disableBundledSkills: true,
      // Una skill es texto que el agente lee: ni sus comandos ni sus hooks corren en el servidor.
      disableSkillShellExecution: true,
      disableAllHooks: true,
      ...(works ? { sandbox: consoleSettings(proxy) } : {}),
      // Con un modelo elegido, lo que otro tendría que responder termina en un rechazo y no en otro modelo:
      // https://code.claude.com/docs/en/model-config#ask-before-switching
      ...(admits ? { switchModelsOnFlag: false } : {}),
      ...(skills?.off.length ? { skillOverrides: Object.fromEntries(skills.off.map((name) => [name, 'off'])) } : {}),
    }),
    // Solo los servidores MCP que pasa el servidor, nunca los configurados en la máquina o el workspace.
    ...(mcp.length || noTools || works ? ['--strict-mcp-config'] : []),
    ...(mcp.length ? ['--mcp-config', JSON.stringify(mcpConfig(mcp))] : []),
    '--tools',
    [...available, ...(help.length ? ['Agent'] : [])].join(','),
    '--disallowedTools',
    ...UNTRUSTED_READS,
    ...(available.includes('WebFetch') ? [NO_WEB_HELPER, ...INTERNAL_HOSTS.map((host) => `WebFetch(domain:${host})`)] : []),
    // Claude Code deja leer toda su carpeta de trabajo: a quien solo trabaja en la suya se le niega entera.
    ...(noTools && written.length && cwd ? [`Read(${absoluteRule(cwd)})`] : []),
    ...denied,
    ...(allowed.length ? ['--allowedTools', ...allowed] : []),
  ];
}

/** Las herramientas de la web que pidió una ejecución y con las que Claude no arrancó: el agente seguiría sin decir que no pudo leer. */
export const missingWeb = (args: string[], started: string[]): string[] =>
  args[args.indexOf('--tools') + 1].split(',').filter((tool) => NETWORK_TOOLS.includes(tool) && !started.includes(tool));

/** La carpeta sin enlaces, para comparar la que informa Claude con la pedida. */
const real = (folder: string | null) => (folder && existsSync(folder) ? realpathSync(folder) : folder);

/**
 * Executor de producción. El prompt llega completo desde arriba del seam (incluido el contrato
 * del JSON Schema) y se pasa tal cual a `claude -p`; el schema va además en `--json-schema` para
 * que Claude Code valide la respuesta y la devuelva en `structured_output`. `isolated`: si corre en la sala; `exit`, por
 * dónde sale de ella a internet.
 */
export function claudeExecutor(bin: string, maxBudgetUsd: number, { isolated = false, exit = publicProxy }: { isolated?: boolean; exit?: () => Promise<string> } = {}): Executor {
  return async (input) => {
    const sala = isolated && (await salaProblem()) === null;
    // Lo que sale a internet desde la sala no llega a la red del servidor. Si la máquina ya sale por un proxy, manda ese.
    const proxy = sala && !process.env.HTTPS_PROXY && !process.env.https_proxy ? await exit() : null;
    if (input.console && !sala) throw new Error('No hay una sala donde abrir la consola.');
    const file = (agent: string) => join(input.cwd, '.claude', 'agents', `${agent}.md`);
    const read = (agent: string) => (existsSync(file(agent)) ? readFileSync(file(agent), 'utf8') : undefined);
    const asked = (input.subagents ?? []).flatMap((name) => { const markdown = read(name); return markdown ? [[name, markdown]] : []; });
    // Lo que depende de esa versión se comprobó en ella: con otra, trabaja sin ayuda y sin recibir mensajes.
    const checked = (asked.length > 0 || !!input.mailbox) && (await installedVersion(bin)) === CHECKED_VERSION;
    const helpers = checked ? Object.fromEntries(asked) : {};
    const mailbox = checked ? input.mailbox : undefined;
    // A los servidores por stdio los lanza la app: Claude solo los alcanza por HTTP, también desde la sala.
    const served = await Promise.all((input.servers ?? []).map((server) => ('url' in server ? { server, close: () => {} } : serveStdio(server))));
    return new Promise((resolve, reject) => {
      const { cwd, signal, onEvent, onUsage } = input;
      if (signal?.aborted) {
        reject(new Error('Ejecución cancelada.'));
        return;
      }
      const definition = input.writable || input.drafts || input.servers?.length || asked.length ? read(input.agent) : undefined;
      const memory = input.withoutMemory ? null : memoryFolder(cwd, input.profile);
      const args = claudeArgs({ ...input, servers: served.map(({ server }) => server), mailbox, definition, helpers, denied: [...deniedReads(cwd, input.profile), ...deniedWrites(input.profile)], memory, proxy }, maxBudgetUsd);
      // La variable apaga también la memoria que declare un agente en su archivo, y manda sobre los ajustes.
      const env: NodeJS.ProcessEnv = {
        ...claudeEnvironment(),
        ...(proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: '127.0.0.1' } : {}),
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: memory ? undefined : '1',
        // Quien pide ayuda espera la respuesta, y solo a los agentes que nombra su archivo: los de Claude Code no existen.
        CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
        CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: '1',
        // La versión la fija deploy/claude-code.version.
        DISABLE_AUTOUPDATER: '1',
        // Con un modelo elegido no hay otro que lo reemplace, y la variable de esfuerzo mandaría sobre el elegido.
        ...(input.admits ? { CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: '1', CLAUDE_CODE_EFFORT_LEVEL: undefined } : {}),
        // Sin esto corta a los 60 s una herramienta de la app, como dibujar un video o buscar una foto. Manda el tope del agente.
        MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_MS),
        CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: String(TOOL_TIMEOUT_MS),
      };
      // Windows limita la línea de comandos a 32767 caracteres, incluidas las comillas escapadas.
      // Con contratos grandes dejamos el esquema en --json-schema y enviamos el pedido por stdin.
      const streamed = !!input.media || !!mailbox;
      const pipePrompt = !streamed && args.join(' ').replace(/"/g, '\\"').length > 30000;
      if (pipePrompt) args.splice(args.indexOf('-p') + 1, 1);
      const run = sala
        ? inSala(bin, args, {
            cwd, profile: input.profile,
            readable: [...(input.dirs ?? []), ...(input.skills ? [input.skills.folder] : [])],
            writable: [input.writable, input.drafts].filter((dir) => dir !== undefined),
          }, env)
        : { command: bin, args, env };
      const child = spawn(run.command, run.args, { cwd, env: run.env, stdio: [pipePrompt || streamed ? 'pipe' : 'ignore', 'pipe', 'pipe', ...(sala ? ['pipe' as const] : [])] });
      // Si Claude sale antes de leer, el cierre del proceso conserva el diagnóstico de stderr.
      child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EPIPE') reject(error);
      });
      /** Lo que se le entregó y todavía no lee. */
      const unread: string[] = [];
      let hangUp = () => {};
      if (mailbox) {
        child.stdin?.write(claudeInput(input.prompt, input.media ?? []));
        hangUp = mailbox.open(({ key, text }) => {
          unread.push(key);
          child.stdin?.write(claudeInput(text, []));
        });
      } else child.stdin?.end(input.media ? claudeInput(input.prompt, input.media) : input.prompt);
      let heard = 0;
      /** Anota lo que ya leyó y, cuando responde sin nada pendiente, cierra la entrada para que termine. */
      const listen = () => {
        if (!mailbox || child.stdin?.writableEnded) return;
        for (; heard < stream.heard(); heard += 1) {
          // Lo primero que lee es el pedido.
          const key = heard > 0 ? unread.shift() : undefined;
          if (key) mailbox.read(key);
        }
        const answered = stream.answered();
        // Si se cortó, lo que no leyó le llega en el siguiente intento.
        if (!answered || (unread.length && answered !== 'con-error')) return;
        hangUp();
        child.stdin?.end();
      };
      const written: Writing[] = [];
      const stream = claudeStream(input.onWriting && ((writing) => written.push(writing)));
      let announced = false;
      let checkedWeb = false;
      const emit = (events: AgentEvent[]) => {
        const session = stream.session();
        if (session && !announced) {
          announced = true;
          input.onSession?.(session);
        }
        // La línea de arranque llega antes que cualquier turno: con la memoria de otra carpeta no se sigue.
        const started = stream.memory();
        if (started !== undefined && real(started) !== real(memory) && !foreignMemory) {
          foreignMemory = true;
          stop();
        }
        if (input.admits && !otherModel) {
          otherModel = stream.models().find((model) => !input.admits?.some((admitted) => sameModel(admitted, model)));
          // De golpe: con un cierre ordenado alcanzaría a usar otra herramienta.
          if (otherModel) child.kill('SIGKILL');
        }
        const pieces = written.splice(0);
        if (foreignMemory || otherModel) return;
        const tools = stream.tools();
        if (tools && !checkedWeb) {
          checkedWeb = true;
          const missing = missingWeb(args, tools);
          if (missing.length) onEvent?.({ kind: 'step', name: 'Sin acceso a la web', body: `Claude Code arrancó sin ${missing.join(' ni ')}.` });
        }
        pieces.forEach((writing) => input.onWriting?.(writing));
        events.forEach((event) => onEvent?.(event));
      };
      const minutes = input.maxMinutes ?? DEFAULT_MINUTES;
      let stderr = '';
      let timedOut = false;
      let foreignMemory = false;
      let otherModel: string | undefined;
      let inside = '';
      (child.stdio[3] as Readable | undefined)?.on('data', (chunk: Buffer) => { inside += chunk.toString(); });
      const stop = () => {
        const claude = insidePid(inside);
        try {
          if (claude) return void process.kill(claude, 'SIGTERM');
        } catch {
          // Ya terminó: se cierra la sala.
        }
        child.kill('SIGTERM');
      };
      const timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, minutes * 60_000);
      signal?.addEventListener('abort', stop, { once: true });

      child.stdout!.setEncoding('utf8');
      child.stdout!.on('data', (chunk: string) => {
        emit(stream.push(chunk));
        listen();
      });
      child.stderr!.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-4000);
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        hangUp();
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        hangUp();
        signal?.removeEventListener('abort', stop);
        const { events, answer, usage } = stream.end();
        emit(events);
        input.onTrace?.(stream.trace());
        if (usage) onUsage?.({ ...usage, cost_usd: Math.max(0, usage.cost_usd - (input.session?.spentUsd ?? 0)) });
        if (signal?.aborted) return reject(new Error('Ejecución cancelada.'));
        if (foreignMemory) return reject(new FinalError('Claude arrancó con una memoria que no es la de este perfil. La ejecución se detuvo antes de empezar.'));
        if (otherModel) return reject(new ModelSubstitutedError(`Claude respondió con ${otherModel} y no con el modelo elegido. La respuesta se detuvo. Reinténtalo o escribe otro mensaje con otro modelo.`));
        if (timedOut) return reject(new LimitReachedError(`El agente alcanzó su tope de tiempo sin terminar (${String(minutes).replace('.', ',')} minutos).`));
        if (!answer) return reject(new Error(stderr.trim() || `Claude terminó con código ${code}.`));
        if ('error' in answer) {
          if (answer.auth) return reject(new ProviderAuthError(answer.error));
          if (answer.lost && input.session?.resume) return reject(new SessionLostError(answer.error));
          if (answer.text) return reject(new PlainAnswerError(answer.error, answer.text));
          return reject(answer.limit ? new LimitReachedError(answer.error) : new Error(answer.error));
        }
        resolve(answer.output);
      });
    }).finally(() => served.forEach(({ close }) => close()));
  };
}
