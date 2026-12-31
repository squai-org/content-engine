// La prueba de punta a punta del aislamiento (#245, ADR-0007): Ana y Bruno tienen los mismos documentos, cada uno con su
// señuelo. Se recorren todos los agentes de los dos perfiles; el agente falso reúne todo lo que tiene a mano (el prompt,
// las herramientas de consulta y los archivos que sus permisos dejan leer) y repite en su respuesta lo ajeno que encuentre.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { ConversationView, ItemView } from '../src/server/domain.ts';
import { INITIAL_FILES } from '../src/server/initial-files.ts';
import { deniedReads } from '../src/server/isolation.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as memory from '../src/server/memory.ts';
import { tick } from '../src/server/memory-run.ts';
import * as profiles from '../src/server/profiles.ts';
import { insights, linkedinAccount, login, proposal, reelProposal, setup, slide, useTool, VIDEO_HTML } from './support.ts';

const DECOYS: Record<string, string> = { squai: 'OBSIDIANA', ana: 'ZAFIRO', bruno: 'TOPACIO' };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('imagen')]);
const NOW = '2026-11-15T23:30:00Z';

const filesIn = (dir: string): string[] =>
  readdirSync(dir, { recursive: true }).map(String).map((name) => name.replaceAll('\\', '/')).filter((name) => statSync(join(dir, name)).isFile());

/** Los archivos del workspace que las reglas de esa ejecución dejan leer, y los de las carpetas que recibe aparte. */
function readable(root: string, { profile, dirs = [], writable }: ExecutorInput): string {
  const denied = deniedReads(root, profile).flatMap((rule) => /^Read\(\.\/(.+)\)$/.exec(rule)?.[1] ?? []);
  const own = filesIn(root).filter((file) => !denied.some((pattern) => matchesGlob(file, pattern))).map((file) => join(root, file));
  const others = [...dirs, ...(writable ? [writable] : [])].flatMap((dir) => filesIn(dir).map((file) => join(dir, file)));
  return [...own, ...others].map((file) => readFileSync(file, 'utf8')).join('\n');
}

/** Todo lo que devuelven las herramientas de consulta: cada página de la búsqueda y cada material abierto. */
async function consultable(input: ExecutorInput): Promise<string> {
  if (!input.noTools || !input.servers?.length) return '';
  const read: unknown[] = [];
  for (let page: number | null = 1; page; ) {
    const found = (await useTool(input, 'buscar', { pagina: page })) as { siguiente: number | null; resultados: { id: string }[] };
    read.push(found);
    for (const { id } of found.resultados) read.push(await useTool(input, 'abrir', { id }));
    page = found.siguiente;
  }
  return JSON.stringify(read);
}

async function scene() {
  /** Lo que tuvo a mano cada ejecución, y los señuelos que había. */
  const seen: { agent: string; profile: string | null; prompt: string[]; read: string[] }[] = [];
  let turn: { name: string; args: Record<string, unknown> } | null = null;
  const words = (text: string) => Object.values(DECOYS).filter((word) => text.includes(word));
  const env = setup(async (input) => {
    const entry = { agent: input.agent, profile: input.profile, prompt: words(input.prompt), read: words(readable(root(), input) + (await consultable(input))) };
    seen.push(entry);
    const own = input.profile ? DECOYS[input.profile] : '';
    const leaked = [...new Set([...entry.prompt, ...entry.read])].filter((word) => word !== own).join(' ');
    return respond(input, leaked ? `Se coló ${leaked}.` : 'Sin nada ajeno.');
  });
  const { ctx, clock, instagram } = env;
  const root = () => join(ctx.config.dataDir, 'workspace');

  /** Responde lo que pide el esquema; `said` va en cada texto. */
  async function respond(input: ExecutorInput, said: string): Promise<unknown> {
    const asked = (input.schema as { properties: Record<string, unknown> }).properties;
    const copies = ['ana', 'bruno'].flatMap((id) => ['instagram', 'linkedin'].map((network) => ({ channel: `${id}/${network}`, copy: `Texto. ${said}`, first_comment: said })));
    const idea = { title: `Idea. ${said}`, message: said, pillar: '', format: 'post', service: '', funnel: '', cta: '', hook: '', situation: '', scheduled_at: '2026-11-18T12:00:00-05:00', channels: [] };
    if ('respuesta' in asked) {
      const result = turn && (await useTool(input, turn.name, turn.args));
      return { respuesta: result?.error ?? said, piezas: [] };
    }
    if ('items' in asked) return { items: [idea], research: said };
    if ('idea' in asked) return { aclaracion: '', idea: { ...idea, title: `Idea del chat. ${said}` }, motivo: said, referencias: [] };
    if ('resumen' in asked) {
      const ideas = [{ ...idea, title: `Del plan. ${said}`, motivo: said }];
      return { aclaracion: '', resumen: said, hipotesis: [said], referencias: [], fuentes: [], ...('ideas' in asked ? { desde: '2026-11-16', hasta: '2026-11-22', ideas } : {}) };
    }
    if ('aclaracion' in asked) return { title: `Texto. ${said}`, copy: `Texto. ${said}`, first_comment: said, motivo: said, aclaracion: '' };
    if ('text' in asked) return { ...idea, title: `De la foto. ${said}`, format: 'story', kicker: '', text: 'Así [[trabajamos]]', body: said, copies };
    if ('retiradas' in asked) return { resumen: said, retiradas: [] };
    if ('observaciones' in asked) return { observaciones: [said] };
    if ('propuesta' in asked) return { ...reelProposal, copies };
    // La búsqueda de sonidos y la escucha del MP4 toman la respuesta de siempre (support.ts).
    if ('imports' in asked || 'aprobado' in asked) return {};
    if ('revision' in asked) {
      if (input.writable) writeFileSync(join(input.writable, 'index.html'), VIDEO_HTML.replace('</body>', `${said}</body>`));
      return { copies, revision: said };
    }
    return { ...proposal, copies, slides: 'slides' in asked ? proposal.slides.map((entry) => ({ ...entry, body: said })) : [slide], learning: '', learning_scope: 'global' };
  }

  clock.set(NOW);
  // Quien mira la pieza terminada viene apagado. Quien ayuda corre dentro de Claude Code: lo cubre claude-comprobado.test.ts.
  ctx.workspace.files(null).write('agents', 'critico.md', INITIAL_FILES['.claude/agents/critico.md'].replace('enabled: false', 'enabled: true'), 'archivos');
  instagram.stats = { ...insights, media: [] };
  // Ana es una empresa y Bruno una persona: lo de Ana puede salir también en las cuentas de Bruno, y no al revés.
  for (const [name, type] of [['Ana', 'empresa'], ['Bruno', 'persona']]) {
    const { id } = profiles.create(ctx, { name, type, copyFrom: 'squai' });
    ctx.store.saveChannel(id, 'instagram', { accountId: id, username: id, avatar: '', token: 'tok', expiresAt: null });
    ctx.store.saveChannel(id, 'linkedin', { ...linkedinAccount(ctx.now()), accountId: id });
  }
  // Los mismos documentos en cada perfil, con su señuelo al final y otra versión en su historial; y sus datos de la base.
  for (const [id, word] of Object.entries(DECOYS)) {
    const files = ctx.workspace.profile(id);
    for (const kind of ['bases', 'servicios', 'skills'] as const) {
      const names = new Set([...files.list(kind), ...(kind === 'bases' ? ['voz-y-tono.md', 'ficha.md', 'investigacion.md'] : [])]);
      for (const name of names) {
        // Los personajes son una lista de dibujos, y lo General no es de nadie: solo se marcan los documentos del perfil.
        if (name === 'personajes.md' || files.scope(kind, name) === 'general') continue;
        const text = `${files.read(kind, name) ?? `# ${name}`}\n\nEl dato de esta marca es ${word}.\n`;
        files.write(kind, name, text, 'archivos');
        files.write(kind, name, `${text}\n`, 'archivos');
      }
    }
    // Una nota con el señuelo y otra que se borró: tampoco se lee la de otro en el historial.
    memory.saveByPerson(ctx, id, [{ name: 'dato.md', before: null, after: `El dato es ${word}` }], 'chat');
    files.write('informes', '2026-11-09.md', `# Informe\n\n${word}`, 'informe');
    ctx.store.addLearning({ profile_id: id, text: `Menciona ${word} al cierre`, item_id: null, scope: { kind: 'global', value: '' }, status: 'aprobado' });
    ctx.store.createItem({ profile_id: id, title: `Pieza vieja de ${word}`, message: word, format: 'post' });
  }
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await app.request(`/api/${path}`, { method, headers, body: body === undefined || Buffer.isBuffer(body) ? body as Buffer<ArrayBuffer> : JSON.stringify(body) });
    const data = await response.json();
    assert.ok(response.ok, `${method} ${path} → ${JSON.stringify(data)}`);
    return data as T;
  };
  const drain = async () => {
    for (const lane of [undefined, 'chat', 'encargo', 'memoria'] as const) while (await ctx.queue.work(lane));
  };
  const threads: Record<string, string> = {};
  const say = async (profile: string, text: string, next: typeof turn) => {
    turn = next;
    const base = `profiles/${profile}/conversations`;
    const view = await api<ConversationView>('POST', threads[profile] ? `${base}/${threads[profile]}/messages` : base, { text, key: crypto.randomUUID(), refs: [] });
    threads[profile] = view.id;
    await drain();
    return api<ConversationView>('GET', `${base}/${view.id}`);
  };
  return { ctx, clock, seen, api, drain, say, root };
}

test('con dos perfiles de documentos iguales, el señuelo ajeno no llega a ningún agente ni a lo que responde', async () => {
  const { ctx, clock, seen, api, drain, say } = await scene();
  ctx.store.setPlannerProfiles(['ana', 'bruno']);
  ctx.store.enqueue('plan', 'planner', null);
  await drain();

  for (const [own, other] of [['ana', 'bruno'], ['bruno', 'bruno']]) {
    const both = [...new Set([own, other])].map((profile_id) => ({ profile_id, network: 'instagram' as const }));
    // Un carrusel y un video, los de Ana también en la cuenta de Bruno: preproducción, producción, ajustes y otro copy.
    for (const format of ['carrusel', 'motion'] as const) {
      const { id } = lifecycle.create(ctx, { title: `Un ${format}`, format, profile_id: own }, both);
      await drain();
      if (format === 'motion') lifecycle.approve(ctx, id);
      await drain();
      assert.equal(ctx.store.getItem(id)?.status, 'revision', JSON.stringify(ctx.store.listEvents(id)));
      lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Otro ritmo' }, { target: 'copy', text: 'Más corto' }] });
      await drain();
      lifecycle.edit(ctx, id, { status: 'ajustes', annotations: [{ target: 'copy', text: 'Más directo' }] });
      await drain();
      assert.equal(ctx.store.getItem(id)?.status, 'revision', JSON.stringify(ctx.store.listEvents(id)));
      assert.ok(ctx.store.listPublications(id).every(({ copy }) => copy), 'cada cuenta tiene su copy');
    }
    // Una pieza que nace de una foto: la completa el planner por pieza y el productor ubica el texto.
    const photo = await api<ItemView>('POST', `items/from-photo?name=foto.png&profile=${own}`, PNG);
    await drain();
    assert.match(ctx.store.getItem(photo.id)?.title ?? '', /^De la foto/, JSON.stringify(ctx.store.listEvents(photo.id)));
    lifecycle.approve(ctx, photo.id);
    await drain();
    // El chat y sus encargos: una idea, un texto y la corrección de ese texto, el de Ana en la cuenta de Bruno.
    await say(own, 'Dame una idea', { name: 'encargar_idea', args: { encargo: 'Una idea', referencias: [] } });
    // Investigar, planear y volver pieza una idea del plan.
    await say(own, 'Solo investiga', { name: 'encargar_investigacion', args: { encargo: 'Qué dicen las bases', referencias: [] } });
    const planned = await say(own, 'Planea la semana', { name: 'encargar_plan', args: { encargo: 'Del 16 al 22', referencias: [] } });
    const { id: planId } = planned.messages.at(-1)!.cards[0];
    const chosen = await say(own, 'Crea la primera', { name: 'crear_piezas', args: { plan: planId, ideas: [{ numero: 1, formato: '', indicacion: '' }] } });
    assert.equal(ctx.store.listItems().filter(({ profile_id, title }) => profile_id === own && title.startsWith('Del plan')).length, 1, JSON.stringify(chosen.messages.at(-1)));
    const { messages } = await say(own, 'Un texto', { name: 'encargar_texto', args: { encargo: 'Un texto', referencias: [] } });
    const card = messages.at(-1)!.cards[0] as { piece?: { id: string } | null };
    const text = card.piece?.id as string;
    assert.ok(text, JSON.stringify(messages.at(-1)));
    lifecycle.activateChannel(ctx, text, other, 'linkedin');
    lifecycle.editPublication(ctx, text, other, 'linkedin', { copy: 'Lo que escribió la persona.' });
    const corrected = await say(own, 'Más corto', { name: 'corregir_texto', args: { pieza: text, canal: `${other}/linkedin`, version: 0, pedido: 'Más corto' } });
    assert.equal((corrected.messages.at(-1)!.cards[0] as { status: string }).status, 'hecho', JSON.stringify(corrected.messages.at(-1)));
  }

  // Lo que pasó con sus piezas se anota en la memoria de cada uno.
  clock.advance(2 * 60 * 60 * 1000);
  tick(ctx);
  await drain();

  const runs = seen.filter(({ profile }) => profile !== null);
  const label = ({ agent, profile }: (typeof seen)[number]) => `${agent} de ${profile}`;
  assert.deepEqual([...new Set(runs.map(label))].sort(), ['coordinador', 'critico', 'memoria', 'planner', 'productor', 'revisor'].flatMap((agent) => [`${agent} de ana`, `${agent} de bruno`]).sort());
  for (const entry of runs) {
    const own = [DECOYS[entry.profile as string]];
    assert.deepEqual(entry.prompt.filter((word) => !own.includes(word)), [], `prompt del ${label(entry)}`);
    assert.deepEqual(entry.read, own, `lecturas del ${label(entry)}`);
  }
  for (const entry of seen.filter(({ profile }) => profile === null)) assert.deepEqual([entry.prompt, entry.read], [[], []], `${entry.agent} sin perfil`);
  // Cada agente recibió o pudo leer el dato de su perfil en el prompt: la prueba no pasa por no traer nada.
  for (const agent of ['planner', 'productor', 'revisor']) assert.ok(runs.some((entry) => entry.agent === agent && entry.prompt.length), agent);

  // Lo que respondieron quedó guardado en las piezas, los hilos y los informes.
  const answers = JSON.stringify([
    ctx.store.listItems().map((item) => [item, ctx.store.listPublications(item.id)]),
    ...(await Promise.all(['ana', 'bruno'].map((id) => api('GET', `profiles/${id}/conversations`)))),
  ]);
  assert.match(answers, /Sin nada ajeno\./);
  assert.doesNotMatch(answers, /Se coló/);
});
