import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { type Context as Request, Hono } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { bodyLimit } from 'hono/body-limit';
import { requestId } from 'hono/request-id';
import * as automations from './automations.ts';
import * as brand from './brand.ts';
import { carouselSource, changeCarousel } from './carousel-source.ts';
import { catalog, catalogExample } from './catalogo.ts';
import { catalogOptions, parsePreferences, profileSelection } from './seleccion.ts';
import * as channels from './channels.ts';
import * as credentials from './credentials.ts';
import type { Context } from './context.ts';
import { revertWorkspaceUpdate } from './workspace-updates.ts';
import type { ItemPatch } from './db.ts';
import {
  ACTIONS,
  type Action,
  type AppStatus,
  diffLines,
  InputError,
  inTaxonomy,
  formatsFor,
  type MaterialNeed,
  isFormat,
  isStoryMaterial,
  isStatus,
  isTime,
  type Item,
  type ItemView,
  LOG_LEVELS,
  NETWORK_LABEL,
  type LogQuery,
  isPieceAction,
  inGrid,
  isNetwork,
  isRegenerationTarget,
  normalizeAnnotations,
  normalizeNewItem,
  performanceOf,
  type Planning,
  PLANNING_NUMBERS,
  type Publication,
  SKILL_CATEGORIES,
  SQUAI,
  weekStart,
} from './domain.ts';
import * as learnings from './learnings.ts';
import * as lifecycle from './lifecycle.ts';
import * as profiles from './profiles.ts';
import * as sounds from './sounds.ts';
import * as templateChat from './template-chat.ts';
import * as skills from './skill-editor.ts';
import * as visualTemplates from './visual-templates.ts';
import * as aiTests from './pruebas-ia.ts';
import { AUDIO_EXTENSIONS, AUDIO_MIME, BACKDROP_EXTENSIONS, mediaFolder } from './media.ts';
import { nextSlot } from './pipeline.ts';
import { preview, previewAnimation, renderSample, sampleTemplate } from './rendering.ts';
import { validateResources } from './resources.ts';
import { EFFECTS_DIR, isKind, type Kind, MANIFEST } from './workspace.ts';

const COOKIE = 'ce_session';
const STATE_COOKIE = 'ce_oauth';
const STATE_SECONDS = 600;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const UPLOAD_EXTENSIONS = ['.jpg', '.jpeg', '.mp4', '.mov'];
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  ...AUDIO_MIME,
};
const TEXT_FIELDS = [
  'title',
  'message',
  'pillar',
  'service',
  'funnel',
  'cta',
  'cta_word',
  'keep_visible',
] as const;
const FOOTAGE_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.webm'];

/** Las correcciones de la preproducción que trae el cuerpo: guion, láminas y texto de cada beat. Null si no tienen forma. */
function preproductionEdit(body: Record<string, unknown>): lifecycle.PreproductionEdit | null {
  const edit: lifecycle.PreproductionEdit = {};
  const text = (value: unknown) => typeof value === 'string';
  if (body.script !== undefined) {
    if (!text(body.script)) return null;
    edit.script = body.script as string;
  }
  if (body.slides !== undefined) {
    const slides = body.slides;
    const valid = Array.isArray(slides) && slides.every((slide) => slide && typeof slide === 'object' && ['kicker', 'title', 'body'].every((key) => text(slide[key])));
    if (!valid) return null;
    edit.slides = (slides as Record<string, string>[]).map(({ kicker, title, body: content }) => ({ kicker, title, body: content }));
  }
  if (body.beats !== undefined) {
    if (!Array.isArray(body.beats) || !body.beats.every(text)) return null;
    edit.beats = body.beats as string[];
  }
  return edit;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function sendFile(c: Request, root: string, relative: string): Response | null {
  const base = resolve(root);
  const path = resolve(base, normalize(relative).replace(/^([/\\])+/, ''));
  if (!path.startsWith(base) || !existsSync(path) || !statSync(path).isFile()) return null;
  const type = TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
  const content = readFileSync(path);
  const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '');
  if (!range || (!range[1] && !range[2])) {
    return c.body(content, 200, { 'Content-Type': type, 'Accept-Ranges': 'bytes' });
  }
  const size = content.length;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    return c.body(null, 416, { 'Content-Range': `bytes */${size}` });
  }
  return c.body(content.subarray(start, end + 1), 206, {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Content-Range': `bytes ${start}-${end}/${size}`,
  });
}

export function createApp(ctx: Context): Hono {
  const { config, store, workspace } = ctx;
  const media = mediaFolder(config);
  const app = new Hono();
  const secure = config.publicUrl.startsWith('https://');

  app.use(requestId());

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof lifecycle.LifecycleError) return c.json({ error: error.message }, error.code);
    if (error instanceof learnings.LearningError) return c.json({ error: error.message, ...error.details }, error.code);
    if (error instanceof InputError) return c.json({ error: error.message }, error.code);
    if (error instanceof SyntaxError) return c.json({ error: error.message }, 400);
    const route = `${c.req.method} ${c.req.path}`;
    ctx.log.error('http.error', `${route}: ${error.message}`, {
      request_id: c.get('requestId'),
      details: { route, stack: error.stack },
    });
    return c.json({ error: error.message }, 500);
  });

  app.get('/api/health', (c) => c.json({ ok: true, busy: ctx.queue.busy() }));

  app.post('/api/login', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { password?: string };
    await new Promise((done) => setTimeout(done, 300));
    if (!timingSafeEqual(digest(body.password ?? ''), digest(config.adminPassword))) {
      return c.json({ error: 'Contraseña incorrecta.' }, 401);
    }
    await setSignedCookie(c, COOKIE, 'admin', config.sessionSecret, {
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      path: '/',
      maxAge: SESSION_SECONDS,
    });
    return c.json({ ok: true });
  });

  app.post('/api/logout', (c) => {
    deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.use('/api/*', async (c, next) => {
    const session = await getSignedCookie(c, config.sessionSecret, COOKIE);
    if (session !== 'admin') return c.json({ error: 'No autorizado.' }, 401);
    await next();
  });

  app.get('/api/status', (c) =>
    c.json({
      instagram: Boolean(channels.squaiInstagram(ctx)),
      timezone: config.timezone,
      taxonomy: workspace.taxonomy(),
      planning: store.getPlanning(),
      paused: ctx.monitor.pausedReason(),
    } satisfies AppStatus),
  );

  /** El perfil con ese id, o 404 si no existe: el único 404 de perfil de la API. */
  function existing(id: string) {
    const profile = store.getProfile(id);
    if (!profile) throw new InputError('No existe ese perfil.', 404);
    return profile;
  }

  /** El perfil de la ruta. */
  const profileOf = (c: Request) => existing(c.req.param('id') ?? '');

  async function savePlanning(c: Request, profile: string) {
    const body = (await c.req.json()) as Record<string, unknown>;
    const saved = store.getPlanning(profile);
    // Los números que no vienen quedan como estaban; los que vienen son enteros mayores que 0.
    const numbers = Object.fromEntries(
      PLANNING_NUMBERS.map((key) => {
        if (body[key] === undefined) return [key, saved[key]];
        const value = Number(body[key]);
        if (!Number.isInteger(value) || value < 1) throw new InputError(`${key} debe ser un entero mayor que 0.`);
        return [key, value];
      }),
    ) as Pick<Planning, (typeof PLANNING_NUMBERS)[number]>;
    const pieces = Math.min(numbers.max_pieces, Math.max(1, Math.round(Number(body.pieces) || 1)));
    const slots = (Array.isArray(body.slots) ? body.slots : [])
      .map((slot: { weekday?: unknown; time?: unknown }) => ({
        weekday: Number(slot.weekday),
        time: String(slot.time ?? ''),
      }))
      .filter((slot) => slot.weekday >= 0 && slot.weekday <= 6 && isTime(slot.time))
      .sort((a, b) => a.weekday - b.weekday || a.time.localeCompare(b.time));
    store.setPlanning(profile, { pieces, slots, ...numbers });
    return c.json(store.getPlanning(profile));
  }

  async function saveTaxonomy(c: Request, profile = SQUAI) {
    const body = (await c.req.json()) as Record<string, unknown>;
    const clean = (value: unknown) =>
      Array.isArray(value) ? value.map((entry) => String(entry).trim()).filter(Boolean) : [];
    const ctas = clean(body.ctas);
    // Si un cliente anterior omite las marcas, conserva solo las que el perfil ya eligió.
    const ctasWithWord = Array.isArray(body.ctasWithWord)
      ? clean(body.ctasWithWord)
      : workspace.taxonomy(profile).ctasWithWord ?? [];
    const taxonomy = {
      pillars: clean(body.pillars),
      services: clean(body.services),
      funnel: clean(body.funnel),
      ctas,
      ...(ctas.length > 0 && { ctasWithWord }),
      hooks: clean(body.hooks),
      situations: clean(body.situations),
    };
    return c.json(workspace.setTaxonomy(taxonomy, 'archivos', profile));
  }

  // Las rutas sin perfil son las de squai.
  app.put('/api/planning', (c) => savePlanning(c, SQUAI.id));
  app.put('/api/taxonomy', (c) => saveTaxonomy(c));
  app.get('/api/profiles/:id/planning', (c) => c.json(store.getPlanning(profileOf(c).id)));
  app.put('/api/profiles/:id/planning', (c) => savePlanning(c, profileOf(c).id));
  app.get('/api/profiles/:id/taxonomy', (c) => c.json(workspace.taxonomy(profileOf(c))));
  /** Las pruebas con IA de las plantillas del perfil: apagadas hasta que la persona las activa. */
  app.get('/api/profiles/:id/ai-tests', (c) => c.json({ enabled: store.getAiTests(profileOf(c).id) }));
  app.put('/api/profiles/:id/ai-tests', async (c) =>
    c.json(aiTests.setEnabled(ctx, profileOf(c).id, ((await c.req.json()) as { enabled?: unknown }).enabled)),
  );
  // Las preferencias de skills de video del perfil, por formato y por red: valen para sus piezas futuras.
  app.get('/api/profiles/:id/skills', (c) => c.json(store.getSkillPreferences(profileOf(c).id)));
  app.put('/api/profiles/:id/skills', async (c) => {
    const profile = profileOf(c).id;
    const preferences = parsePreferences(catalogOptions(ctx), await c.req.json().catch(() => null));
    if (typeof preferences === 'string') return c.json({ error: preferences }, 400);
    store.setSkillPreferences(profile, preferences);
    return c.json(store.getSkillPreferences(profile));
  });
  app.put('/api/profiles/:id/taxonomy', (c) => saveTaxonomy(c, profileOf(c)));

  app.get('/api/slots/next', (c) => {
    const taken = store
      .listItems()
      .filter((item) => item.scheduled_at && item.id !== c.req.query('except'))
      .map((item) => item.scheduled_at as string);
    return c.json({ at: nextSlot(store.getPlanning().slots, taken, ctx.now(), config.timezone) });
  });

  app.get('/api/server', (c) => c.json(ctx.monitor.snapshot()));

  app.get('/api/logs', (c) => {
    const { level, q, item, job, from, to, limit } = c.req.query();
    const query: LogQuery = { q, item, job, limit: limit ? Number(limit) : undefined };
    if (level) {
      if (!(LOG_LEVELS as readonly string[]).includes(level)) throw new InputError('Nivel inválido.');
      query.level = level as LogQuery['level'];
    }
    for (const [key, value] of [['from', from], ['to', to]] as const) {
      if (!value) continue;
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) throw new InputError('Fecha inválida.');
      query[key] = date.toISOString();
    }
    return c.json(ctx.store.listLogs(query));
  });

  app.get('/api/insights', async (c) => {
    const channel = channels.squaiInstagram(ctx);
    if (!channel) return c.json({ error: 'Conecta Instagram para ver la analítica.' }, 409);
    const insights = await channels.insights(ctx, channel, c.req.query('refresh') === '1');
    const performance = performanceOf(store.listItems(), store.listPermalinks(), insights.media, ctx.now(), store.getPlanning(SQUAI.id));
    return c.json({ ...insights, performance });
  });

  /** Los templates del perfil de `?profile=` (squai si no viene). */
  app.get('/api/templates', (c) => {
    const files = workspace.profile(existing(c.req.query('profile') ?? SQUAI.id).id);
    const carousels = files.templatesFor({ format: 'carrusel' }).map(entry => entry.name);
    const designs = new Set([...files.templatesFor({ format: 'post' }).map(entry => entry.name), ...carousels]);
    return c.json({ missing: files.missingTemplates(), designs: [...designs].sort(), carousels });
  });

  /** Con qué se renderiza la vista previa o la muestra de un template del perfil: sus tokens. */
  // La vista previa de una plantilla de video usa los valores de las skills que el perfil fija para el reel.
  const enginesOf = (profile: unknown) => {
    const id = existing(typeof profile === 'string' ? profile : SQUAI.id).id;
    const files = workspace.profile(id);
    return { ...ctx, workspace: files, videoSelection: () => profileSelection(ctx, id, 'reel') };
  };

  app.post('/api/templates/preview', async (c) => {
    const body = (await c.req.json()) as { content?: string; service?: string; profile?: unknown };
    const result = preview(enginesOf(body.profile), body.content ?? '', body.service ?? '');
    if (!result) {
      return c.json(
        { error: 'Al template le faltan las etiquetas meta "size" y "formats".' },
        400,
      );
    }
    return c.json(result);
  });

  /** Las plantillas visuales del perfil de `?profile=` (squai si no viene): borrador, versión activa e historial. */
  const templateProfile = (c: Request) => existing(c.req.query('profile') ?? SQUAI.id).id;
  app.get('/api/carousels/:name', (c) => c.json(carouselSource(ctx, templateProfile(c), c.req.param('name'))));
  app.put('/api/carousels/:name/draft', async (c) =>
    c.json(changeCarousel(ctx, templateProfile(c), c.req.param('name'), await c.req.json(), false)));
  app.post('/api/carousels/:name/publish', async (c) =>
    c.json(changeCarousel(ctx, templateProfile(c), c.req.param('name'), await c.req.json(), true)));
  app.get('/api/visual-templates', (c) => c.json(visualTemplates.list(ctx, templateProfile(c))));
  app.post('/api/visual-templates', async (c) => {
    const body = (await c.req.json()) as { name?: unknown; format?: unknown };
    return c.json(visualTemplates.create(ctx, templateProfile(c), body.name, body.format), 201);
  });
  app.post('/api/visual-templates/import', async (c) => {
    const body = (await c.req.json()) as { name?: unknown; template?: unknown; scan?: unknown };
    return c.json(visualTemplates.importHtml(ctx, templateProfile(c), body.name, body.template, body.scan), 201);
  });
  app.get('/api/visual-templates/:name', (c) => c.json(visualTemplates.state(ctx, templateProfile(c), c.req.param('name'))));
  /** Llena el documento del editor con muestra, textos cortos, extensos, vacíos o una pieza del perfil, sin guardar nada. */
  app.post('/api/visual-templates/:name/preview', async (c) =>
    c.json(visualTemplates.preview(ctx, templateProfile(c), c.req.param('name'), (await c.req.json()) as Record<string, unknown>)),
  );
  app.post('/api/visual-templates/:name/draft', async (c) => {
    const body = (await c.req.json()) as { revision?: unknown; operations?: unknown };
    return c.json(visualTemplates.edit(ctx, templateProfile(c), c.req.param('name'), body.revision, body.operations));
  });
  app.post('/api/visual-templates/:name/publish', async (c) => {
    const body = (await c.req.json()) as { revision?: unknown };
    return c.json(visualTemplates.publish(ctx, templateProfile(c), c.req.param('name'), body.revision));
  });
  app.post('/api/visual-templates/:name/restore', async (c) => {
    const body = (await c.req.json()) as { revision?: unknown; version?: unknown };
    return c.json(visualTemplates.restore(ctx, templateProfile(c), c.req.param('name'), body.revision, body.version));
  });
  /** El chat de la plantilla: conversaciones que se reanudan, turnos de Claude y sus propuestas. */
  app.get('/api/visual-templates/:name/chats', (c) => c.json(templateChat.chats(ctx, templateProfile(c), c.req.param('name'))));
  app.post('/api/visual-templates/:name/chats', (c) => c.json(templateChat.startChat(ctx, templateProfile(c), c.req.param('name')), 201));
  app.get('/api/visual-templates/:name/chats/:chat', (c) =>
    c.json(templateChat.conversation(ctx, templateProfile(c), c.req.param('name'), c.req.param('chat'))),
  );
  app.post('/api/visual-templates/:name/chats/:chat/turns', async (c) => {
    const body = (await c.req.json()) as { request?: unknown; revision?: unknown; selection?: unknown };
    return c.json(templateChat.ask(ctx, templateProfile(c), c.req.param('name'), c.req.param('chat'), body), 202);
  });
  app.post('/api/visual-templates/:name/turns/:turn/cancel', (c) =>
    c.json(templateChat.cancel(ctx, templateProfile(c), c.req.param('name'), c.req.param('turn'))),
  );
  app.post('/api/visual-templates/:name/turns/:turn/discard', (c) =>
    c.json(templateChat.discard(ctx, templateProfile(c), c.req.param('name'), c.req.param('turn'))),
  );
  app.post('/api/visual-templates/:name/turns/:turn/apply', async (c) => {
    const body = (await c.req.json()) as { revision?: unknown };
    return c.json(templateChat.apply(ctx, templateProfile(c), c.req.param('name'), c.req.param('turn'), body.revision));
  });

  /** Un ejemplo nuevo de Claude para el diseño del editor: solo si el perfil activó las pruebas con IA. */
  app.post('/api/visual-templates/:name/ai-sample', async (c) =>
    c.json(await aiTests.sample(ctx, templateProfile(c), c.req.param('name'), ((await c.req.json()) as { document?: unknown }).document)),
  );

  app.post('/api/visual-templates/:name/duplicate', async (c) => {
    const body = (await c.req.json()) as { profile?: unknown; name?: unknown };
    const to = existing(typeof body.profile === 'string' ? body.profile : '').id;
    return c.json(visualTemplates.duplicate(ctx, templateProfile(c), c.req.param('name'), to, body.name), 201);
  });

  /** La marca del perfil de `?profile=`: borrador, versiones, referencias y su chat con Claude. */
  app.get('/api/brand', (c) => c.json(brand.state(ctx, templateProfile(c))));
  app.put('/api/brand/draft', async (c) => {
    const body = (await c.req.json()) as { revision?: unknown; document?: unknown };
    return c.json(brand.edit(ctx, templateProfile(c), body.revision, body.document));
  });
  app.post('/api/brand/publish', async (c) => c.json(brand.publish(ctx, templateProfile(c), ((await c.req.json()) as { revision?: unknown }).revision)));
  app.post('/api/brand/restore', async (c) => {
    const body = (await c.req.json()) as { revision?: unknown; version?: unknown };
    return c.json(brand.restore(ctx, templateProfile(c), body.revision, body.version));
  });
  app.post('/api/brand/referencias', bodyLimit({
    maxSize: 50 * 1024 * 1024,
    onError: (c) => c.json({ error: 'La referencia supera los 50 MB.' }, 413),
  }), async (c) => c.json({ name: brand.addReference(ctx, templateProfile(c), c.req.query('name') ?? '', new Uint8Array(await c.req.arrayBuffer())) }, 201));
  app.get('/api/brand/chats', (c) => c.json(brand.chats(ctx, templateProfile(c))));
  app.post('/api/brand/chats', (c) => c.json(brand.startChat(ctx, templateProfile(c)), 201));
  app.get('/api/brand/chats/:chat', (c) => c.json(brand.conversation(ctx, templateProfile(c), c.req.param('chat'))));
  app.post('/api/brand/chats/:chat/turns', async (c) => c.json(brand.ask(ctx, templateProfile(c), c.req.param('chat'), await c.req.json()), 202));
  app.post('/api/brand/turns/:turn/cancel', (c) => c.json(brand.cancel(ctx, templateProfile(c), c.req.param('turn'))));
  app.post('/api/brand/turns/:turn/discard', (c) => c.json(brand.discard(ctx, templateProfile(c), c.req.param('turn'))));
  app.post('/api/brand/turns/:turn/apply', async (c) =>
    c.json(brand.apply(ctx, templateProfile(c), c.req.param('turn'), ((await c.req.json()) as { revision?: unknown }).revision)),
  );

  let sampling = false;

  app.post('/api/templates/sample', async (c) => {
    const body = (await c.req.json()) as { content?: string; service?: string; profile?: unknown };
    const content = body.content ?? '';
    const service = body.service ?? '';
    const engines = enginesOf(body.profile);
    const template = sampleTemplate(content);
    if (!template) {
      return c.json({ error: 'Solo los templates de reel generan un video de muestra.' }, 400);
    }
    // Con los mismos tokens, otro perfil puede tener otros recursos o no tener acceso a los de esta muestra.
    const files = media.sample(`${body.profile ?? SQUAI.id}\n${engines.workspace.tokens()}\n${service}\n${content}`);
    const url = media.url(files.video);
    if (media.has(files.video)) return c.json({ url });
    if (sampling) return c.json({ error: 'Ya hay una muestra renderizándose. Espera a que termine.' }, 409);
    sampling = true;
    try {
      await renderSample(engines, template, service, files);
      media.pruneSamples();
      return c.json({ url });
    } finally {
      sampling = false;
    }
  });

  /** La red de la ruta, o 404 si no existe. */
  function networkOf(c: Request) {
    const network = c.req.param('network') ?? '';
    if (!isNetwork(network)) throw new HTTPException(404, { res: Response.json({ error: 'Red no encontrada.' }, { status: 404 }) });
    return network;
  }

  // Las apps de las redes: solo el admin las ve y el secret nunca sale.
  app.get('/api/setup/apps', (c) => c.json(credentials.list(store)));
  app.put('/api/setup/apps/:app', async (c) => c.json(credentials.save(store, c.req.param('app'), await c.req.json())));

  app.get('/api/profiles/:id/channels', (c) => c.json(channels.infos(ctx, profileOf(c).id)));

  // El estado viaja en una cookie firmada junto al perfil y la red que conecta: el callback sabe a quién darle
  // la cuenta y rechaza la vuelta de otra red.
  app.post('/api/profiles/:id/channels/:network/start', async (c) => {
    const profile = profileOf(c).id;
    const network = networkOf(c);
    const state = randomBytes(24).toString('hex');
    const url = channels.authorizeUrl(ctx, profile, network, state);
    await setSignedCookie(c, STATE_COOKIE, `${state}:${profile}:${network}`, config.sessionSecret, {
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      path: '/',
      maxAge: STATE_SECONDS,
    });
    return c.json({ url });
  });

  // La ruta de vuelta es la que está registrada en la app de la red: no lleva el perfil.
  app.get('/api/connections/:network/callback', async (c) => {
    const network = networkOf(c);
    const signed = await getSignedCookie(c, config.sessionSecret, STATE_COOKIE);
    deleteCookie(c, STATE_COOKIE, { path: '/' });
    const [expected, profile = '', started = ''] = signed ? signed.split(':') : [];
    const back = (query: string) => c.redirect(`/?${query}${profile ? `&profile=${encodeURIComponent(profile)}` : ''}`);
    const fail = (reason: string) => back(`conexion=error&motivo=${encodeURIComponent(reason)}`);
    const denied = c.req.query('error_description') ?? c.req.query('error');
    if (denied) return fail(denied);
    const code = c.req.query('code');
    if (!expected || c.req.query('state') !== expected || started !== network || !code || !store.getProfile(profile)) {
      return fail('La autorización no es válida o expiró. Intenta de nuevo.');
    }
    try {
      await channels.connect(ctx, profile, network, code);
    } catch (error) {
      ctx.log.error(`${network}.conectar`, `No se conectó la cuenta de ${NETWORK_LABEL[network]} de ${profile}: ${(error as Error).message}`);
      return fail((error as Error).message);
    }
    return back('conexion=ok');
  });

  app.delete('/api/profiles/:id/channels/:network', (c) => {
    channels.disconnect(ctx, profileOf(c).id, networkOf(c));
    return c.json({ ok: true });
  });

  app.get('/api/items', (c) => {
    const status = c.req.query('status');
    const network = c.req.query('network') ?? '';
    const filter = { profile: c.req.query('profile') || undefined, network: isNetwork(network) ? network : undefined };
    return c.json(
      store
        .listItems({
          from: c.req.query('from'),
          to: c.req.query('to'),
          status: isStatus(status) ? status : undefined,
        })
        .map((item) => lifecycle.view(ctx, item))
        .filter((item) => inGrid(item, filter)),
    );
  });

  app.post('/api/items', async (c) => {
    const body = (await c.req.json()) as { profile_id?: unknown; channels?: unknown } | null;
    const owner = profiles.owner(ctx, body?.profile_id);
    const input = normalizeNewItem(body, workspace.taxonomy(owner));
    if (!input.ok) return c.json({ error: input.error }, 400);
    const channels = profiles.channels(ctx, owner, body?.channels, input.item.format);
    return c.json(lifecycle.view(ctx, lifecycle.create(ctx, { ...input.item, profile_id: owner.id }, channels)), 201);
  });

  /**
   * Una pieza nace del material de la persona, sin título: el planner por pieza la completa mirándolo. El tipo,
   * el perfil y sus canales se validan antes de crearla: una entrada inválida no deja pieza.
   */
  const fromMaterial = (need: MaterialNeed, extensions: string[], save: (id: string, extension: string, body: import('node:stream/web').ReadableStream) => Promise<string>) =>
    async (c: Request) => {
      const extension = extname(c.req.query('name') ?? '').toLowerCase();
      const body = c.req.raw.body;
      if (!extensions.includes(extension) || !body) return c.json({ error: `Formatos permitidos: ${extensions.join(', ')}.` }, 400);
      const owner = profiles.owner(ctx, c.req.query('profile'));
      const [format] = formatsFor(need);
      const channels = profiles.channels(ctx, owner, undefined, format);
      const created = await lifecycle.createFromMaterial(ctx, need, owner.id, channels, (id) =>
        save(id, extension, body as import('node:stream/web').ReadableStream),
      );
      return c.json(lifecycle.view(ctx, created), 201);
    };
  app.post('/api/items/from-video', fromMaterial('video', FOOTAGE_EXTENSIONS, (id, extension, body) => media.saveFootage(id, extension, body)));
  app.post('/api/items/from-photo', fromMaterial('foto', BACKDROP_EXTENSIONS, (id, extension, body) => media.saveBackdrop(id, extension, body)));

  app.get('/api/items/:id', (c) => {
    const item = store.getItem(c.req.param('id'));
    if (!item) return c.json({ error: 'No existe.' }, 404);
    return c.json({
      ...withChannels(item),
      events: store.listEvents(item.id),
      jobs: store.listItemJobs(item.id),
      cost: store.itemUsage(item.id),
    } satisfies ItemView);
  });

  /** La pieza con sus publicaciones y los canales que puede activar. */
  function withChannels(item: Item): ItemView {
    return {
      ...lifecycle.view(ctx, item),
      taxonomy: workspace.taxonomy(existing(item.profile_id)),
      publications: store.listPublications(item.id),
      channels: lifecycle.channelOptions(ctx, item),
    };
  }

  const PUBLICATION = '/api/items/:id/publications/:profile/:network';

  app.post(`${PUBLICATION}/retry`, (c) =>
    c.json(withChannels(lifecycle.retryPublication(ctx, c.req.param('id'), c.req.param('profile'), networkOf(c)))),
  );

  app.put(PUBLICATION, (c) =>
    c.json(withChannels(lifecycle.activateChannel(ctx, c.req.param('id'), c.req.param('profile'), networkOf(c)))),
  );

  app.delete(PUBLICATION, (c) =>
    c.json(withChannels(lifecycle.deactivateChannel(ctx, c.req.param('id'), c.req.param('profile'), networkOf(c)))),
  );

  app.patch(PUBLICATION, async (c) => {
    const body = (await c.req.json()) as Record<string, unknown>;
    const text: Partial<Pick<Publication, 'copy' | 'first_comment'>> = {};
    for (const field of ['copy', 'first_comment'] as const) {
      if (typeof body[field] === 'string') text[field] = body[field] as string;
    }
    return c.json(withChannels(lifecycle.editPublication(ctx, c.req.param('id'), c.req.param('profile'), networkOf(c), text)));
  });

  app.patch('/api/items/:id', async (c) => {
    const item = store.getItem(c.req.param('id'));
    if (!item) return c.json({ error: 'No existe.' }, 404);
    const body = (await c.req.json()) as Record<string, unknown>;
    const patch: ItemPatch = {};
    for (const field of TEXT_FIELDS) {
      if (typeof body[field] === 'string') patch[field] = body[field] as string;
    }
    const taxonomy = workspace.taxonomy(existing(item.profile_id));
    for (const [field, list] of [['hook', taxonomy.hooks], ['situation', taxonomy.situations]] as const) {
      const value = body[field];
      if (typeof value === 'string' && (!value.trim() || inTaxonomy(list, value))) patch[field] = value.trim();
    }
    if (isFormat(body.format)) patch.format = body.format;
    if (isStoryMaterial(body.story_material)) patch.story_material = body.story_material;
    if (typeof body.voiceover === 'boolean') patch.voiceover = body.voiceover;
    // notes es la anotación libre de antes: llega como una anotación general.
    const annotations = 'annotations' in body ? body.annotations : body.notes;
    if (annotations !== undefined) {
      const normalized = normalizeAnnotations(annotations);
      if (!normalized) return c.json({ error: 'Anotaciones inválidas.' }, 400);
      patch.annotations = normalized;
    }
    if (body.scheduled_at === null) patch.scheduled_at = null;
    if (typeof body.scheduled_at === 'string') {
      const date = new Date(body.scheduled_at);
      if (Number.isNaN(date.getTime())) return c.json({ error: 'Fecha inválida.' }, 400);
      patch.scheduled_at = date.toISOString();
    }
    if (body.target_seconds === null || typeof body.target_seconds === 'number') patch.target_seconds = body.target_seconds;
    if (body.conversions === null) patch.conversions = null;
    if (body.conversions !== undefined && body.conversions !== null) {
      if (!Number.isInteger(body.conversions) || (body.conversions as number) < 0) {
        return c.json({ error: 'Las conversiones son un número entero, cero o más.' }, 400);
      }
      patch.conversions = body.conversions as number;
    }
    const preproduction = preproductionEdit(body);
    if (!preproduction) return c.json({ error: 'Guion inválido.' }, 400);
    if (Object.keys(preproduction).length) lifecycle.editPreproduction(ctx, item.id, preproduction);
    return c.json(
      lifecycle.view(ctx, lifecycle.edit(ctx, item.id, isStatus(body.status) ? { ...patch, status: body.status } : patch)),
    );
  });

  app.post('/api/items/:id/music', async (c) => {
    const body = c.req.raw.body as import('node:stream/web').ReadableStream | null;
    return c.json(withChannels(await lifecycle.uploadMusic(ctx, c.req.param('id'), c.req.query('name') ?? '', body)), 201);
  });
  app.put('/api/items/:id/music', async (c) => {
    const { music_id } = (await c.req.json()) as { music_id?: unknown };
    if (typeof music_id !== 'string') return c.json({ error: 'Falta el tema elegido.' }, 400);
    return c.json(withChannels(lifecycle.chooseMusic(ctx, c.req.param('id'), music_id)));
  });

  // Una excepción de skills solo para esta pieza; `mode` null la devuelve a lo que hereda.
  app.put('/api/items/:id/skills', async (c) => {
    const { category, mode } = ((await c.req.json().catch(() => null)) ?? {}) as { category?: unknown; mode?: unknown };
    return c.json(withChannels(lifecycle.chooseSkill(ctx, c.req.param('id'), category, mode ?? null)));
  });

  app.get('/api/items/:id/animation', (c) => {
    const animation = store.getItem(c.req.param('id'))?.spec?.animation;
    if (!animation || 'problem' in animation) return c.json({ error: 'No hay animación válida.' }, 404);
    return c.json(previewAnimation(animation));
  });
  app.put('/api/items/:id/animation', async (c) => {
    const { hash, accept } = ((await c.req.json()) ?? {}) as { hash?: unknown; accept?: unknown };
    return c.json(withChannels(lifecycle.reviewAnimation(ctx, c.req.param('id'), hash, accept)));
  });

  app.post('/api/items/:id/sketch', async (c) =>
    c.json(lifecycle.view(ctx, lifecycle.reviewSketch(ctx, c.req.param('id'), await c.req.json()))),
  );
  app.post('/api/items/:id/approve', (c) => c.json(lifecycle.view(ctx, lifecycle.approve(ctx, c.req.param('id')))));
  app.post('/api/items/:id/approve-as-is', async (c) => c.json(lifecycle.view(ctx, await lifecycle.approveAsIs(ctx, c.req.param('id')))));

  app.delete('/api/items/:id', async (c) => {
    await lifecycle.remove(ctx, c.req.param('id'));
    return c.json({ ok: true });
  });

  app.post('/api/items/:id/assets', async (c) => {
    const item = store.getItem(c.req.param('id'));
    if (!item) return c.json({ error: 'No existe.' }, 404);
    const extension = extname(c.req.query('name') ?? '').toLowerCase();
    if (!UPLOAD_EXTENSIONS.includes(extension)) {
      return c.json({ error: `Formatos permitidos: ${UPLOAD_EXTENSIONS.join(', ')}.` }, 400);
    }
    const asset = media.upload(item.id, extension, Buffer.from(await c.req.arrayBuffer()));
    try {
      return c.json(lifecycle.view(ctx, lifecycle.attach(ctx, item.id, asset, c.req.query('mode') === 'append')));
    } catch (error) {
      media.discard(asset);
      throw error;
    }
  });

  app.post('/api/items/:id/footage', async (c) => {
    const extension = extname(c.req.query('name') ?? '').toLowerCase();
    const body = c.req.raw.body;
    if (!FOOTAGE_EXTENSIONS.includes(extension) || !body) {
      return c.json({ error: `Formatos permitidos: ${FOOTAGE_EXTENSIONS.join(', ')}.` }, 400);
    }
    const id = c.req.param('id');
    const updated = await lifecycle.replaceFootage(ctx, id, () =>
      media.saveFootage(id, extension, body as import('node:stream/web').ReadableStream),
    );
    return c.json(lifecycle.view(ctx, updated));
  });

  app.post('/api/items/:id/voice', async (c) => {
    const extension = extname(c.req.query('name') ?? '').toLowerCase();
    const body = c.req.raw.body;
    if (!AUDIO_EXTENSIONS.includes(extension) || !body) {
      return c.json({ error: `Formatos permitidos: ${AUDIO_EXTENSIONS.join(', ')}.` }, 400);
    }
    const id = c.req.param('id');
    const updated = await lifecycle.replaceVoice(ctx, id, () =>
      media.saveVoice(id, extension, body as import('node:stream/web').ReadableStream),
    );
    return c.json(lifecycle.view(ctx, updated));
  });

  app.post('/api/items/:id/photo', async (c) => {
    const extension = extname(c.req.query('name') ?? '').toLowerCase();
    const body = c.req.raw.body;
    if (!BACKDROP_EXTENSIONS.includes(extension) || !body) {
      return c.json({ error: `Formatos permitidos: ${BACKDROP_EXTENSIONS.join(', ')}.` }, 400);
    }
    const id = c.req.param('id');
    const updated = await lifecycle.replaceBackdrop(ctx, id, () =>
      media.saveBackdrop(id, extension, body as import('node:stream/web').ReadableStream),
    );
    return c.json(lifecycle.view(ctx, updated));
  });

  app.get('/api/sonidos', (c) => c.json(sounds.library(ctx)));
  app.put('/api/sonidos/animos', async (c) => c.json(sounds.saveMoods(ctx, ((await c.req.json()) as { moods?: unknown }).moods)));
  app.get('/api/sonidos/efectos/:name', (c) => {
    const name = c.req.param('name');
    const response = workspace.effects().includes(name) ? sendFile(c, join(workspace.root, EFFECTS_DIR), name) : null;
    return response ?? c.notFound();
  });
  app.post('/api/sonidos/musica', async (c) =>
    c.json(await sounds.addMusic(ctx, c.req.query('name') ?? '', c.req.raw.body as import('node:stream/web').ReadableStream | null), 201),
  );
  app.patch('/api/sonidos/musica/:id', async (c) => c.json(sounds.tagMusic(ctx, c.req.param('id'), await c.req.json())));
  app.delete('/api/sonidos/musica/:id', (c) => {
    sounds.removeMusic(ctx, c.req.param('id'));
    return c.json({ ok: true });
  });

  // El catálogo de skills: entradas, lo que el motor ejecuta de cada una y su ejemplo local. Sin llamar a Claude.
  app.get('/api/catalogo', (c) =>
    c.json({
      categories: Object.entries(SKILL_CATEGORIES).map(([id, label]) => ({ id, label })),
      capabilities: ctx.capabilities.map(({ id, description, formats }) => ({ id, description, formats })),
      options: catalog(ctx.catalog, ctx.capabilities),
    }),
  );
  app.get('/api/catalogo/:id/ejemplo', (c) => {
    const example = catalogExample(ctx.catalog, c.req.param('id'));
    if (!example) return c.notFound();
    return c.body(new Uint8Array(example.content), 200, {
      'Content-Type': TYPES[extname(example.name).toLowerCase()],
      'X-Content-Type-Options': 'nosniff',
    });
  });

  // La sección Skills: borrador, activación, referencias y su propio chat Claude (ADR 0004).
  const skill = (c: { req: { param: (name: 'skill') => string } }) => c.req.param('skill');
  app.get('/api/skills/:skill', (c) => c.json(skills.state(ctx, skill(c))));
  app.post('/api/skills/:skill/borrador', (c) => c.json(skills.startDraft(ctx, skill(c)), 201));
  app.put('/api/skills/:skill/borrador', async (c) => c.json(skills.edit(ctx, skill(c), await c.req.json())));
  app.delete('/api/skills/:skill/borrador', (c) => c.json(skills.discardDraft(ctx, skill(c))));
  app.post('/api/skills/:skill/restaurar', async (c) => c.json(skills.restore(ctx, skill(c), await c.req.json())));
  app.post('/api/skills/:skill/activar', async (c) => c.json(skills.activate(ctx, skill(c), await c.req.json())));
  app.post('/api/skills/:skill/referencias', bodyLimit({
    maxSize: 200 * 1024 * 1024,
    onError: (c) => c.json({ error: 'La referencia supera los 200 MB.' }, 413),
  }), async (c) => c.json({ name: skills.addReference(ctx, skill(c), c.req.query('name') ?? '', new Uint8Array(await c.req.arrayBuffer())) }, 201));
  app.get('/api/skills/:skill/chats', (c) => c.json(skills.chats(ctx, skill(c))));
  app.post('/api/skills/:skill/chats', (c) => c.json(skills.startChat(ctx, skill(c)), 201));
  app.get('/api/skills/:skill/chats/:chat', (c) => c.json(skills.conversation(ctx, skill(c), c.req.param('chat'))));
  app.post('/api/skills/:skill/chats/:chat/turns', async (c) => c.json(skills.ask(ctx, skill(c), c.req.param('chat'), await c.req.json()), 202));
  app.post('/api/skills/:skill/turns/:turn/cancel', (c) => c.json(skills.cancel(ctx, skill(c), c.req.param('turn'))));
  app.post('/api/skills/:skill/turns/:turn/discard', (c) => c.json(skills.discard(ctx, skill(c), c.req.param('turn'))));
  app.post('/api/skills/:skill/turns/:turn/apply', async (c) => {
    const body = await c.req.json();
    return c.json(skills.apply(ctx, skill(c), c.req.param('turn'), body.revision));
  });

  app.get('/api/profiles', (c) => c.json(store.listProfiles()));

  app.get('/api/planner', (c) => c.json(profiles.planner(ctx)));
  app.put('/api/planner', async (c) => c.json(profiles.choosePlanner(ctx, await c.req.json())));

  app.post('/api/profiles', async (c) => c.json(profiles.create(ctx, await c.req.json()), 201));

  app.get('/api/profiles/:id', (c) => c.json(profileOf(c)));

  const library = '/api/profiles/:id/resources';
  app.get(library, c => {
    const profile = workspace.profile(profileOf(c).id);
    return c.json({ resources: profile.resources.list(), common: profile.commonResources() });
  });
  app.get(`${library}/:key`, c => {
    const { resource, bytes } = workspace.profile(profileOf(c).id).resources.read(c.req.param('key'));
    return c.body(bytes, 200, {
      'Content-Type': resource.mime,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, immutable, max-age=31536000',
    });
  });
  app.post(library, bodyLimit({
    maxSize: 50 * 1024 * 1024,
    onError: c => c.json({ error: 'La subida supera los 50 MB.' }, 413),
  }), async c => {
    const profile = workspace.profile(profileOf(c).id);
    const form = await c.req.formData().catch(() => { throw new InputError('Se esperaba una subida de archivos.'); });
    const common = form.get('common');
    if (typeof common === 'string' && common) {
      if (!profile.commonResources().includes(common)) throw new InputError('Recurso común desconocido.');
      const bytes = profile.videoAsset(common);
      if (!bytes) throw new InputError('Recurso común no encontrado.', 404);
      form.set('files', new Blob([new Uint8Array(bytes)]), common.split('/')[1]);
      form.set('kind', common.startsWith('fonts/') ? 'fuente' : common.startsWith('icons/') ? 'icono' : 'ilustracion');
    }
    const uploads = await validateResources(form, config.chromiumPath);
    return c.json(profile.resources.save(uploads, c.req.query('replace')), 201);
  });
  function references(c: Request) {
    const profile = profileOf(c).id;
    const id = c.req.param('resource')!;
    const items = store.listItems().filter(item => item.profile_id === profile && JSON.stringify(item.spec).includes(id));
    return [...workspace.profile(profile).resourceReferences(id), ...items.map(item => `Pieza · ${item.title}`)];
  }
  app.get(`${library}/:resource/references`, c => c.json(references(c)));
  app.delete(`${library}/:resource`, c => {
    if (references(c).length && c.req.query('confirm') !== 'true') throw new InputError('Revisa las referencias antes de retirar el recurso.', 409);
    workspace.profile(profileOf(c).id).resources.retire(c.req.param('resource'));
    return c.json({ ok: true });
  });

  /**
   * El tipo de archivo de la ruta y los archivos del perfil de `?profile=` (squai si no viene),
   * o null si el tipo no existe. Un perfil de persona no ofrece servicios.
   */
  const filesOf = (c: Request): { kind: Kind; files: ReturnType<typeof workspace.files> } | null => {
    const kind = c.req.param('kind') ?? '';
    if (!isKind(kind)) return null;
    const profile = existing(c.req.query('profile') ?? SQUAI.id);
    if (kind === 'servicios' && profile.type === 'persona') throw new InputError('Un perfil de persona no ofrece servicios.');
    return { kind, files: workspace.files(profile.id) };
  };
  const NO_KIND = { error: 'Tipo inválido.' };

  app.get('/api/workspace-updates', (c) => c.json(store.listWorkspaceUpdates()));
  app.post('/api/workspace-updates/:number/revert', (c) => {
    revertWorkspaceUpdate(ctx, Number(c.req.param('number')));
    return c.json({ ok: true });
  });

  app.get('/api/files/:kind', (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    return c.json(scope.files.list(scope.kind));
  });

  app.get('/api/files/:kind/:name', (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    const content = scope.files.read(scope.kind, c.req.param('name'));
    if (content === null) return c.json({ error: 'No existe.' }, 404);
    return c.json({ name: c.req.param('name'), content });
  });

  /** Los informes los escribe solo el servidor: por la API se leen, no se cambian ni se borran. */
  const writable = (kind: Kind) => {
    if (kind === 'informes') throw new InputError('Los informes son de solo lectura.');
  };

  app.put('/api/files/:kind/:name', async (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    writable(scope.kind);
    const body = (await c.req.json()) as { content?: string };
    scope.files.write(scope.kind, c.req.param('name'), body.content ?? '', 'archivos');
    return c.json({ ok: true });
  });

  app.get('/api/files/:kind/:name/versions', (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    return c.json(scope.files.versions(scope.kind, c.req.param('name')));
  });

  app.get('/api/files/:kind/:name/versions/:id', (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    const found = scope.files.version(scope.kind, c.req.param('name'), Number(c.req.param('id')));
    return found ? c.json(found) : c.json({ error: 'No existe esa versión.' }, 404);
  });

  app.get('/api/files/:kind/:name/diff', (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    const name = c.req.param('name');
    const from = scope.files.version(scope.kind, name, Number(c.req.query('from')));
    const to = scope.files.version(scope.kind, name, Number(c.req.query('to')));
    if (!from || !to) return c.json({ error: 'No existe esa versión.' }, 404);
    return c.json(diffLines(from.content, to.content));
  });

  app.post('/api/files/:kind/:name/versions/:id/restore', (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    writable(scope.kind);
    return scope.files.restore(scope.kind, c.req.param('name'), Number(c.req.param('id')))
      ? c.json({ ok: true })
      : c.json({ error: 'No existe esa versión.' }, 404);
  });

  app.delete('/api/files/:kind/:name', (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    writable(scope.kind);
    // Sin el manifiesto ningún agente recibe bases ni skills: se edita, no se borra.
    if (scope.kind === 'manifiesto' && c.req.param('name') === MANIFEST) {
      throw new InputError('El manifiesto de contexto no se borra: edítalo.');
    }
    scope.files.remove(scope.kind, c.req.param('name'));
    return c.json({ ok: true });
  });

  /** Los aprendizajes; con `?profile=`, solo los que llegan a ese perfil. */
  app.get('/api/aprendizajes', (c) => {
    const profile = c.req.query('profile');
    if (profile !== undefined) existing(profile);
    const all = store.listLearnings();
    const listed = profile === undefined ? all : all.filter((learning) => learnings.reaches(learning, profile));
    return c.json({ learnings: listed, limit: config.learningsLimit });
  });

  app.patch('/api/aprendizajes/:id', async (c) =>
    c.json(learnings.edit(ctx, Number(c.req.param('id')), (await c.req.json()) as learnings.Change)),
  );

  app.post('/api/aprendizajes/:id/aprobar', async (c) =>
    c.json(learnings.approve(ctx, Number(c.req.param('id')), (await c.req.json()) as learnings.Approval)),
  );

  app.post('/api/aprendizajes/:id/descartar', (c) => c.json(learnings.discard(ctx, Number(c.req.param('id')))));

  app.post('/api/aprendizajes/:id/archivar', (c) => c.json(learnings.archive(ctx, Number(c.req.param('id')))));

  app.post('/api/aprendizajes/:id/promover', async (c) =>
    c.json(learnings.promote(ctx, Number(c.req.param('id')), (await c.req.json()) as { kind?: unknown; name?: unknown })),
  );

  app.get('/api/hooks', (c) => c.json(store.listHooks()));

  app.patch('/api/hooks/:id', async (c) => {
    const hook = automations.edit(ctx, c.req.param('id'), await c.req.json());
    return hook ? c.json(hook) : c.json({ error: 'No existe.' }, 404);
  });

  app.post('/api/hooks/:id/fire', (c) =>
    automations.fire(store, c.req.param('id')) ? c.json({ ok: true }) : c.json({ error: 'No existe.' }, 404),
  );

  app.post('/api/items/:id/run', async (c) => {
    const body = (await c.req.json()) as { action?: Action };
    const action = body.action;
    if (!action || !ACTIONS.includes(action) || !isPieceAction(action)) {
      return c.json({ error: 'Acción inválida.' }, 400);
    }
    return c.json(lifecycle.requestRun(ctx, action, c.req.param('id')));
  });

  app.post('/api/items/:id/versions/:iteration/reproduce', (c) => {
    const iteration = Number(c.req.param('iteration'));
    if (!Number.isInteger(iteration) || iteration < 1) return c.json({ error: 'Versión inválida.' }, 400);
    return c.json(lifecycle.reproduceVersion(ctx, c.req.param('id'), iteration));
  });

  app.post('/api/items/:id/regenerate', async (c) => {
    const { target } = (await c.req.json()) as { target?: unknown };
    if (!isRegenerationTarget(target)) return c.json({ error: 'Se regenera el copy o una lámina.' }, 400);
    return c.json(lifecycle.regenerate(ctx, c.req.param('id'), target));
  });

  app.get('/api/queue', (c) => c.json(store.listQueue()));

  app.get('/api/costs', (c) =>
    c.json({ week: store.usageSince(weekStart(ctx.now(), config.timezone).toISOString()) }),
  );

  app.get('/api/jobs/:id', (c) => {
    const job = store.getJob(c.req.param('id'));
    if (!job) return c.json({ error: 'No existe.' }, 404);
    const after = Number(c.req.query('after') ?? 0) || 0;
    return c.json({ job, events: store.listJobEvents(job.id, after) });
  });

  app.post('/api/jobs/:id/cancel', async (c) => {
    const job = await ctx.queue.cancel(c.req.param('id'));
    if (!job) return c.json({ error: 'No existe.' }, 404);
    return c.json(job);
  });

  app.post('/api/jobs/:id/rerun', (c) => {
    const job = store.getJob(c.req.param('id'));
    if (!job) return c.json({ error: 'No existe.' }, 404);
    if (job.status === 'queued' || job.status === 'running') {
      return c.json({ error: 'La ejecución sigue en curso.' }, 409);
    }
    if (job.action === 'produce' && typeof job.target === 'number' && job.item_id) return c.json(lifecycle.reproduceVersion(ctx, job.item_id, job.target));
    if (job.target !== null && job.item_id) return c.json(lifecycle.regenerate(ctx, job.item_id, job.target));
    return c.json(lifecycle.requestRun(ctx, job.action, job.item_id));
  });

  app.get('/media/*', (c) => {
    const response = sendFile(c, media.root, c.req.path.slice('/media/'.length));
    return response ?? c.notFound();
  });

  app.get('*', (c) => {
    const response =
      sendFile(c, config.webDir, c.req.path === '/' ? 'index.html' : c.req.path) ??
      sendFile(c, config.webDir, 'index.html');
    return response ?? c.text('Ejecuta npm run build.', 503);
  });

  return app;
}
