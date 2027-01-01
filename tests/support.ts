import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { Executor, ExecutorInput } from '../src/server/agents.ts';
import type { Context } from '../src/server/context.ts';
import { createApp } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createStore, type ItemSeed, type Store } from '../src/server/db.ts';
import {
  type Adapter,
  carriesMusic,
  type Channel,
  channelId,
  type CopyText,
  InputError,
  type SoundSource,
  type Insights,
  isConnected,
  type Item,
  metricCounts,
  type Slide,
  SQUAI,
} from '../src/server/domain.ts';
import { ChannelDisconnected, type NetworkClient, NoAnswer, type PublishRequest, type Sent } from '../src/server/networks.ts';
import type { FileDownloader, PageReader } from '../src/server/links.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { createLogger } from '../src/server/logger.ts';
import { createMonitor } from '../src/server/monitor.ts';
import { findHeadlessShell } from '../src/server/engines.ts';
import type { MediaTools, Photos, RenderJob } from '../src/server/render.ts';
import { type FolderRender, RenderFailure } from '../src/server/composicion.ts';
import { createWorkspace, type Versioning } from '../src/server/workspace.ts';
import { createContext } from '../src/server/wiring.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';

/** Un workspace de ejemplo con agentes, skills, bases y templates reales, copiado a `root`. */
export function fixtureWorkspace(root: string, versioning?: Versioning) {
  cpSync(resolve('tests/fixtures/workspace'), root, { recursive: true });
  return createWorkspace(root, versioning);
}

export const transcript = 'Sabes qué es un agente Es un proceso con inteligencia artificial la gente decide sola'
  .split(' ')
  .map((text, index) => ({ text, start: 1 + index, end: 1.8 + index }));

export const PHOTO = 'data:image/jpeg;base64,QUJD';
export const slide = { kicker: 'Anti-humo', title: 'La IA no piensa por ti', body: 'Genera volumen.' };
/** El copy de una respuesta del productor, en el único canal de una pieza de siempre: el Instagram de squai. */
export const copies = (copy: string, channel = 'squai/instagram') => [{ channel, copy, first_comment: '' }];

export const proposal = {
  copies: copies('Tesis directa.\n\nLista de espera en el perfil.'),
  template: 'editorial.html',
  slides: [slide, { ...slide, title: 'Qué delegar' }, { ...slide, title: 'Cómo empezar' }, { ...slide, title: 'Qué hace Squai' }],
  script: '',
};

export const insights: Insights = {
  fetchedAt: 0,
  username: 'heysquai',
  followers: 1200,
  mediaCount: 1,
  media: [],
  warning: '',
};

const FAKE_ACCOUNT = { accountId: '1', username: 'heysquai', avatar: '', token: 'tok', expiresAt: null };

/**
 * Lo que recibió una red falsa y cómo responde. `failure` y `failures[perfil]` la hacen rechazar, `revoked` rechaza el token
 * y `cut[perfil]` corta la respuesta después de publicar (`salio`) o antes de llegar a hacerlo (`no-salio`). Con
 * `readable` en false no deja comprobar qué pasó, y `asked` cuenta las veces que se le preguntó.
 */
const networkState = () => ({
  failure: null as string | null,
  failures: {} as Record<string, string>,
  revoked: [] as string[],
  cut: {} as Record<string, 'salio' | 'no-salio'>,
  readable: true,
  asked: 0,
  warning: undefined as string | undefined,
  published: [] as PublishRequest[],
  channels: [] as Channel[],
});

/** Publicar en una red falsa y preguntarle por un envío. `link`: el identificador y el enlace del envío número `n`. */
function simulated(name: string, state: ReturnType<typeof networkState>, link: (n: number) => { id: string; permalink: string }) {
  const refs: string[] = [];
  let sent = 0;
  const known = (channel: Channel) => {
    if (state.revoked.includes(channel.profile_id)) throw new ChannelDisconnected(`${name}: token revocado`);
  };
  return {
    publish: async (channel: Channel, publication: PublishRequest, sending: (ref: string | null) => void = () => {}) => {
      const failure = state.failure ?? state.failures[channel.profile_id];
      if (failure) throw new Error(failure);
      known(channel);
      const ref = `envio-${(sent += 1)}`;
      sending(ref);
      const cut = state.cut[channel.profile_id];
      if (cut !== 'no-salio') {
        state.published.push(publication);
        state.channels.push(channel);
        refs.push(ref);
      }
      if (cut) throw new NoAnswer(`${name} no respondió.`);
      return { ...link(state.published.length), warning: state.warning };
    },
    find: async (channel: Channel, { ref }: Sent) => {
      known(channel);
      state.asked += 1;
      if (!state.readable) return { state: 'ilegible' as const };
      const place = refs.indexOf(String(ref));
      return place < 0 ? { state: 'no-salio' as const } : { state: 'salio' as const, ...link(place + 1) };
    },
  };
}

/**
 * Instagram en memoria. El canal de squai empieza desconectado; `connected` lo conecta o desconecta y
 * `stats` se cambia desde el test. Lo demás, en `networkState`.
 */
export function fakeInstagram(store: Store, now: () => Date) {
  const state = {
    ...networkState(),
    stats: insights,
    get connected(): boolean {
      const channel = store.getChannel(SQUAI.id, 'instagram');
      return Boolean(channel && isConnected(channel, now()));
    },
    set connected(value: boolean) {
      if (value) store.saveChannel(SQUAI.id, 'instagram', FAKE_ACCOUNT);
      else store.disconnectChannel(SQUAI.id, 'instagram');
    },
  };
  const network: NetworkClient = {
    configured: () => false,
    setup: 'Falta la app de Instagram.',
    redirectUri: () => '',
    authorizeUrl: () => {
      throw new InputError('Falta la app de Instagram.');
    },
    connect: async () => [FAKE_ACCOUNT],
    ...simulated('Instagram', state, () => ({ id: '1', permalink: 'https://instagram.com/p/x' })),
    insights: async () => state.stats,
    measure: async (_channel, { permalink }) => {
      const media = state.stats.media.find((entry) => entry.permalink === permalink);
      return media ? metricCounts(media) : null;
    },
  };
  return Object.assign(state, network);
}

const DAY_MS = 86400000;

/** Un JPG que se puede poner en un PDF, de 1080 × 1350, con el HTML de la lámina a la vista para reconocerla. */
const fakeSlide = (html: string) => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 5, 70, 4, 56, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
  Buffer.from(`jpg:${html}`),
  Buffer.from([0xff, 0xd9]),
]);

/** La cuenta de LinkedIn que entrega la conexión falsa: su token vence a los 60 días, como los de LinkedIn. */
export const linkedinAccount = (now: Date, expiresAt = now.getTime() + 60 * DAY_MS) => ({
  accountId: 'abc123',
  username: 'Ana Funda',
  avatar: 'https://cdn.test/ana.jpg',
  token: 'li-tok',
  expiresAt,
});

/**
 * LinkedIn en memoria, con la misma forma que el Instagram falso. El token vencido es el del canal: se guarda con
 * `expiresAt` en el pasado.
 */
export function fakeLinkedIn(now: () => Date) {
  const state = networkState();
  const network: NetworkClient = {
    configured: () => false,
    setup: 'Falta la app de LinkedIn.',
    redirectUri: () => '',
    authorizeUrl: () => {
      throw new InputError('Falta la app de LinkedIn.');
    },
    connect: async () => [linkedinAccount(now())],
    ...simulated('LinkedIn', state, (n) => ({ id: `urn:li:share:${n}`, permalink: `https://www.linkedin.com/feed/update/urn:li:share:${n}/` })),
    insights: async () => {
      throw new Error('LinkedIn no entrega métricas de perfiles personales.');
    },
    measure: async () => null,
  };
  return Object.assign(state, network);
}

/** Conecta el Instagram de squai: queda activo y se le pueden crear piezas a mano. */
export function activate(ctx: Pick<Context, 'store'>) {
  ctx.store.saveChannel(SQUAI.id, 'instagram', FAKE_ACCOUNT);
}

/** Lo que responde el animador al mirar los frames cuando todo está bien. */
export const look = { seen: true, composition: '', problems: '', learning: '' };

/** Lo que responde el editor al mirar los frames del reel grabado cuando todo está bien: no cambia rectángulos. */
export const footageLook = { seen: true, boxes: [], problems: '', learning: '' };

export const standardVideo = {
  width: 1080, height: 1920, codec: 'h264', profile: 'High', pixelFormat: 'yuv420p', fps: 30,
  bitrate: 25_000_000, audioCodec: 'aac', sampleRate: 48000, audioBitrate: 128000, faststart: true, bytes: 300_000_000,
};

export function setup(
  executor: Executor,
  env: Record<string, string> = {},
  ports: {
    photos?: Photos;
    /** Los modelos que se pueden elegir; sin él, ninguno. */
    adapter?: () => Promise<Adapter>;
    soundSource?: SoundSource;
    readPage?: PageReader;
    downloadFile?: FileDownloader;
    frames?: MediaTools['frames'];
    seconds?: MediaTools['seconds'];
    still?: MediaTools['still'];
    voice?: MediaTools['normalizeVoice'];
    transcribe?: MediaTools['transcribe'];
    listen?: MediaTools['listen'];
    cuts?: MediaTools['cuts'];
    /** Si el executor de la prueba atiende también la composición de los textos aprobados de un post, un carrusel o una story. */
    composes?: boolean;
    /** Las actualizaciones de las skills de video que trae el workspace de prueba; vacío, uno sin ellas. */
    updates?: number[];
    /** Una carpeta de datos que se vuelve a abrir, como la de una instalación: la base queda en su archivo. */
    dataDir?: string;
  } = {},
) {
  const dataDir = ports.dataDir ?? mkdtempSync(join(tmpdir(), 'ce-'));
  const rendered: RenderJob[] = [];
  /** Cada render de la carpeta de un productor, con el HTML de entrada tal como lo entregó. */
  const folderRenders: (FolderRender & { html: string })[] = [];
  let renderFailure: (html: string) => string | null = () => null;
  let slideFailure: (html: string) => string | null = () => null;
  const config = loadConfig({
    ADMIN_PASSWORD: 'clave',
    SESSION_SECRET: 'secreto',
    DATA_DIR: dataDir,
    COMMIT_SHA: 'testsha',
    PUBLIC_URL: 'https://ce.test',
    ...env,
  });
  const clock = {
    current: new Date(),
    set(date: Date | string) {
      clock.current = new Date(date);
    },
    advance(ms: number) {
      clock.current = new Date(clock.current.getTime() + ms);
    },
  };
  const now = () => new Date(clock.current);
  const store = createStore(ports.dataDir ? join(dataDir, 'content.db') : ':memory:', now);
  const instagram = fakeInstagram(store, now);
  const linkedin = fakeLinkedIn(now);
  const output: string[] = [];
  const root = join(dataDir, 'workspace');
  const workspace = (existsSync(root) ? createWorkspace : fixtureWorkspace)(root, { now, keep: config.versionsKept });
  const ctx = createContext({
    now,
    config,
    store,
    workspace,
    executor: async (input) => {
      // Componer los textos ya aprobados sale bien por defecto: solo llega al executor de la prueba que lo pide con `composes`.
      const answer = !ports.composes && composesApproved(input) ? {} : await executor(input);
      return composedSlides(store, input, answer) ?? videoAnswer(store, dataDir, input, answer);
    },
    adapter: ports.adapter ?? (async () => ({ name: 'claude-code', version: 'prueba', models: [] })),
    renderer: async (jobs) => {
      rendered.push(...jobs);
      for (const { path, html } of jobs) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, fakeSlide(html));
      }
    },
    // Cada lámina de la carpeta se dibuja con el HTML que dejó el productor; `failSlides` decide un problema a partir de él.
    renderSlides: async ({ dir, entries, outputs, width, height }) => {
      const pages = entries.map((entry) => readFileSync(join(dir, entry), 'utf8'));
      pages.forEach((html, index) => {
        // La muestra de una plantilla no es una lámina de la pieza.
        if (!dir.includes(join('cache', 'plantillas'))) rendered.push({ html, width, height, path: outputs[index] });
        mkdirSync(dirname(outputs[index]), { recursive: true });
        writeFileSync(outputs[index], fakeSlide(html));
      });
      return {
        problems: pages.flatMap((html, index) => (slideFailure(html) ? [`${entries[index]} ${slideFailure(html)}.`] : [])),
        texts: pages.map((html) => html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ')),
      };
    },
    settlePages: async (pages) => pages.map((html) => html.replace(/<script[\s\S]*?<\/script>/g, '')),
    // Por defecto la carpeta se renderiza bien; `failRender` decide un diagnóstico a partir del HTML entregado.
    renderFolder: async (job) => {
      const html = readFileSync(join(job.dir, 'index.html'), 'utf8');
      folderRenders.push({ ...job, html });
      job.onProgress?.(50, 'Capturando');
      const failure = renderFailure(html);
      if (failure) throw new RenderFailure(failure);
      mkdirSync(dirname(job.output), { recursive: true });
      writeFileSync(job.output, `mp4:${html}`);
    },
    photos: ports.photos ?? (async () => PHOTO),
    soundSource: ports.soundSource ?? (async () => { throw new Error('Sin fuente de sonidos.'); }),
    readPage: ports.readPage ?? (async () => { throw new InputError('No se pudo abrir la página.'); }),
    downloadFile: ports.downloadFile ?? (async () => { throw new InputError('No se pudo bajar el archivo.'); }),
    media: {
      opensImage: async () => true,
      imageSize: async () => ({ width: 1080, height: 1350 }),
      toJpeg: async (source, target) => writeFileSync(target, `jpg:${readFileSync(source).toString('base64')}`),
      videoFacts: async () => ({ seconds: 20, width: 1080, height: 1920, codec: 'h264', audio: 'aac', fps: 30, bitrate: 8_000_000 }),
      adaptVideo: async (source, target) => copyFileSync(source, target),
      inspectVideo: async () => standardVideo,
      frameRate: async () => '30/1',
      normalize: async (source, target) => {
        copyFileSync(source, target);
        return 20;
      },
      // La voz en off normalizada dura lo que su transcripción, más un respiro al final.
      normalizeVoice: ports.voice ?? (async (source, target) => {
        copyFileSync(source, target);
        return 16;
      }),
      transcribe: ports.transcribe ?? (async () => transcript),
      listen: ports.listen ?? (async () => 'Nivel RMS del audio del MP4 por tramos de 0.5 s:\n0.0 s: -24 dB\n0.5 s: -18 dB'),
      cuts: ports.cuts ?? (async () => []),
      glance: async () => [],
      seconds: ports.seconds ?? (async () => 20),
      still: ports.still ?? (async (_video, at, target) => writeFileSync(target, `jpg:${at}`)),
      // Los frames marcados, donde el motor los dejaría, sin caras.
      frames:
        ports.frames ??
        (async (_video, instants, folder) =>
          instants.map((instant, index) => ({ ...instant, path: join(folder, `${index + 1}-${instant.element}.jpg`), faces: [] }))),
    },
    networks: { instagram, linkedin },
    monitor: createMonitor(config, store),
    log: createLogger(store, (line) => output.push(line)),
  });
  ctx.monitor.stop();
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => (ports.updates ?? VIDEO_UPDATES).includes(number)));
  const failRender = (decide: (html: string) => string | null) => {
    renderFailure = decide;
  };
  const failSlides = (decide: (html: string) => string | null) => {
    slideFailure = decide;
  };
  return { ctx, clock, output, rendered, failSlides, published: instagram.published, instagram, linkedin, folderRenders, failRender };
}

/** Llama a una herramienta como lo hace el agente: por el servidor MCP que recibió esa ejecución. */
export async function useTool(input: ExecutorInput, name: string, args: Record<string, unknown> = {}) {
  const server = input.servers?.find((candidate) => 'url' in candidate);
  if (!server || !('url' in server)) throw new Error('La ejecución no recibió herramientas.');
  const response = await fetch(server.url, {
    method: 'POST',
    headers: { ...server.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const { result } = (await response.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  const [{ text }] = result.content;
  return result.isError ? { error: text } : JSON.parse(text);
}

/** El texto de una skill que el mensaje ofrece, leído de la ruta que da: null si no la ofrece. */
export function offeredSkill({ prompt, cwd }: Pick<ExecutorInput, 'prompt' | 'cwd'>, name: string): string | null {
  const path = new RegExp(`<skill nombre="${name}">\\n[^<]*?Ruta: (.+)\\n</skill>`).exec(prompt)?.[1];
  return path ? readFileSync(resolve(cwd, path), 'utf8') : null;
}

/** Lo que alcanza a leer un agente que abre todas las skills que se le ofrecen: su mensaje y el texto de cada una. */
export function withOpenSkills(input: Pick<ExecutorInput, 'prompt' | 'cwd'>): string {
  const names = [...input.prompt.matchAll(/<skill nombre="([^"]+)">/g)].map((match) => match[1]);
  return [input.prompt, ...names.map((name) => offeredSkill(input, name))].join('\n\n');
}

/** El texto de un canal como lo manda quien ve lo que hay ahora. */
export function seeing({ store }: Pick<Context, 'store'>, item: string, channel: string, text: Partial<CopyText>) {
  return { ...text, revision: store.listPublications(item).find((entry) => channelId(entry) === channel)?.revision ?? 0 };
}

export async function login(app: ReturnType<typeof createApp>): Promise<string> {
  const response = await app.request('/api/login', {
    method: 'POST',
    body: JSON.stringify({ password: 'clave' }),
  });
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

/** Un audio mp3 mínimo: pasa la firma de bytes de la biblioteca de sonidos. */
export const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 1)]);

/** Corre la cola sobre una pieza nueva y, si es un video en preproducción, la persona la aprueba y la cola la produce. */
export async function produceNew(ctx: Context, id: string): Promise<Item> {
  await ctx.queue.work();
  const item = ctx.store.getItem(id) as Item;
  if (item.status !== 'preproduccion' || !item.spec || !carriesMusic(item)) return item;
  lifecycle.approve(ctx, id);
  await ctx.queue.work();
  return ctx.store.getItem(id) as Item;
}

/** Lleva una pieza nueva hasta revision o aprobada por transiciones reales. */
export async function reach(
  ctx: Context,
  status: 'revision' | 'aprobada',
  input: ItemSeed = { title: 'x', format: 'carrusel' },
  scheduledAt = new Date(ctx.now().getTime() + 86400000).toISOString(),
): Promise<Item> {
  const pieza = lifecycle.create(ctx, input);
  await produceNew(ctx, pieza.id);
  if (status === 'revision') return ctx.store.getItem(pieza.id) as Item;
  return lifecycle.edit(ctx, pieza.id, { status: 'aprobada', scheduled_at: scheduledAt });
}

/** La preproducción de un video: guion, tomas y propuesta de composición, como la escribe el productor. */
export const reelProposal = {
  copies: proposal.copies,
  rules: [],
  script: 'Un agente no es un chat. Decide solo qué paso sigue.',
  tomas: 'Un plano medio mirando a cámara.',
  propuesta: [{ titulo: 'Dirección visual', texto: 'Fondo oscuro con texto claro y el logo de la marca.' }, { titulo: 'Intención sonora', texto: 'Un golpe seco al cierre.' }],
};

/** Las actualizaciones que instalan las skills con que se produce un video. */
export const VIDEO_UPDATES = [144, 145, 146, 148];

const composesSlides = ({ writable, servers }: ExecutorInput) => Boolean(writable && servers?.some(({ name }) => name === 'laminas'));
const composesApproved = (input: ExecutorInput) => composesSlides(input) && !('slides' in (input.schema as { properties: object }).properties);

/**
 * Lo que entrega por defecto quien compone láminas: una página por cada una, con su texto, si la prueba no las escribió.
 * `null` si no es un encargo de láminas.
 */
function composedSlides(store: Store, input: ExecutorInput, answer: unknown): unknown {
  if (!composesSlides(input)) return null;
  const item = store.getItem(basename(dirname(input.writable as string))) as Item;
  const given = (answer ?? {}) as { slides?: Slide[]; revision?: string };
  const slides = given.slides ?? item.spec?.slides ?? [];
  writeSlides(input.writable as string, slides);
  const { copies, rules } = { ...proposal, rules: [] };
  const written = composesApproved(input) ? {} : { copies, rules, slides };
  return { ...written, revision: 'Revisado.', ...given };
}
const DEFAULT_SLIDE = '<!-- de la prueba -->';

/** Una página por lámina con la marca que se dejó en la carpeta y su texto. No toca las que escribió la prueba. */
export function writeSlides(writable: string, slides: Slide[]): void {
  const own = readdirSync(writable).some((name) => name.startsWith('lamina-') && !readFileSync(join(writable, name), 'utf8').startsWith(DEFAULT_SLIDE));
  const tokens = readFileSync(join(writable, 'marca/tokens.css'), 'utf8');
  if (!own) slides.forEach(({ kicker, title, body, note, source }, index) => {
    const path = join(writable, `lamina-${index + 1}.html`);
    const text = [kicker, title, body, note, source].filter(Boolean).join(' · ').replace(/\[\[|\]\]/g, '');
    writeFileSync(path, `${DEFAULT_SLIDE}<html><head><style>${tokens}</style></head><body>${text}</body></html>`);
  });
}

/** Lo que entrega por defecto quien compone un video: una carpeta que se renderiza. */
export const VIDEO_HTML = '<!doctype html><html><body><div data-composition-id="root"></div></body></html>';

/** El tema de la biblioteca con que suena un video cuando la prueba no elige otro. */
function testMusic(store: Store, dataDir: string): string {
  const existing = store.listMusic()[0];
  if (existing) return existing.id;
  mkdirSync(join(dataDir, 'media', '_musica'), { recursive: true });
  writeFileSync(join(dataDir, 'media', '_musica', 'prueba.mp3'), MP3);
  return store.addMusic('_musica/prueba.mp3', 'Tema de prueba', { license: 'CC0' }).id;
}

/**
 * La respuesta de un video cuando el executor de la prueba no la atiende: la propuesta, la búsqueda de sonidos, la
 * composición en carpeta y la revisión del audio salen bien, y la pieza sigue su camino.
 */
export function videoAnswer(store: Store, dataDir: string, input: ExecutorInput, answer: unknown): unknown {
  const asked = (input.schema as { properties?: object }).properties ?? {};
  const has = (key: string) => key in ((answer ?? {}) as object);
  if ('propuesta' in asked && !has('propuesta')) return { ...reelProposal, ...(answer as object), script: (answer as { script?: string } | null)?.script || reelProposal.script };
  if ('imports' in asked && !has('imports')) return { local: [testMusic(store, dataDir)], imports: [], notas: '' };
  if ('aprobado' in asked && !has('aprobado')) return { aprobado: true, revision: 'Se oye bien.' };
  if ('revision' in asked && !has('revision')) {
    if (input.writable) writeFileSync(join(input.writable, 'index.html'), VIDEO_HTML);
    return { copies: proposal.copies, learning: '', learning_scope: 'formato', revision: 'Revisado.', ...(answer as object) };
  }
  return answer;
}

/** El headless shell de playwright, donde lo busca el servidor o, en Windows, en su carpeta local. */
export function headlessShell(): string | undefined {
  const found = findHeadlessShell([process.env.PLAYWRIGHT_BROWSERS_PATH ?? '', join(homedir(), '.cache', 'ms-playwright')].filter(Boolean));
  const local = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (found || !process.env.LOCALAPPDATA || !existsSync(local)) return found;
  return readdirSync(local)
    .filter((name) => name.startsWith('chromium_headless_shell-'))
    .map((build) => join(local, build, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'))
    .find((path) => existsSync(path));
}

/** Un PDF de una página, con lo que se le quiera poner al final de su índice (`/Encrypt …` para uno con contraseña). */
export function pdf(trailer = ''): Buffer {
  const parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>'];
  let text = '%PDF-1.4\n';
  const offsets = parts.map((part, index) => {
    const at = text.length;
    text += `${index + 1} 0 obj${part}endobj\n`;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const start = text.length;
  text += `xref\n0 4\n0000000000 65535 f \n${offsets.join('')}trailer<</Size 4/Root 1 0 R${trailer}>>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(text, 'latin1');
}
