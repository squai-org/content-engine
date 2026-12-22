import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import type { Executor } from '../src/server/agents.ts';
import { ENGINE_CAPABILITIES } from '../src/server/capacidades.ts';
import type { CatalogSource } from '../src/server/catalogo.ts';
import type { Context } from '../src/server/context.ts';
import { pieceSelection } from '../src/server/seleccion.ts';
import { createApp } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createStore, type ItemSeed, type Store } from '../src/server/db.ts';
import {
  type BeatRole,
  type CapabilityAdapter,
  carriesMusic,
  type Channel,
  captionRules,
  guionRules,
  InputError,
  type SoundSource,
  type Insights,
  isConnected,
  type Item,
  SISTEMA_DE_DISENO,
  SISTEMA_DE_VIDEO,
  designRules,
  SQUAI,
} from '../src/server/domain.ts';
import { readValues } from '../src/server/valores.ts';
import { ChannelDisconnected, type NetworkClient, type PublishRequest } from '../src/server/networks.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import { createLogger } from '../src/server/logger.ts';
import { createMonitor } from '../src/server/monitor.ts';
import { findHeadlessShell } from '../src/server/engines.ts';
import type { Composer, CompositionJob, MediaTools, Photos, RenderJob } from '../src/server/render.ts';
import { type FolderRender, RenderFailure } from '../src/server/composicion.ts';
import { createWorkspace, type Versioning } from '../src/server/workspace.ts';
import { createContext } from '../src/server/wiring.ts';

export const oldFrame = readFileSync('src/server/initial/reel-marco.html', 'utf8')
  .replace('<!-- logo -->', readFileSync('src/server/initial/logo-squai.html', 'utf8').trim())
  .replace('<!-- pie -->', '<div id="closing-foot"><span>squai.io</span><span>@heysquai</span></div>');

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
  cta_word: 'LISTA',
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
 * Instagram en memoria. El canal de squai empieza desconectado; `connected` lo conecta o desconecta, y
 * `failure`, `warning` y `stats` se cambian desde el test; `failures[perfil]` hace fallar solo el canal de
 * ese perfil y `revoked` lista los perfiles cuyo token la red rechaza. Guarda lo publicado en `published` y en qué canal en `channels`.
 */
export function fakeInstagram(store: Store, now: () => Date) {
  const state = {
    failure: null as string | null,
    failures: {} as Record<string, string>,
    revoked: [] as string[],
    warning: undefined as string | undefined,
    stats: insights,
    published: [] as PublishRequest[],
    channels: [] as Channel[],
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
    connect: async () => FAKE_ACCOUNT,
    publish: async (channel, publication) => {
      const failure = state.failure ?? state.failures[channel.profile_id];
      if (failure) throw new Error(failure);
      if (state.revoked.includes(channel.profile_id)) throw new ChannelDisconnected('Instagram: token revocado');
      state.published.push(publication);
      state.channels.push(channel);
      return { id: '1', permalink: 'https://instagram.com/p/x', warning: state.warning };
    },
    insights: async () => state.stats,
  };
  return Object.assign(state, network);
}

const DAY_MS = 86400000;

/** La cuenta de LinkedIn que entrega la conexión falsa: su token vence a los 60 días, como los de LinkedIn. */
export const linkedinAccount = (now: Date, expiresAt = now.getTime() + 60 * DAY_MS) => ({
  accountId: 'abc123',
  username: 'Ana Funda',
  avatar: 'https://cdn.test/ana.jpg',
  token: 'li-tok',
  expiresAt,
});

/**
 * LinkedIn en memoria, con la misma forma que el Instagram falso: `failure` y `failures[perfil]` hacen fallar
 * la publicación y `revoked` lista los perfiles cuyo token la red rechaza. El token vencido es el del canal:
 * se guarda con `expiresAt` en el pasado. Guarda lo publicado en `published` y en qué canal en `channels`.
 */
export function fakeLinkedIn(now: () => Date) {
  const state = {
    failure: null as string | null,
    failures: {} as Record<string, string>,
    revoked: [] as string[],
    warning: undefined as string | undefined,
    published: [] as PublishRequest[],
    channels: [] as Channel[],
  };
  const network: NetworkClient = {
    configured: () => false,
    setup: 'Falta la app de LinkedIn.',
    redirectUri: () => '',
    authorizeUrl: () => {
      throw new InputError('Falta la app de LinkedIn.');
    },
    connect: async () => linkedinAccount(now()),
    publish: async (channel, publication) => {
      const failure = state.failure ?? state.failures[channel.profile_id];
      if (failure) throw new Error(failure);
      if (state.revoked.includes(channel.profile_id)) throw new ChannelDisconnected('LinkedIn: token revocado');
      state.published.push(publication);
      state.channels.push(channel);
      const id = `urn:li:share:${state.published.length}`;
      return { id, permalink: `https://www.linkedin.com/feed/update/${id}/`, warning: state.warning };
    },
    insights: async () => {
      throw new Error('LinkedIn no entrega métricas de perfiles personales.');
    },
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

/** Plan mínimo de prueba, ajustado al reloj y la palabra que recibe el animador. */
export function motionComposition(text = 'Hola', duration = 39, word = '', sfx = '') {
  return JSON.stringify([
    { kind: 'chip', text, x: 540, y: 600, from: 0, to: 3 },
    { kind: 'lockup', x: 540, y: 900, from: duration - 3, to: duration, ...(sfx ? { sfx } : {}) },
    ...(word ? [{ kind: 'cta', text: word, x: 540, y: 1290, from: duration - 3, to: duration }] : []),
  ]);
}
export const animation = { composition: motionComposition() };

export const standardVideo = {
  width: 1080, height: 1920, codec: 'h264', profile: 'High', pixelFormat: 'yuv420p', fps: 30,
  bitrate: 25_000_000, audioCodec: 'aac', sampleRate: 48000, audioBitrate: 128000, faststart: true, bytes: 300_000_000,
};

export function setup(
  executor: Executor,
  env: Record<string, string> = {},
  ports: {
    photos?: Photos;
    soundSource?: SoundSource;
    compose?: Composer;
    frames?: MediaTools['frames'];
    voice?: MediaTools['normalizeVoice'];
    transcribe?: MediaTools['transcribe'];
    listen?: MediaTools['listen'];
    catalog?: CatalogSource[];
    capabilities?: readonly CapabilityAdapter[];
  } = {},
) {
  let ctaCount = 0;
  const dataDir = mkdtempSync(join(tmpdir(), 'ce-'));
  const rendered: RenderJob[] = [];
  const compositions: CompositionJob[] = [];
  const sheets: CompositionJob[] = [];
  /** Cada render de la carpeta de un productor, con el HTML de entrada tal como lo entregó. */
  const folderRenders: (FolderRender & { html: string })[] = [];
  let renderFailure: (html: string) => string | null = () => null;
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
  const store = createStore(':memory:', now);
  const instagram = fakeInstagram(store, now);
  const linkedin = fakeLinkedIn(now);
  const output: string[] = [];
  const workspace = fixtureWorkspace(join(dataDir, 'workspace'), { now, keep: config.versionsKept });
  const ctx = createContext({
    now,
    config,
    store,
    workspace,
    catalog: [workspace.catalog, ...(ports.catalog ?? [])],
    capabilities: ports.capabilities ?? ENGINE_CAPABILITIES,
    executor: async (input) => {
      const answer = await executor(input);
      // Un executor que no atiende al animador recibe la composición de muestra: el reel sigue su camino.
      const animated = typeof (answer as { composition?: unknown } | null)?.composition === 'string';
      const properties = (input.schema as { properties?: object }).properties ?? {};
      const looking = 'seen' in properties;
      const seen = typeof (answer as { seen?: unknown } | null)?.seen === 'boolean';
      // El pase visual del reel grabado: sin respuesta propia, vio los frames y no corrige nada.
      if (looking && 'boxes' in properties && 'learning' in properties && !seen) return footageLook;
      // El pase visual del animador: sin respuesta propia, vio los frames y no corrige nada.
      const result = input.agent !== 'animador' ? answer : looking ? (seen ? answer : look) : animated && answer !== animation ? answer : {
        composition: motionComposition(
          'Hola',
          Number(/Guion del reel: ([.\d]+)/.exec(input.prompt)?.[1]),
          /Palabra de CTA: (?!ninguna)(\w+)/.exec(input.prompt)?.[1],
          /Elige efectos sfx: ([\w-]+)/.exec(input.prompt)?.[1],
        ),
      };
      // Cada producción trae una palabra de CTA distinta: la regla no admite repetirlas entre piezas.
      const word = (result as { cta_word?: string } | null)?.cta_word;
      return word === proposal.cta_word ? { ...(result as object), cta_word: `${word}${++ctaCount}` } : result;
    },
    renderer: async (jobs) => {
      rendered.push(...jobs);
    },
    // Por defecto el render sale bien: un frame clave por beat, donde el puerto los dejaría.
    compose: async (job) => {
      (job.scenes ? sheets : compositions).push(job);
      return ports.compose ? ports.compose(job) : { frames: job.frames };
    },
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
    media: {
      inspectVideo: async () => standardVideo,
      frameRate: async () => '30/1',
      normalize: async () => 20,
      // La voz en off normalizada dura lo que su transcripción, más un respiro al final.
      normalizeVoice: ports.voice ?? (async () => 16),
      transcribe: ports.transcribe ?? (async () => transcript),
      listen: ports.listen ?? (async () => 'Nivel RMS del audio del MP4 por tramos de 0.5 s:\n0.0 s: -24 dB\n0.5 s: -18 dB'),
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
  const failRender = (decide: (html: string) => string | null) => {
    renderFailure = decide;
  };
  return { ctx, clock, output, rendered, published: instagram.published, compositions, sheets, instagram, linkedin, folderRenders, failRender };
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

/** La persona sube un tema desde la tarjeta de la pieza en preproducción, lo marca como su música y aprueba. */
export async function approveWithMusic(ctx: Context, id: string): Promise<Item> {
  const uploaded = await lifecycle.uploadMusic(ctx, id, 'Tema.mp3', new Response(MP3).body as ReadableStream);
  lifecycle.chooseMusic(ctx, id, uploaded.music_options[uploaded.music_options.length - 1]);
  return lifecycle.approve(ctx, id);
}

/**
 * Corre la cola sobre una pieza nueva y, si queda en preproducción esperando música, la persona elige un tema,
 * aprueba y la cola produce: el camino real de un reel hasta su primera versión.
 */
export async function produceNew(ctx: Context, id: string): Promise<Item> {
  await ctx.queue.work();
  const item = ctx.store.getItem(id) as Item;
  if (item.status !== 'preproduccion' || !item.spec || !carriesMusic(item)) return item;
  if (pieceSelection(ctx, item).on('musica')) await approveWithMusic(ctx, id);
  else lifecycle.approve(ctx, id);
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

/** Un texto de `count` palabras: "p1 p2 p3…"; con `[[ ]]` alrededor de la última si `mark`. */
export function words(count: number, mark = false): string {
  const list = Array.from({ length: count }, (_, index) => `p${index + 1}`);
  if (mark) list[count - 1] = `[[${list[count - 1]}]]`;
  return list.join(' ');
}

const beat = (role: BeatRole, count: number, extra: Record<string, unknown> = {}) => ({
  role,
  text: words(count, role === 'definicion'),
  visual: `Intención visual de ${role}.`,
  characters: [] as string[],
  cta: '',
  ...extra,
});
const cierre = beat('cierre', 5, { cta: 'Escribe AGENTE por mensaje' });

/**
 * Guiones válidos de cada variante. El concepto dura 39 s: gancho 4,3 + 1 (personaje), tensión 5,
 * definición 5, mecanismo 5 + 1, ejemplo 5, remate 5 y cierre 7,7 (5 palabras, 4 de CTA y la palabra).
 */
export const guiones = {
  concepto: {
    variant: 'concepto',
    beats: [
      beat('gancho', 5, { characters: ['peep-bust-2'] }),
      beat('tension', 6),
      beat('definicion', 6),
      beat('mecanismo', 6),
      beat('ejemplo', 6),
      beat('remate', 6),
      cierre,
    ],
  },
  'mito-verdad': {
    variant: 'mito-verdad',
    beats: [
      beat('gancho', 5),
      beat('mito', 6, { characters: ['peep-bust-2'] }),
      beat('verdad', 6),
      beat('verdad', 6),
      beat('ejemplo', 6),
      beat('remate', 6),
      cierre,
    ],
  },
  'antes-despues': {
    variant: 'antes-despues',
    beats: [
      beat('gancho', 5),
      beat('antes', 6, { characters: ['peep-bust-2'] }),
      beat('antes', 6),
      beat('despues', 6),
      beat('despues', 6),
      beat('remate', 6),
      cierre,
    ],
  },
};

/** La propuesta de un reel animado: el guion en lugar de las láminas. */
/** Las reglas del guion del sistema de video del workspace de ejemplo, para lo que no pasa por una ejecución. */
export function fixtureGuionRules() {
  const path = 'tests/fixtures/workspace/bases/sistema-de-video.md';
  return guionRules(readValues(SISTEMA_DE_VIDEO, path, readFileSync(resolve(path), 'utf8')));
}

/** Las reglas de líneas de los subtítulos del sistema de video del workspace de ejemplo. */
export function fixtureCaptionRules() {
  const path = 'tests/fixtures/workspace/bases/sistema-de-video.md';
  return captionRules(readValues(SISTEMA_DE_VIDEO, path, readFileSync(resolve(path), 'utf8')));
}

/** Las reglas de copy y láminas del sistema de diseño del workspace de ejemplo, para lo que no pasa por una ejecución. */
export function fixtureDesignRules() {
  const path = 'tests/fixtures/workspace/bases/sistema-de-diseno.md';
  return designRules(readValues(SISTEMA_DE_DISENO, path, readFileSync(resolve(path), 'utf8')));
}

export const reelProposal = {
  copies: proposal.copies,
  cta_word: proposal.cta_word,
  template: 'componentes.html',
  rules: [],
  guion: guiones.concepto,
};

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
