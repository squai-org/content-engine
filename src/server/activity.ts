/**
 * Lo que hace el coordinador mientras responde, para que la persona lo vea en el hilo: los pasos que da con las herramientas
 * de la app, lo que dice entre uno y otro y la respuesta a medida que la escribe. Todo sale de lo que pasa de verdad: un
 * paso existe porque la herramienta corrió, y ningún avance se calcula. Vive en memoria y al terminar queda con el mensaje.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import type { AgentEvent, Writing } from './agents.ts';
import type { Context } from './context.ts';
import type { Store } from './db.ts';
import { type Activity, type ActivityStep, HELPER_TOOL, type Job, type Network, NETWORK_LABEL } from './domain.ts';
import type { Tool } from './mcp.ts';
import { ownPiece } from './pieces.ts';

/** Lo que se cita de un pedido del agente, como lo que buscó. */
const QUOTE_CHARS = 60;
/** Una nota es una o dos frases; lo que se pase de aquí ya no lo es. */
const NOTE_CHARS = 400;
/** Sin cambios, cada cuánto se avisa igual: mantiene abierta la conexión y nota si la persona se fue. */
const BEAT_MS = 10_000;
/** Lo menos que pasa entre dos avisos: el texto llega más seguido de lo que se alcanza a leer. */
const PACE_MS = 100;
/** Cada cuánto se mira si una respuesta en cola ya empezó. */
const QUEUED_MS = 300;

type Args = Record<string, unknown>;
type Story = {
  /** Lo que se lee mientras corre. */
  doing: string;
  /** Lo que se lee después, con lo que encontró. */
  done(result: Args): string;
  /** Si fue a mirar algo: lo siguiente es leer lo que encontró. */
  looks?: boolean;
};
/** El título de una pieza por el id que usó el agente. */
type Titles = (id: unknown) => string;

const count = (total: unknown, one: string, many: string) => `${Number(total) || 0} ${Number(total) === 1 ? one : many}`;
const text = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const short = (line: string, max: number) => (line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line);
const quote = (value: unknown) => `«${short(text(value), QUOTE_CHARS)}»`;
/** Lo que dijo antes de un paso, en una línea y sin marcas. Con forma de JSON es la respuesta escrita como texto. */
const noteOf = (said: string) => (/^\s*(\{|```)/.test(said) ? '' : short(text(said.replace(/\*\*|`/g, '')), NOTE_CHARS));
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
function day(value: unknown): string {
  const [, month, date] = /^\d{4}-(\d{2})-(\d{2})/.exec(text(value)) ?? [];
  return month ? `${Number(date)} ${MONTHS[Number(month) - 1]}` : '';
}
/** «del 1 dic al 7 dic»; vacío si falta un día. */
function days(from: unknown, to: unknown): string {
  const [first, last] = [day(from), day(to)];
  return first && last ? (first === last ? ` del ${first}` : ` del ${first} al ${last}`) : '';
}
function site(url: unknown): string {
  try {
    return new URL(text(url)).hostname.replace(/^www\./, '');
  } catch {
    return 'un enlace';
  }
}

const fileOf = (path: unknown) => short(text(path).split(/[\\/]/).at(-1) || 'un archivo', QUOTE_CHARS);

const SECTIONS: Record<string, string> = {
  marca: 'la marca', recursos: 'los recursos', skills: 'las skills', memoria: 'la memoria', piezas: 'las piezas', sistema: 'los archivos del sistema',
};

/** Una acción cuyo resultado se ve en su tarjeta: aquí basta con decir que la hizo. */
const acts = (doing: string, done: string, what: string): Story => ({ doing: `${doing} ${what}`, done: () => `${done} ${what}` });
const orders = (what: string) => acts('Encargando', 'Encargó', what);
const prepares = (what: string) => acts('Preparando', 'Preparó', what);

/** Cada herramienta contada como la leería la persona, sin nombres técnicos ni ids. Una herramienta nueva suma aquí la suya. */
const STORIES: Record<string, (args: Args, title: Titles) => Story> = {
  buscar({ texto, seccion }) {
    const where = SECTIONS[text(seccion)] ?? 'los materiales';
    const what = text(texto) ? `${quote(texto)} en ${where}` : '';
    return {
      doing: what ? `Buscando ${what}` : `Revisando ${where}`,
      done: ({ total }) => `${what ? `Buscó ${what}` : `Revisó ${where}`}${total === undefined ? '' : `: ${count(total, 'resultado', 'resultados')}`}`,
      looks: true,
    };
  },
  abrir: ({ id }, title) => ({
    doing: text(id).startsWith('piezas:') ? `Abriendo ${title(id)}` : 'Abriendo un material',
    done: ({ titulo }) => `Leyó ${text(titulo) ? quote(titulo) : 'un material'}`,
    looks: true,
  }),
  leer_mensajes: ({ texto }) => ({
    doing: text(texto) ? `Buscando ${quote(texto)} en el hilo` : 'Leyendo mensajes anteriores',
    done: () => (text(texto) ? `Buscó ${quote(texto)} en el hilo` : 'Leyó mensajes anteriores'),
    looks: true,
  }),
  leer_trabajo: ({ pieza }, title) => ({
    doing: `Leyendo el trabajo de ${title(pieza)}`,
    done: () => `Leyó el trabajo de ${title(pieza)}`,
    looks: true,
  }),
  abrir_adjunto: () => ({
    doing: 'Abriendo un adjunto del hilo',
    done: ({ nombre }) => `Leyó ${text(nombre) ? quote(nombre) : 'un adjunto del hilo'}`,
    looks: true,
  }),
  ver_agenda: ({ desde, hasta }) => ({
    doing: `Revisando la agenda${days(desde, hasta)}`,
    done: ({ piezas }) => `Revisó la agenda${days(desde, hasta)}${Array.isArray(piezas) ? `: ${count(piezas.length, 'pieza con fecha', 'piezas con fecha')}` : ''}`,
    looks: true,
  }),
  consultar_resultados: () => ({
    doing: 'Consultando las métricas',
    done: ({ periodo }) => `Consultó las métricas${days((periodo as Args | undefined)?.desde, (periodo as Args | undefined)?.hasta)}`,
    looks: true,
  }),
  abrir_enlace: ({ url }) => ({
    doing: `Abriendo ${site(url)}`,
    done: ({ titulo }) => `Leyó ${text(titulo) ? quote(titulo) : site(url)}`,
    looks: true,
  }),
  entregar_archivo: ({ nombre }) => acts('Entregando', 'Entregó', fileOf(nombre)),
  editar_youtube: () => orders('la edición para YouTube'),
  encargar_idea: () => orders('una idea'),
  encargar_texto: () => orders('un texto para LinkedIn'),
  encargar_investigacion: () => orders('una investigación'),
  encargar_resumen_de_video: () => orders('un resumen del video'),
  encargar_ficha_de_produccion: () => orders('una ficha de producción'),
  encargar_plan: () => orders('un plan de contenido'),
  encargar_a_especialista: ({ especialista }) => orders(`un trabajo a ${text(especialista) ? quote(especialista) : 'un especialista'}`),
  corregir_texto: ({ pieza }, title) => orders(`otra versión del texto de ${title(pieza)}`),
  retomar_encargo: () => acts('Retomando', 'Retomó', 'un encargo'),
  crear_piezas: ({ ideas }) => acts('Creando', 'Creó', count(Array.isArray(ideas) ? ideas.length : 0, 'pieza', 'piezas')),
  proponer_produccion: ({ pieza }, title) => prepares(`la producción de ${title(pieza)}`),
  mostrar_preproduccion: ({ pieza }, title) => acts('Buscando', 'Mostró', `la preproducción de ${title(pieza)}`),
  proponer_voz: ({ pieza }, title) => prepares(`la voz en off de ${title(pieza)}`),
  proponer_grabacion: ({ pieza, formato }, title) =>
    prepares(pieza ? `tu grabación para ${title(pieza)}` : formato === 'story' ? 'una story grabada' : 'un reel grabado'),
  proponer_story_de_foto: () => prepares('una story con tu foto'),
  proponer_rutina: ({ rutina }) => prepares(text(rutina) ? 'el cambio de una rutina' : 'una rutina'),
  proponer_estado_de_rutina: ({ estado }) => prepares(estado === 'activa' ? 'la vuelta de una rutina' : 'la pausa de una rutina'),
  proponer_publicacion: ({ pieza }, title) => prepares(`la publicación de ${title(pieza)}`),
  preparar_archivo: ({ pieza }, title) => prepares(text(pieza) ? title(pieza) : 'tu archivo para publicarlo'),
  mirar_video: ({ pieza, adjunto }, title) => {
    const what = text(adjunto) ? 'tu video' : title(pieza);
    return { doing: `Mirando ${what}`, done: () => `Miró ${what}`, looks: true };
  },
  proponer_version_de_video: ({ pieza }, title) => prepares(`otra versión del video de ${title(pieza)}`),
  proponer_ajuste: ({ pieza }, title) => prepares(`un ajuste en ${title(pieza)}`),
  proponer_cambio: ({ cambios }) => prepares(`un cambio en ${count(new Set(Array.isArray(cambios) ? cambios.map((change: Args) => change?.archivo) : []).size, 'archivo', 'archivos')}`),
  proponer_resolver_pendientes: () => prepares('las referencias por confirmar'),
  proponer_deshacer_memoria: () => prepares('deshacer un orden de la memoria'),
  proponer_aprendizaje: () => prepares('un aprendizaje'),
  proponer_cambio_aprendizaje: () => prepares('un cambio en un aprendizaje'),
  proponer_guia: () => prepares('la guía de marca'),
  proponer_logo: () => prepares('el cambio de logo'),
  proponer_recurso: ({ reemplaza }) => prepares(text(reemplaza) ? 'el cambio de un recurso de la Biblioteca' : 'guardar un recurso en la Biblioteca'),
  proponer_estado_de_recurso: ({ accion }) => prepares(accion === 'retirar' ? 'retirar un recurso de la Biblioteca' : 'recuperar un recurso de la Biblioteca'),
  proponer_sonido: ({ accion }) => prepares(accion === 'borrar' ? 'borrar un sonido' : accion === 'corregir' ? 'los datos de un sonido' : 'guardar un sonido en la Biblioteca'),
  proponer_plantilla: () => prepares('guardar una plantilla'),
  proponer_contexto_de_plantilla: () => prepares('el contexto de una plantilla'),
  proponer_especialista: ({ nombre }) => prepares(text(nombre) ? `el alta del especialista ${quote(nombre)}` : 'el alta de un especialista'),
  proponer_instalar_skill: ({ actualizar }) => prepares(text(actualizar) ? `la actualización de la skill ${quote(actualizar)}` : 'la instalación de una skill'),
  proponer_estado_de_skill: ({ skill }) => prepares(`un cambio en la skill ${quote(skill)}`),
  proponer_alta_perfil: ({ nombre }) => prepares(`el alta de ${text(nombre) ? quote(nombre) : 'un perfil'}`),
  mostrar_conexion: ({ red }) => acts('Revisando', 'Mostró', `la conexión con ${NETWORK_LABEL[red as Network] ?? 'la red'}`),
  proponer_version: ({ pieza }, title) => prepares(`volver a otra versión del texto de ${title(pieza)}`),
  proponer_version_visual: ({ pieza }, title) => prepares(`volver a otra versión de ${title(pieza)}`),
  // Las de Claude Code, en el chat y en los encargos.
  Bash: ({ description }) => {
    const what = text(description) && `: ${short(text(description), QUOTE_CHARS)}`;
    return { doing: `Usando la consola${what}`, done: () => `Usó la consola${what}`, looks: true };
  },
  Read: ({ file_path }) => ({ doing: `Leyendo ${fileOf(file_path)}`, done: () => `Leyó ${fileOf(file_path)}`, looks: true }),
  Write: ({ file_path }) => ({ doing: `Escribiendo ${fileOf(file_path)}`, done: () => `Escribió ${fileOf(file_path)}` }),
  Edit: ({ file_path }) => ({ doing: `Cambiando ${fileOf(file_path)}`, done: () => `Cambió ${fileOf(file_path)}` }),
  Glob: () => ({ doing: 'Buscando en los archivos', done: () => 'Buscó en los archivos', looks: true }),
  Grep: () => ({ doing: 'Buscando en los archivos', done: () => 'Buscó en los archivos', looks: true }),
  Skill: () => ({ doing: 'Consultando una guía', done: () => 'Consultó una guía', looks: true }),
  WebSearch: ({ query }) => ({ doing: `Buscando ${quote(query)} en la web`, done: () => `Buscó ${quote(query)} en la web`, looks: true }),
  WebFetch: ({ url }) => ({ doing: `Leyendo ${site(url)}`, done: () => `Leyó ${site(url)}`, looks: true }),
};
/** Las de quien produce una pieza, con el servidor que las da si no son del CLI. */
const always = (doing: string, done: string, looks = false): (() => Story) => () => ({ doing, done: () => done, looks });
const PRODUCTION_STORIES: Record<string, () => Story> = {
  Read: always('Leyendo los materiales', 'Leyó los materiales', true),
  Glob: always('Buscando en los materiales', 'Buscó en los materiales', true),
  Grep: always('Buscando en los materiales', 'Buscó en los materiales', true),
  Skill: always('Consultando una guía', 'Consultó sus guías', true),
  Write: always('Componiendo la pieza', 'Compuso la pieza'),
  Edit: always('Corrigiendo la composición', 'Corrigió la composición'),
  StructuredOutput: always('Escribiendo el resultado', 'Escribió el resultado'),
  'hyperframes__lint': always('Comprobando la composición', 'Comprobó la composición', true),
  'hyperframes__check': always('Comprobando la composición', 'Comprobó la composición', true),
  'hyperframes__snapshot': always('Mirando cómo quedó', 'Miró cómo quedó', true),
  'hyperframes__audio': always('Revisando el sonido', 'Revisó el sonido', true),
  'laminas__ver': always('Mirando cómo quedó', 'Miró cómo quedó', true),
  'laminas__buscar_foto': always('Buscando una foto', 'Buscó una foto', true),
  'recursos__buscar': always('Buscando en la Biblioteca', 'Buscó en la Biblioteca', true),
  'recursos__consultar': always('Buscando en la Biblioteca', 'Buscó en la Biblioteca', true),
  'recursos__ver': always('Mirando un recurso', 'Miró recursos de la Biblioteca', true),
};
const UNTOLD: Story = { doing: 'Usando una herramienta de la app', done: () => 'Usó una herramienta de la app' };

export const isTold = (tool: string): boolean => Object.hasOwn(STORIES, tool);
const storyOf = (tool: string, args: Args, title: Titles): Story => (isTold(tool) ? STORIES[tool](args, title) : UNTOLD);

const titlesOf = (ctx: Context, profile: string): Titles => (id) => {
  const piece = ownPiece(ctx, profile, text(id).replace(/^piezas:/, ''));
  return piece ? quote(piece.title) : 'una pieza';
};

/** Lo que devolvió una herramienta. Con una imagen al lado, los datos van en su primera parte de texto. */
function fieldsOf(result: unknown): Args {
  if (typeof result !== 'object' || result === null) return {};
  const [first] = Array.isArray((result as Args).content) ? ((result as Args).content as { text?: string }[]) : [];
  if (!first) return result as Args;
  try {
    return JSON.parse(first.text ?? '') as Args;
  } catch {
    return {};
  }
}

export const AFTER_LOOKING = 'Revisando lo que encontró';

export type Tracker = {
  /** Las mismas herramientas; cada llamada queda como un paso. */
  watch(tools: Tool[]): Tool[];
  /** Lo que hace con las herramientas de Claude Code, que no pasan por la app. */
  follow(event: AgentEvent): void;
  /** Otro intento con el proveedor: lo escrito se descarta y lo que ya se hizo se queda. */
  restart(): void;
  write(writing: Writing): void;
  view(): Activity;
  /** Espera a que haya algo después de `seen`; devuelve por dónde va. */
  after(seen: number, wait: number, signal?: AbortSignal): Promise<number>;
  /** Lo que queda con el mensaje. Si no llegó a responder, también en qué quedó. */
  end(answered: boolean): Activity;
  close(): void;
};

const trackers = new WeakMap<Store, Map<number, Tracker>>();
const trackersOf = ({ store }: Context) => trackers.get(store) ?? trackers.set(store, new Map()).get(store)!;

/** Sigue la respuesta de un mensaje. `answerOf` saca el texto para la persona de la respuesta a medias. */
export function track(ctx: Context, profile: string, message: number, answerOf: (json: string) => string): Tracker {
  const title = titlesOf(ctx, profile);
  const started = performance.now();
  const steps: (ActivityStep & Pick<Story, 'looks'>)[] = [];
  /** Lo que ha dicho desde el último paso. Se cuenta solo si da otro: sin él, es la respuesta o su despedida. */
  const said = new Map<number, string>();
  /** Hasta qué bloque se contó: lo que llegue tarde de uno ya contado no se repite. */
  let told = -1;
  let answer: string | null = null;
  let version = 0;
  const waiting = new Set<() => void>();
  const changed = () => {
    version += 1;
    for (const wake of [...waiting]) wake();
  };

  function now(): string {
    const running = steps.findLast(({ status }) => status === 'en-curso');
    if (running) return running.text;
    if (answer !== null) return 'Escribiendo la respuesta';
    const last = steps.at(-1);
    return last ? (last.looks ? AFTER_LOOKING : 'Preparando la respuesta') : 'Leyendo tu mensaje';
  }

  const seconds = () => Math.round((performance.now() - started) / 1000);
  const shown = ({ id, text, status }: ActivityStep): ActivityStep => ({ id, text, status });

  /** Empieza un paso, con lo que dijo antes de darlo. */
  function begin({ doing, looks }: Story): (typeof steps)[number] {
    for (const note of [...said.values()].map(noteOf)) if (note) steps.push({ id: steps.length + 1, text: note, status: 'nota' });
    told = Math.max(told, ...said.keys());
    said.clear();
    const step: (typeof steps)[number] = { id: steps.length + 1, text: doing, status: 'en-curso', looks };
    steps.push(step);
    changed();
    return step;
  }
  const end = (step: ActivityStep, story: Story, result: Args | null) =>
    Object.assign(step, result ? { text: story.done(result), status: 'hecho' } : { text: `${story.doing}: no se pudo`, status: 'fallido' });
  /** Los pasos de Claude Code que todavía no terminan, por el id de su llamada. */
  const calls = new Map<string, { step: ActivityStep; story: Story }>();

  const tracker: Tracker = {
    watch: (tools) =>
      tools.map((tool) => ({
        ...tool,
        async run(args) {
          const story = storyOf(tool.name, args, title);
          const step = begin(story);
          try {
            const result = await tool.run(args);
            end(step, story, fieldsOf(result));
            return result;
          } catch (error) {
            end(step, story, null);
            throw error;
          } finally {
            changed();
          }
        },
      })),
    follow({ kind, name, body, call = '', helper }) {
      if (helper) return;
      if (kind === 'tool' && isTold(name)) {
        const story = storyOf(name, argsOf(body), title);
        calls.set(call, { step: begin(story), story });
      }
      const open = kind === 'tool_result' && calls.get(call);
      if (!open) return;
      calls.delete(call);
      end(open.step, open.story, name === 'error' ? null : {});
      changed();
    },
    restart() {
      said.clear();
      told = -1;
      answer = null;
      changed();
    },
    write({ kind, block, text }) {
      if (kind === 'nota') {
        if (block > told) said.set(block, text);
        return;
      }
      answer = answerOf(text);
      changed();
    },
    view: () => ({ now: now(), steps: steps.map(shown), text: answer ?? '', seconds: seconds() }),
    after: (seen, wait, signal) =>
      new Promise((done) => {
        const finish = () => {
          clearTimeout(timer);
          waiting.delete(finish);
          signal?.removeEventListener('abort', finish);
          done(version);
        };
        const timer = setTimeout(finish, wait);
        waiting.add(finish);
        signal?.addEventListener('abort', finish, { once: true });
        if (version > seen || signal?.aborted) finish();
      }),
    end: (answered) => ({
      now: answered ? null : now(),
      steps: steps.filter(({ status }) => status !== 'en-curso').map(shown),
      text: '',
      seconds: seconds(),
    }),
    close() {
      if (trackersOf(ctx).get(message) === tracker) trackersOf(ctx).delete(message);
      changed();
    },
  };
  trackersOf(ctx).set(message, tracker);
  return tracker;
}

/** Cómo va la respuesta de un mensaje que la espera. */
export const current = (ctx: Context, message: number): Activity =>
  trackersOf(ctx).get(message)?.view() ?? { now: 'En cola para responder', steps: [], text: '', seconds: 0 };

/** Al cortar `signal` deja de esperar, sin fallar. */
const pause = (ms: number, signal: AbortSignal) => sleep(ms, undefined, { signal }).catch(() => undefined);

/** Cada cambio de la respuesta mientras el mensaje la espera. Termina cuando ya no la espera o se corta `signal`. */
export async function* follow(ctx: Context, message: number, signal: AbortSignal): AsyncGenerator<Activity> {
  let seen = -1;
  while (!signal.aborted && ctx.store.conversations.jobOf(message)) {
    const tracker = trackersOf(ctx).get(message);
    if (tracker) seen = await tracker.after(seen, BEAT_MS, signal);
    else seen = -1;
    if (signal.aborted || !ctx.store.conversations.jobOf(message)) return;
    yield current(ctx, message);
    await pause(tracker ? PACE_MS : QUEUED_MS, signal);
  }
}

function argsOf(body: string): Args {
  try {
    return JSON.parse(body) as Args;
  } catch {
    return {};
  }
}

/** Cómo se llama en la app a quien se le pide ayuda. */
const HELPERS: Record<string, string> = { critico: 'Crítico', 'critico-copy': 'Crítico del texto', foto: 'Búsqueda de foto' };

/** A quién se le pidió ayuda y qué se le pidió. */
export function helpOf(body: string): { title: string; brief: string } {
  const { subagent_type, prompt } = argsOf(body);
  const name = text(subagent_type) || 'ayudante';
  const plain = name.replace(/[-_]+/g, ' ');
  return { title: Object.hasOwn(HELPERS, name) ? HELPERS[name] : plain.charAt(0).toUpperCase() + plain.slice(1), brief: text(prompt) };
}

/** Lo que hizo quien ayuda va en su propia fila: aquí solo se dice que se le espera. */
const awaiting = (body: string) => `Esperando a que termine «${helpOf(body).title}»`;

/** Cómo se cuenta una herramienta que registró una ejecución; null si no tiene frase. `done` recibe lo que contestó. */
export function toolStory(ctx: Context, profile: string, name: string, body: string): { doing: string; done(result: unknown): string; looks: boolean } | null {
  if (name === HELPER_TOOL) return { doing: awaiting(body), done: () => '', looks: true };
  const called = name.replace(/^mcp__/, '');
  const production = Object.hasOwn(PRODUCTION_STORIES, called) ? PRODUCTION_STORIES[called]() : null;
  const tool = called.replace(/^\w+?__/, '');
  const story = production ?? (isTold(tool) ? storyOf(tool, argsOf(body), titlesOf(ctx, profile)) : null);
  return story && { doing: story.doing, looks: story.looks ?? false, done: (result) => story.done(typeof result === 'string' ? argsOf(result) : fieldsOf(result)) };
}

/** Qué hace ahora quien recibió un encargo, según lo último que registró su ejecución. */
export function assignmentNow(ctx: Context, profile: string, job: Job): string {
  const last = ctx.store.lastToolEvent(job.id);
  const source = ctx.store.research.reading(job.id);
  if (source) return `Leyendo ${new URL(source).hostname}`;
  if (!last) return 'Leyendo el encargo';
  if (last.kind === 'tool_result') return AFTER_LOOKING;
  if (last.name === HELPER_TOOL) return awaiting(last.body);
  const name = last.name.replace(/^.* · /, '').replace(/^mcp__\w+?__/, '');
  if (name === 'StructuredOutput') return 'Escribiendo el resultado';
  return storyOf(name, argsOf(last.body), titlesOf(ctx, profile)).doing;
}
