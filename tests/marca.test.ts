import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import type { BrandState, SkillConversation, SkillTurn, TemplateChat, VisualTemplateState } from '../src/server/domain.ts';
import * as profiles from '../src/server/profiles.ts';
import { login, setup } from './support.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function harness() {
  const asked: ExecutorInput[] = [];
  const next = { current: async (_input: ExecutorInput): Promise<unknown> => ({ message: 'Sin cambios.', brand: null }) };
  const world = setup(async (input) => {
    asked.push(input);
    return next.current(input);
  });
  const app = createApp(world.ctx);
  const cookie = await login(app);
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const response = await app.request(path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as T & { error?: string } };
  };
  const settled = async (chat: string): Promise<SkillTurn> => {
    for (let tick = 0; tick < 100; tick++) {
      const last = (await call<SkillConversation>('GET', `/api/brand/chats/${chat}`)).body.turns.at(-1) as SkillTurn;
      if (last.status !== 'running') return last;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('El turno no terminó.');
  };
  const logo = (profile: string, name = 'logo-principal') =>
    world.ctx.workspace.profile(profile).resources.save([{ kind: 'logo', name, mime: 'image/png', bytes: PNG }])[0];
  const upload = async (name: string, bytes: Uint8Array<ArrayBuffer> | Buffer, profile = 'squai') => {
    const response = await app.request(`/api/brand/referencias?profile=${profile}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { cookie }, body: new Uint8Array(bytes) });
    return { status: response.status, body: (await response.json()) as { name: string; error?: string } };
  };
  return { ...world, app, asked, next, call, settled, logo, upload };
}

test('el manual HTML aporta texto y estilos como datos y requiere aprobación para cambiar el borrador', async () => {
  const { call, settled, next, asked, upload } = await harness();
  const manual = await upload('marca.HTML', Buffer.from('<style>:root{--acento:#ff5a1f}</style><p>Paleta cálida</p><script>evil()</script><img src="https://tracker.test/">'));
  assert.equal(manual.status, 201, manual.body.error);
  const reference = manual.body.name;
  assert.deepEqual((await call<BrandState>('GET', '/api/brand')).body.references, [reference]);
  const chat = (await call<TemplateChat>('POST', '/api/brand/chats')).body.id;
  next.current = async () => ({ message: 'Paleta', brand: { set: [{ id: 'acento', category: 'color', value: '#ff5a1f' }], remove: [] } });
  await call('POST', `/api/brand/chats/${chat}/turns`, { request: 'Extrae el color', revision: 0, reference });
  const proposed = await settled(chat);
  assert.equal(proposed.status, 'proposed', proposed.error ?? '');
  assert.equal(asked[0].noTools, true);
  assert.equal(asked[0].dirs, undefined);
  assert.match(asked[0].prompt, /#ff5a1f/);
  assert.match(asked[0].prompt, /Paleta cálida/);
  assert.doesNotMatch(asked[0].prompt, /evil\(\)|tracker\.test/);
  assert.equal((await call<BrandState>('GET', '/api/brand')).body.revision, 0);
  const applied = await call<BrandState>('POST', `/api/brand/turns/${proposed.id}/apply`, { revision: 0 });
  assert.equal(applied.body.document.entries.find(entry => entry.id === 'acento')?.reference, reference);
});

const tokensOf = (ctx: ReturnType<typeof setup>['ctx'], profile = 'squai') => ctx.workspace.profile(profile).read('templates', 'tokens.css') ?? '';

test('la marca parte del tokens.css del perfil, se crea a mano con todas sus categorías y publicar escribe tokens.css', async () => {
  const { call, ctx, logo } = await harness();
  const initial = (await call<BrandState>('GET', '/api/brand')).body;
  assert.equal(initial.revision, 0);
  const fuente = initial.document.entries.find((entry) => entry.id === 'fuente');
  assert.deepEqual([fuente?.category, fuente?.origin], ['tipografia', 'tokens']);

  const key = logo('squai');
  const entries = [
    ...initial.document.entries,
    { id: 'logo', category: 'logo', value: `recurso:${key.id}-v${key.version}`, origin: 'manual' },
    { id: 'radio', category: 'forma', value: '24px', origin: 'manual' },
    { id: 'espacio', category: 'espaciado', value: '32px', origin: 'manual' },
    { id: 'borde', category: 'borde', value: '2px solid #7c8cff', origin: 'manual' },
    { id: 'sombra', category: 'sombra', value: '0 4px 12px rgba(0,0,0,.2)', origin: 'manual' },
    { id: 'degradado', category: 'degradado', value: 'linear-gradient(135deg, #7c8cff, #0b0b0f)', origin: 'manual' },
    { id: 'textura', category: 'textura', value: 'repeating-linear-gradient(45deg, #fff1 0 2px, transparent 2px 8px)', origin: 'manual' },
    { id: 'reticula', category: 'composicion', value: 'Márgenes amplios; el título arriba a la izquierda. */ </style>', origin: 'manual' },
    { id: 'fotos', category: 'fotografia', value: 'Luz natural, personas reales, sin stock.', origin: 'manual' },
  ];
  const saved = await call<BrandState>('PUT', '/api/brand/draft', { revision: 0, document: { schema: 1, entries } });
  assert.equal(saved.status, 200, saved.body.error);
  assert.equal(saved.body.revision, 1);
  assert.equal(saved.body.published, false);
  assert.equal(tokensOf(ctx).includes('--radio'), false, 'el borrador no llega a tokens.css');

  const published = await call<BrandState>('POST', '/api/brand/publish', { revision: 1 });
  assert.equal(published.body.published, true);
  const css = tokensOf(ctx);
  assert.match(css, /--radio: 24px;/);
  assert.match(css, new RegExp(`--logo: url\\(recurso:${key.id}-v1\\);`));
  assert.match(css, /composicion · reticula: Márgenes amplios; el título arriba a la izquierda\. \* \/ \/style \*\//);
  assert.doesNotMatch(css, /<\/style>/);
  assert.match(css, /fotografia · fotos: Luz natural/);
  // La lámina de muestra embebe los recursos del perfil.
  assert.match(published.body.board, /data:image\/png;base64/);

  for (const bad of ['red; } body { display:none', 'url(https://evil.test/x.png)', '#fff</style>']) {
    const rejected = await call('PUT', '/api/brand/draft', { revision: 1, document: { schema: 1, entries: [{ id: 'x', category: 'color', value: bad }] } });
    assert.equal(rejected.status, 400, bad);
  }
  const unknown = await call('PUT', '/api/brand/draft', { revision: 1, document: { schema: 1, entries: [{ id: 'x', category: 'logo', value: 'recurso:abc-v1' }] } });
  assert.match(unknown.body.error ?? '', /recursos que el perfil no tiene/);
  const stale = await call('PUT', '/api/brand/draft', { revision: 0, document: { schema: 1, entries } });
  assert.equal(stale.status, 409);
});

test('Claude propone la marca desde un manual o una imagen; la persona la aplica o la descarta y se ve la procedencia', async () => {
  const { call, settled, next, asked, upload, ctx } = await harness();
  assert.equal((await upload('virus.exe', new Uint8Array([1]))).status, 400);
  const manual = await upload('Manual de Marca.PDF', new Uint8Array([37, 80, 68, 70]));
  assert.equal(manual.body.name, 'referencia-1.pdf');
  const image = await upload('moodboard.png', PNG);
  assert.equal(image.body.name, 'referencia-2.png');

  const chat = (await call<TemplateChat>('POST', '/api/brand/chats')).body.id;
  const initial = (await call<BrandState>('GET', '/api/brand')).body;
  const fondo = initial.document.entries.find((entry) => entry.id === 'fondo');
  next.current = async () => ({
    message: 'Saqué la paleta y la tipografía del manual.',
    brand: {
      remove: ['superficie'],
      set: [
        fondo,
        { id: 'acento', category: 'color', value: '#ff5a1f', reference: 'referencia-1.pdf' },
        { id: 'fuente', category: 'tipografia', value: "'Poppins', Arial, sans-serif", reference: 'referencia-1.pdf' },
        { id: 'fotos', category: 'fotografia', value: 'Retratos cálidos con fondo neutro.', reference: 'referencia-2.png' },
      ],
    },
  });
  const sent = await call<SkillTurn>('POST', `/api/brand/chats/${chat}/turns`, { request: 'Propón la marca desde el manual', revision: 0, reference: 'referencia-1.pdf' });
  assert.equal(sent.status, 202);
  const proposed = await settled(chat);
  assert.equal(proposed.status, 'proposed', proposed.error ?? '');
  // Claude recibe la marca del perfil, sus recursos y la ruta de la referencia, que puede leer.
  const brief = asked.at(-1) as ExecutorInput;
  assert.match(brief.prompt, /Editas la marca del perfil/);
  assert.match(brief.prompt, /referencia-1\.pdf/);
  assert.ok(brief.dirs?.some((dir) => dir.endsWith('squai')));
  // La propuesta no toca el borrador hasta que la persona la aplica.
  assert.equal((await call<BrandState>('GET', '/api/brand')).body.revision, 0);

  const applied = await call<BrandState>('POST', `/api/brand/turns/${proposed.id}/apply`, { revision: 0 });
  assert.equal(applied.status, 200, applied.body.error);
  const origin = Object.fromEntries(applied.body.document.entries.map((entry) => [entry.id, [entry.origin, entry.reference ?? '']]));
  // Solo cambia lo que la propuesta nombra: lo que omite se conserva y borra solo lo que pide borrar.
  assert.deepEqual(origin, {
    fondo: ['tokens', ''],
    texto: ['tokens', ''],
    'texto-secundario': ['tokens', ''],
    acento: ['claude', 'referencia-1.pdf'],
    fuente: ['claude', 'referencia-1.pdf'],
    fotos: ['claude', 'referencia-2.png'],
  });

  // La persona modifica y aprueba: publicar deja la marca para los usos futuros.
  const edited = applied.body.document.entries.map((entry) => (entry.id === 'acento' ? { ...entry, value: '#ff7a00', origin: 'manual' } : entry));
  await call('PUT', '/api/brand/draft', { revision: 1, document: { schema: 1, entries: edited } });
  await call('POST', '/api/brand/publish', { revision: 2 });
  assert.match(tokensOf(ctx), /--acento: #ff7a00;/);
  assert.match(tokensOf(ctx), /--fuente: 'Poppins'/);

  // Una propuesta inválida falla sin tocar la marca; otra se puede descartar.
  next.current = async () => ({ message: 'Uso una imagen externa.', brand: { set: [{ id: 'fondo', category: 'textura', value: 'url(https://x.test/a.png)' }], remove: [] } });
  await call('POST', `/api/brand/chats/${chat}/turns`, { request: 'Pon una textura', revision: 2 });
  const failed = await settled(chat);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error ?? '', /marca inválida/);
  assert.match(asked.at(-1)?.prompt ?? '', /Conversación anterior:\nPersona: Propón la marca desde el manual/);
  next.current = async () => ({ message: 'Otra paleta.', brand: { set: [{ id: 'fondo', category: 'color', value: '#000000' }], remove: [] } });
  await call('POST', `/api/brand/chats/${chat}/turns`, { request: 'Otra', revision: 2 });
  const other = await settled(chat);
  assert.equal((await call<SkillTurn>('POST', `/api/brand/turns/${other.id}/discard`)).body.status, 'discarded');
  assert.equal((await call<BrandState>('GET', '/api/brand')).body.revision, 2);

  // Restaurar crea una versión nueva con la anterior.
  const restored = await call<BrandState>('POST', '/api/brand/restore', { revision: 2, version: 1 });
  assert.equal(restored.status, 200, restored.body.error);
  assert.deepEqual(restored.body.versions.map((version) => version.restored_from), [1, null]);
  assert.match(tokensOf(ctx), /--acento: #ff7a00;/);
});

test('cambiar la fuente de marca llega a los usos vinculados sin tocar el color local de una portada; restaurar herencia revierte solo esa propiedad', async () => {
  const { call, ctx } = await harness();
  await call('POST', '/api/visual-templates', { name: 'portada' });
  const local = await call<VisualTemplateState>('POST', '/api/visual-templates/portada/draft', {
    revision: 1,
    operations: [{ op: 'update', layer: 'titulo', changes: { style: { color: { brand: 'texto', local: '#ff0000' } } } }],
  });
  assert.equal(local.status, 200, local.body.error);
  await call('POST', '/api/visual-templates/portada/publish', { revision: 2 });
  const html = ctx.workspace.profile('squai').read('templates', 'portada.html') ?? '';
  assert.match(html, /color: #ff0000; font-family: var\(--fuente\)/);

  const brand = (await call<BrandState>('GET', '/api/brand')).body;
  const entries = brand.document.entries.map((entry) => (entry.id === 'fuente' ? { ...entry, value: "'Lora', serif", origin: 'manual' } : entry));
  await call('PUT', '/api/brand/draft', { revision: 0, document: { schema: 1, entries } });
  await call('POST', '/api/brand/publish', { revision: 1 });
  // La plantilla no cambia: hereda la fuente nueva al renderizar y conserva su color local.
  assert.equal(ctx.workspace.profile('squai').read('templates', 'portada.html'), html);
  assert.match(ctx.workspace.profile('squai').tokens(), /--fuente: 'Lora', serif;/);

  const restored = await call<VisualTemplateState>('POST', '/api/visual-templates/portada/draft', {
    revision: 2,
    operations: [{ op: 'update', layer: 'titulo', changes: { style: { color: { brand: 'texto' } } } }],
  });
  assert.match(restored.body.html, /color: var\(--texto\); font-family: var\(--fuente\)/);
  const style = (restored.body.document.formats[0].variants[0].slides[0].layers[0] as { style: Record<string, unknown> }).style;
  assert.deepEqual([style.color, style.font, style.size], [{ brand: 'texto' }, { brand: 'fuente' }, 88]);
});

test('duplicar una plantilla a otro perfil crea una copia independiente vinculada a la marca destino y advierte lo que falta', async () => {
  const { call, ctx, logo } = await harness();
  profiles.create(ctx, { name: 'Ana', type: 'persona' });
  ctx.workspace.profile('ana').write('templates', 'tokens.css', ':root {\n  --fondo: #ffffff;\n  --texto: #111111;\n}\n', 'archivos');
  const mine = logo('squai');
  const theirs = logo('ana');
  const extra = logo('squai', 'sello');
  await call('POST', '/api/visual-templates', { name: 'portada' });
  const draft = await call<VisualTemplateState>('POST', '/api/visual-templates/portada/draft', {
    revision: 1,
    operations: [
      { op: 'create', parent: 'lamina-1', layer: { id: 'marca', type: 'image', name: 'Logo', geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, resource: `recurso:${mine.id}-v1`, fit: 'contain' } },
      { op: 'create', parent: 'lamina-1', layer: { id: 'sello', type: 'image', name: 'Sello', geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, resource: `recurso:${extra.id}-v1`, fit: 'contain' } },
    ],
  });
  assert.equal(draft.status, 200, draft.body.error);
  const pieceBefore = ctx.workspace.profile('squai').read('templates', 'portada.html');

  const copy = await call<VisualTemplateState & { warnings: { brand: string[]; resources: string[] } }>(
    'POST', '/api/visual-templates/portada/duplicate', { profile: 'ana', name: 'portada-ana' },
  );
  assert.equal(copy.status, 201, copy.body.error);
  assert.deepEqual(copy.body.warnings, { brand: ['fuente'], resources: ['sello'] });
  assert.equal(copy.body.active, null);
  assert.equal(copy.body.revision, 1);
  const layers = copy.body.document.formats[0].variants[0].slides[0].layers as { id: string; resource?: string }[];
  assert.equal(layers.find((layer) => layer.id === 'marca')?.resource, `recurso:${theirs.id}-v1`);
  assert.match(copy.body.html, /var\(--texto\)/);

  // Independiente: editar la copia no cambia el original, que conserva su borrador y sus piezas.
  await call('POST', '/api/visual-templates/portada-ana/draft?profile=ana', { revision: 1, operations: [{ op: 'delete', layer: 'marca' }] });
  const original = (await call<VisualTemplateState>('GET', '/api/visual-templates/portada')).body;
  assert.equal(original.revision, 2);
  assert.ok(original.document.formats[0].variants[0].slides[0].layers.some((layer) => layer.id === 'marca'));
  assert.equal(ctx.workspace.profile('squai').read('templates', 'portada.html'), pieceBefore);

  assert.equal((await call('POST', '/api/visual-templates/portada/duplicate', { profile: 'squai', name: 'x' })).status, 400);
  assert.equal((await call('POST', '/api/visual-templates/portada/duplicate', { profile: 'ana', name: 'portada-ana' })).status, 409);
});

test('el editor no puede atribuir a Claude ni a tokens.css un valor que el servidor no registró; deshacer conserva la procedencia', async () => {
  const { call, settled, next } = await harness();
  const chat = (await call<TemplateChat>('POST', '/api/brand/chats')).body.id;
  next.current = async () => ({ message: 'Acento naranja.', brand: { set: [{ id: 'acento', category: 'color', value: '#ff5a1f' }], remove: [] } });
  await call('POST', `/api/brand/chats/${chat}/turns`, { request: 'Cambia el acento', revision: 0 });
  const proposed = await settled(chat);
  const before = (await call<BrandState>('GET', '/api/brand')).body.document;
  const applied = (await call<BrandState>('POST', `/api/brand/turns/${proposed.id}/apply`, { revision: 0 })).body;

  // Una llamada directa declara procedencias falsas: el servidor las guarda como manuales.
  const forged = applied.document.entries.map((entry) =>
    entry.id === 'fondo' ? { ...entry, value: '#123456', origin: 'claude', reference: 'manual.pdf' } : entry.id === 'texto' ? { ...entry, value: '#654321' } : entry,
  );
  const saved = (await call<BrandState>('PUT', '/api/brand/draft', { revision: 1, document: { schema: 1, entries: forged } })).body;
  const origin = (document: BrandState['document']) => Object.fromEntries(document.entries.map((entry) => [entry.id, [entry.origin, entry.reference ?? '']]));
  assert.deepEqual(origin(saved.document), { ...origin(applied.document), fondo: ['manual', ''], texto: ['manual', ''] });

  // Deshacer reenvía documentos anteriores: la procedencia que el servidor registró se conserva.
  const undone = (await call<BrandState>('PUT', '/api/brand/draft', { revision: 2, document: applied.document })).body;
  assert.deepEqual(origin(undone.document), origin(applied.document));
  assert.equal(origin(undone.document).acento[0], 'claude');
  const first = (await call<BrandState>('PUT', '/api/brand/draft', { revision: 3, document: before })).body;
  assert.deepEqual(origin(first.document), origin(before));
});
