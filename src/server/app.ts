import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { basename, dirname, extname, join } from 'node:path';
import { type Context as Request, Hono } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { requestId } from 'hono/request-id';
import * as automations from './automations.ts';
import * as channels from './channels.ts';
import * as connections from './connections.ts';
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
  EDITORIAL_NOTES,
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
  isConnected,
  type Planning,
  PLANNING_NUMBERS,
  type ProfileIdentity,
  type Publication,
  weekStart,
  BRAND_IN_CHAT,
  isBrandFile,
  DAY_MS,
} from './domain.ts';
import * as learnings from './learnings.ts';
import { convertFor } from './final-file-preparation.ts';
import * as lifecycle from './lifecycle.ts';
import * as profiles from './profiles.ts';
import * as sounds from './sounds.ts';
import { AUDIO_EXTENSIONS, BACKDROP_EXTENSIONS, FOOTAGE_EXTENSIONS, mediaFolder } from './media.ts';
import { compositionFolder } from './composicion.ts';
import { isProposal } from './preproduccion.ts';
import { sharedAsset } from './media-access.ts';
import { nextSlot } from './pipeline.ts';
import { preview, previewComponent } from './rendering.ts';
import { register as registerAttachments } from './routes/attachments.ts';
import { register as registerConnections } from './routes/connections.ts';
import { register as registerConversations } from './routes/conversations.ts';
import { register as registerMentions } from './routes/mentions.ts';
import { register as registerCoordination } from './routes/coordination.ts';
import { register as registerPreproduction } from './routes/preproduction.ts';
import { register as registerCopies } from './routes/copies.ts';
import { register as registerDictation } from './routes/dictation.ts';
import { register as registerOutput } from './routes/output.ts';
import { register as registerProfiles } from './routes/profiles.ts';
import { register as registerWork } from './routes/work.ts';
import { register as registerUploads } from './routes/uploads.ts';
import { register as registerResources } from './routes/resources.ts';
import { register as registerEditorial } from './routes/editorial.ts';
import { register as registerLibrary } from './routes/library.ts';
import { register as registerReports } from './routes/reports.ts';
import { existingProfile, networkOf, profileOfRoute, sendFile } from './routes/request.ts';
import { previewDesign, register as registerTemplates } from './routes/templates.ts';
import { isDesign } from './plantillas.ts';
import { ATTENDANTS } from './attendants.ts';
import { EFFECTS_DIR, isKind, type Kind, MANIFEST, READ_ONLY } from './workspace.ts';

const SESSION_SECONDS = 30 * 24 * 60 * 60;
/** Los días que resume la pantalla de los agentes. */
const AGENT_DAYS = 7;
const UPLOAD_EXTENSIONS = ['.jpg', '.jpeg', '.mp4', '.mov'];
const TEXT_FIELDS = [
  'title',
  'message',
  'keep_visible',
] as const;

/** Las correcciones de la preproducción que trae el cuerpo: guion, tomas, propuesta y láminas. Null si no tienen forma. */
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
  if (body.tomas !== undefined) {
    if (!text(body.tomas)) return null;
    edit.tomas = body.tomas as string;
  }
  if (body.propuesta !== undefined) {
    if (!isProposal(body.propuesta)) return null;
    edit.propuesta = body.propuesta;
  }
  return edit;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

export function createApp(ctx: Context): Hono {
  const { config, store, workspace } = ctx;
  const media = mediaFolder(config);
  const compositions = compositionFolder(config);
  const app = new Hono();
  // Caddy quita el prefijo para el enrutamiento interno. El navegador conserva la ruta pública.
  const prefix = new URL(config.publicUrl).pathname.replace(/\/$/, '');
  const cookiePath = prefix || '/';
  const cookie = 'ce_session' + prefix.replaceAll('/', '_');
  const stateCookie = 'ce_oauth' + prefix.replaceAll('/', '_');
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

  app.get('/api/health', (c) => c.json({ ok: true, busy: ctx.queue.busy(), ...(prefix && { base: prefix, commit: config.commit }) }));

  app.post('/api/login', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { password?: string };
    await new Promise((done) => setTimeout(done, 300));
    if (!timingSafeEqual(digest(body.password ?? ''), digest(config.adminPassword))) {
      return c.json({ error: 'Contraseña incorrecta.' }, 401);
    }
    await setSignedCookie(c, cookie, 'admin', config.sessionSecret, {
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      path: cookiePath,
      maxAge: SESSION_SECONDS,
    });
    return c.json({ ok: true });
  });

  app.post('/api/logout', (c) => {
    deleteCookie(c, cookie, { path: cookiePath });
    return c.json({ ok: true });
  });

  const hasSession = async (c: Request) => (await getSignedCookie(c, config.sessionSecret, cookie)) === 'admin';

  app.use('/api/*', async (c, next) => {
    if (!(await hasSession(c))) return c.json({ error: 'No autorizado.' }, 401);
    await next();
  });

  app.get('/api/status', (c) =>
    c.json({
      accounts: store.listChannels().filter((channel) => isConnected(channel, ctx.now())).length,
      timezone: config.timezone,
      paused: ctx.monitor.pausedReason(),
    } satisfies AppStatus),
  );

  const existing = (id: string) => existingProfile(ctx, id);
  /** El perfil que pide la consulta. Sin decirlo no se supone ninguno (ADR-0007). */
  const asked = (id: unknown) => {
    if (typeof id !== 'string' || !id) throw new InputError('Elige un perfil.');
    return existing(id);
  };
  const profileOf = (c: Request) => profileOfRoute(ctx, c);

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

  async function saveTaxonomy(c: Request, profile: ProfileIdentity) {
    const body = (await c.req.json()) as Record<string, unknown>;
    const clean = (value: unknown) =>
      Array.isArray(value) ? value.map((entry) => String(entry).trim()).filter(Boolean) : [];
    const taxonomy = {
      pillars: clean(body.pillars),
      services: clean(body.services),
      funnel: clean(body.funnel),
      ctas: clean(body.ctas),
      hooks: clean(body.hooks),
      situations: clean(body.situations),
    };
    return c.json(workspace.setTaxonomy(taxonomy, 'archivos', profile));
  }

  app.get('/api/profiles/:id/planning', (c) => c.json(store.getPlanning(profileOf(c).id)));
  app.put('/api/profiles/:id/planning', (c) => savePlanning(c, profileOf(c).id));
  app.get('/api/profiles/:id/taxonomy', (c) => c.json(workspace.taxonomy(profileOf(c))));
  app.put('/api/profiles/:id/taxonomy', (c) => saveTaxonomy(c, profileOf(c)));

  /** El siguiente horario del perfil que no ocupa otra pieza suya. */
  app.get('/api/slots/next', (c) => {
    const { id } = asked(c.req.query('profile'));
    const taken = store
      .listItems()
      .filter((item) => item.profile_id === id && item.scheduled_at && item.id !== c.req.query('except'))
      .map((item) => item.scheduled_at as string);
    return c.json({ at: nextSlot(store.getPlanning(id).slots, taken, ctx.now(), config.timezone) });
  });

  app.get('/api/server', (c) => c.json(ctx.monitor.snapshot()));
  app.get('/api/server/agents', (c) => c.json({ days: AGENT_DAYS, agents: store.agentRuns.summary(new Date(ctx.now().getTime() - AGENT_DAYS * DAY_MS).toISOString()) }));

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

  app.get('/api/insights/channels', (c) => c.json(store.listChannels()
    .filter(channel => isConnected(channel, ctx.now()))
    .map(({ profile_id, network, username }) => ({ profile_id, network, username }))));

  app.get('/api/insights', async (c) => {
    const network = c.req.query('network') ?? 'instagram';
    if (!isNetwork(network)) throw new InputError('Red no válida.');
    const channel = channels.connected(ctx, asked(c.req.query('profile')).id, network);
    if (!channel) return c.json({ error: `Conecta ${NETWORK_LABEL[network]} para ver la analítica.` }, 409);
    const insights = await channels.insights(ctx, channel, c.req.query('refresh') === '1');
    const performance = channels.performance(ctx, channel, insights);
    return c.json({ ...insights, performance });
  });

  app.post('/api/templates/preview', async (c) => {
    const body = (await c.req.json()) as { content?: string; service?: string; profile?: unknown };
    const files = workspace.profile(asked(body.profile).id);
    if (isDesign(body.content ?? '')) return c.json(await previewDesign(ctx, files, body.content ?? ''));
    const result = preview(files, body.content ?? '', body.service ?? '');
    if (!result) {
      return c.json(
        { error: 'Al template le faltan las etiquetas meta "size" y "formats".' },
        400,
      );
    }
    return c.json(result);
  });

  /** La vista previa aislada de un componente de Biblioteca con los tokens y recursos del perfil; en General, sin los de ninguna marca. */
  app.post('/api/componentes/preview', async (c) => {
    const body = (await c.req.json()) as { content?: unknown; profile?: unknown };
    if (typeof body.content !== 'string') throw new InputError('Falta el código del componente.');
    const files = workspace.profile(body.profile === 'general' ? 'general' : asked(body.profile).id);
    return c.json(previewComponent(body.content, files));
  });

  // Las apps de las redes: solo el admin las ve y el secret nunca sale.
  app.get('/api/setup/apps', (c) => c.json(credentials.list(store)));
  app.put('/api/setup/apps/:app', async (c) => c.json(credentials.save(store, c.req.param('app'), await c.req.json())));

  app.get('/api/profiles/:id/channels', (c) => c.json(channels.infos(ctx, profileOf(c).id)));

  const rememberState = (c: Request, value: string) =>
    setSignedCookie(c, stateCookie, value, config.sessionSecret, {
      httpOnly: true,
      sameSite: 'Lax',
      secure,
      path: cookiePath,
      maxAge: connections.STATE_SECONDS,
    });

  // El estado viaja en una cookie firmada junto al perfil y la red que conecta: el callback sabe a quién darle
  // la cuenta y rechaza la vuelta de otra red.
  app.post('/api/profiles/:id/channels/:network/start', async (c) => {
    const profile = profileOf(c).id;
    const network = networkOf(c);
    const state = randomBytes(24).toString('hex');
    const organization = c.req.query('organization') ?? '';
    if (organization && !/^\d+$/.test(organization)) throw new InputError('El ID de la página debe ser numérico.');
    const url = channels.authorizeUrl(ctx, profile, network, state);
    await rememberState(c, `${state}:${profile}:${network}:${organization}`);
    return c.json({ url });
  });

  // Lo mismo desde una pieza que espera la cuenta: al volver se renueva la que ya tenía el canal y se sigue en `back`.
  app.post('/api/profiles/:id/channels/:network/reconnect', async (c) => {
    const profile = profileOf(c).id;
    const network = networkOf(c);
    const back = connections.readBack(((await c.req.json()) as { back?: unknown }).back);
    if (!back) throw new InputError('Falta a dónde volver.');
    const state = randomBytes(24).toString('hex');
    const url = channels.authorizeUrl(ctx, profile, network, state);
    await rememberState(c, `${state}:${profile}:${network}::${encodeURIComponent(back)}`);
    return c.json({ url });
  });

  // La ruta de vuelta es la que está registrada en la app de la red: no lleva el perfil.
  app.get('/api/connections/:network/callback', async (c) => {
    const network = networkOf(c);
    const signed = await getSignedCookie(c, config.sessionSecret, stateCookie);
    const [expected, profile = '', started = '', organization = '', from = ''] = signed ? signed.split(':') : [];
    const { state = '', code, error, error_description: description } = c.req.query();
    // La vuelta de un intento anterior no gasta la del que sigue abierto.
    if (!expected || expected === state) deleteCookie(c, stateCookie, { path: cookiePath });
    // Lo que se pidió en un hilo vuelve a ese hilo, también si la persona empezó otra vez y vuelve del primer intento.
    const asked = ctx.store.connections.ofState(state) ?? ctx.store.connections.ofState(expected ?? '');
    if (asked) {
      await connections.arrive(ctx, asked, { trusted: expected === state && asked.network === network, code, error, description });
      return c.redirect(`${prefix}${connections.place(ctx, asked)}`);
    }
    if (from && started === network && store.getProfile(profile)) {
      await connections.renew(ctx, profile, network, { trusted: expected === state, code, error, description });
      return c.redirect(`${prefix}/?${decodeURIComponent(from)}`);
    }
    const back = (query: string) => c.redirect(`${prefix}/?${query}${profile ? `&profile=${encodeURIComponent(profile)}` : ''}`);
    const fail = (reason: string) => back(`conexion=error&motivo=${encodeURIComponent(reason)}`);
    const denied = description ?? error;
    if (denied) return fail(denied);
    if (!expected || state !== expected || started !== network || !code || !store.getProfile(profile)) {
      return fail(connections.REJECTED);
    }
    try {
      await channels.connect(ctx, profile, network, code, organization);
    } catch (failure) {
      ctx.log.error(`${network}.conectar`, `No se conectó la cuenta de ${NETWORK_LABEL[network]} de ${profile}: ${(failure as Error).message}`);
      return fail((failure as Error).message);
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
    const input = normalizeNewItem(body);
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
      looks: lifecycle.looks(ctx, item),
    } satisfies ItemView);
  });

  /**
   * La entrega de una versión compuesta en carpeta (composicion.ts): los archivos de la carpeta autónoma, la revisión
   * que escribió el productor, los textos por canal y el MP4 de esa versión. Sin `version`, la actual. 404 si esa
   * versión no se compuso en carpeta.
   */
  app.get('/api/items/:id/composicion', (c) => {
    const item = store.getItem(c.req.param('id'));
    if (!item) return c.json({ error: 'No existe.' }, 404);
    const iteration = c.req.query('version') ? Number(c.req.query('version')) : item.iteration;
    const delivery = Number.isInteger(iteration) ? compositions.delivery(item.id, iteration) : null;
    if (!delivery) return c.json({ error: 'Esta versión no tiene una composición en carpeta.' }, 404);
    const current = iteration === item.iteration ? item.assets.find((asset) => asset.endsWith('.mp4')) : undefined;
    const video = current ? media.url(current) : delivery.video ? `/api/items/${item.id}/composicion/video?version=${iteration}` : null;
    return c.json({ ...delivery, video: video && prefix + video });
  });

  /** El MP4 guardado de una versión, para compararla con otras. */
  app.get('/api/items/:id/composicion/video', (c) => {
    const item = store.getItem(c.req.param('id'));
    if (!item) return c.json({ error: 'No existe.' }, 404);
    const iteration = Number(c.req.query('version'));
    const path = Number.isInteger(iteration) ? lifecycle.versionVideo(ctx, item.id, iteration) : null;
    const sent = path ? sendFile(c, dirname(path), basename(path)) : null;
    if (!sent) return c.json({ error: 'No existe.' }, 404);
    sent.headers.set('Content-Type', 'video/mp4');
    return sent;
  });

  /** Un archivo de la carpeta entregada, solo dentro de ella. */
  app.get('/api/items/:id/composicion/archivo', (c) => {
    const item = store.getItem(c.req.param('id'));
    if (!item) return c.json({ error: 'No existe.' }, 404);
    const iteration = c.req.query('version') ? Number(c.req.query('version')) : item.iteration;
    const path = Number.isInteger(iteration) ? compositions.deliveredFile(item.id, iteration, c.req.query('path') ?? '') : null;
    const sent = path ? sendFile(c, dirname(path), basename(path)) : null;
    if (!sent) return c.json({ error: 'No existe.' }, 404);
    // El HTML lo escribió un agente: se ve como documento aislado, sin scripts ni acceso a la sesión de la app.
    sent.headers.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    sent.headers.set('X-Content-Type-Options', 'nosniff');
    return sent;
  });

  /** La pieza con sus publicaciones y los canales que puede activar. */
  function withChannels(item: Item): ItemView {
    return {
      ...lifecycle.view(ctx, item),
      taxonomy: workspace.taxonomy(existing(item.profile_id)),
      publications: store.listPublications(item.id),
      copy_versions: store.copies.ofItem(item.id),
      channels: lifecycle.channelOptions(ctx, item),
    };
  }

  const PUBLICATION = '/api/items/:id/publications/:profile/:network';

  app.post(`${PUBLICATION}/retry`, (c) =>
    c.json(withChannels(lifecycle.retryPublication(ctx, c.req.param('id'), c.req.param('profile'), networkOf(c)))),
  );

  // Un envío del que no llegó la respuesta: se le pregunta a la red, o lo dice la persona si la red no deja.
  app.post(`${PUBLICATION}/check`, async (c) =>
    c.json(withChannels(await lifecycle.checkNow(ctx, c.req.param('id'), c.req.param('profile'), networkOf(c)))),
  );
  app.post(`${PUBLICATION}/outcome`, async (c) => {
    const { sent } = (await c.req.json()) as { sent?: unknown };
    if (typeof sent !== 'boolean') throw new InputError('Falta decir si salió.');
    return c.json(withChannels(lifecycle.decideOutcome(ctx, c.req.param('id'), c.req.param('profile'), networkOf(c), sent)));
  });

  app.put(PUBLICATION, async (c) => {
    // Una imagen terminada que esa red no recibe necesita antes su copia en JPG.
    await convertFor(ctx, c.req.param('id'), [networkOf(c)]);
    return c.json(withChannels(lifecycle.activateChannel(ctx, c.req.param('id'), c.req.param('profile'), networkOf(c))));
  });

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
    for (const field of EDITORIAL_NOTES) {
      if (typeof body[field] === 'string') patch[field] = body[field].trim();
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
    // Mover una fecha dice cuál veía la persona: si otro la cambió entretanto, no se pisa. Repetir el mismo cambio sí vale.
    if ('expected_scheduled_at' in body) {
      const current = store.getItem(item.id)?.scheduled_at;
      if (current !== body.expected_scheduled_at && current !== patch.scheduled_at) {
        return c.json({ error: 'La fecha cambió mientras la movías. Revisa la actual y confirma otra vez.' }, 409);
      }
    }
    if (Object.keys(preproduction).length) lifecycle.editPreproduction(ctx, item.id, preproduction);
    return c.json(
      lifecycle.view(ctx, lifecycle.edit(ctx, item.id, isStatus(body.status) ? { ...patch, status: body.status } : patch)),
    );
  });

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
      media.stageFootage(id, extension, body as import('node:stream/web').ReadableStream),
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
      media.stageVoice(id, extension, body as import('node:stream/web').ReadableStream),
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

  app.get('/api/sonidos', (c) => c.json(sounds.library(ctx, prefix)));
  app.get('/api/sonidos/buscar', (c) => c.json(sounds.search(ctx, { q: c.req.query('q'), kind: c.req.query('tipo') })));
  app.get('/api/sonidos/musica/:id/procedencia', (c) => c.json(sounds.provenance(ctx, c.req.param('id'))));
  app.post('/api/sonidos/importar', async (c) => {
    const { url, ...rest } = (await c.req.json()) as Record<string, unknown>;
    return c.json(await sounds.importFromSource(ctx, url, rest as never), 201);
  });
  app.put('/api/sonidos/animos', async (c) => c.json(sounds.saveMoods(ctx, ((await c.req.json()) as { moods?: unknown }).moods)));
  app.get('/api/sonidos/efectos/:name', (c) => {
    const name = c.req.param('name');
    const response = workspace.effects().includes(name) ? sendFile(c, join(workspace.root, EFFECTS_DIR), name) : null;
    return response ?? c.notFound();
  });
  app.post('/api/sonidos/musica', async (c) =>
    c.json(await sounds.importSound(ctx, { ...c.req.query(), name: c.req.query('name') ?? '' }, c.req.raw.body as import('node:stream/web').ReadableStream | null), 201),
  );
  app.patch('/api/sonidos/musica/:id', async (c) => c.json(sounds.tagMusic(ctx, c.req.param('id'), await c.req.json())));
  app.delete('/api/sonidos/musica/:id', (c) => {
    sounds.removeMusic(ctx, c.req.param('id'));
    return c.json({ ok: true });
  });

  registerProfiles(app, ctx);
  registerConversations(app, ctx);
  registerMentions(app, ctx);
  registerConnections(app, ctx, rememberState);
  registerDictation(app, ctx);
  registerAttachments(app, ctx);
  registerUploads(app, ctx);
  registerCoordination(app, ctx);
  registerCopies(app, ctx);
  registerPreproduction(app, ctx);
  registerWork(app, ctx);
  registerOutput(app, ctx);
  registerLibrary(app, ctx);
  registerTemplates(app, ctx);
  registerEditorial(app, ctx);

  registerResources(app, ctx);
  registerReports(app, ctx);

  /**
   * El tipo de archivo de la ruta y los archivos del perfil de `?profile=`, o los de la Biblioteca General si no viene o
   * es `general`; null si el tipo no existe. Un perfil de persona no ofrece servicios.
   */
  const filesOf = (c: Request): { kind: Kind; files: ReturnType<typeof workspace.files> } | null => {
    const kind = c.req.param('kind') ?? '';
    if (!isKind(kind)) return null;
    const id = c.req.query('profile') ?? 'general';
    if (id === 'general') return { kind, files: workspace.files(null) };
    const profile = existing(id);
    if (kind === 'servicios' && profile.type === 'persona') throw new InputError('Un perfil de persona no ofrece servicios.');
    return { kind, files: workspace.files(profile.id, true) };
  };
  /** El ámbito de cada archivo de un tipo, para distinguir lo general de lo del perfil. */
  app.get('/api/file-scopes/:kind', (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    return c.json(Object.fromEntries(scope.files.list(scope.kind).map(name => [name, scope.files.scope(scope.kind, name)])));
  });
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
    // Una skill oficial muestra su origen y versión, y se lee sin poder editarla.
    const official = scope.files.official(scope.kind, c.req.param('name'));
    return c.json({ name: c.req.param('name'), content, ...(official && { official }) });
  });

  const writable = (kind: Kind, name: string) => {
    const readOnly = READ_ONLY[kind];
    if (readOnly) throw new InputError(readOnly);
    if (isBrandFile(kind, name)) throw new InputError(BRAND_IN_CHAT, 403);
    // Al quitar algo de una nota también se recuerda que no vuelva, y el índice se rehace.
    if (kind === 'memoria') throw new InputError('Las notas de la memoria se corrigen y se borran en el chat.', 403);
  };

  app.put('/api/files/:kind/:name', async (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    writable(scope.kind, c.req.param('name'));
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
    writable(scope.kind, c.req.param('name'));
    return scope.files.restore(scope.kind, c.req.param('name'), Number(c.req.param('id')))
      ? c.json({ ok: true })
      : c.json({ error: 'No existe esa versión.' }, 404);
  });

  app.delete('/api/files/:kind/:name', (c) => {
    const scope = filesOf(c);
    if (!scope) return c.json(NO_KIND, 404);
    writable(scope.kind, c.req.param('name'));
    // Sin el manifiesto ningún agente recibe bases ni skills: se edita, no se borra.
    if (scope.kind === 'manifiesto' && c.req.param('name') === MANIFEST) {
      throw new InputError('El manifiesto de contexto no se borra: edítalo.');
    }
    if (scope.kind === 'manifiesto' && c.req.param('name') === ATTENDANTS) throw new InputError('El documento que dice quién atiende cada encargo no se borra: edítalo.');
    const name = c.req.param('name');
    // Un componente retirado se recupera desde el chat: queda en su historial.
    if (scope.kind !== 'componentes') scope.files.remove(scope.kind, name);
    else if (scope.files.read(scope.kind, name) !== null) scope.files.retire(scope.kind, name, 'archivos');
    return c.json({ ok: true });
  });

  /** Los aprendizajes del perfil. */
  app.get('/api/aprendizajes', (c) => {
    const profile = asked(c.req.query('profile'));
    const listed = store.listLearnings().filter((learning) => learning.profile_id === profile.id);
    const saved = channels.savedMetrics(ctx, profile.id);
    return c.json({ learnings: listed.map(learning => {
      const metrics = learning.item_id && saved.get(learning.item_id);
      return metrics ? { ...learning, metrics } : learning;
    }), limit: config.learningsLimit, services: learnings.servicesOf(ctx, profile) });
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
    return c.json({ job, events: store.listJobEvents(job.id, after), runs: store.agentRuns.of(job.id) });
  });

  app.post('/api/jobs/:id/cancel', async (c) => {
    const job = await ctx.queue.cancel(c.req.param('id'));
    if (!job) return c.json({ error: 'No existe.' }, 404);
    return c.json(job);
  });

  app.post('/api/jobs/:id/rerun', (c) => {
    const job = store.getJob(c.req.param('id'));
    if (!job) return c.json({ error: 'No existe.' }, 404);
    return c.json(lifecycle.rerun(ctx, job));
  });

  // Los archivos de las piezas se ven con sesión; una red social descarga lo que publica con su dirección firmada.
  app.get('/media/*', async (c) => {
    const path = c.req.path.slice('/media/'.length);
    const shared = sharedAsset(config, path, ctx.now());
    if (!shared && !(await hasSession(c))) return c.json({ error: 'No autorizado.' }, 401);
    c.header('Cache-Control', 'private');
    return sendFile(c, media.root, shared ?? path) ?? c.notFound();
  });

  app.get('*', (c) => {
    const response =
      sendFile(c, config.webDir, c.req.path === '/' ? 'index.html' : c.req.path) ??
      sendFile(c, config.webDir, 'index.html');
    return response ?? c.text('Ejecuta npm run build.', 503);
  });

  return app;
}
