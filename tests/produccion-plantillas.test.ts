import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { createApp } from '../src/server/app.ts';
import {
  DEFAULT_FIELDS,
  type FieldDef,
  type Item,
  type Layer,
  type Operation,
  slidesOf,
  starterSlide,
  type TemplateDocument,
  type VisualTemplateState,
} from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import type { PreviewPage } from '../src/server/visual-templates.ts';
import { activate, copies, login, proposal, setup } from './support.ts';

const ANA = { accountId: '2', username: 'Ana Funda', avatar: '', token: 'tok-ana', expiresAt: null };
const DAY = 86400000;

const FIELDS: FieldDef[] = [
  ...DEFAULT_FIELDS,
  { id: 'cta', name: 'Llamada a la acción', kind: 'cta', required: true },
  { id: 'dato', name: 'Dato destacado', kind: 'texto', required: true },
];

const text = (id: string, field: string, y: number, x = 96): Layer => ({
  id,
  type: 'text',
  name: id,
  geometry: { x, y, width: 888, height: 120, rotation: 0 },
  content: { field },
  style: { color: '#111111', font: 'Arial', size: 48, weight: 700, align: 'left' },
});

/**
 * Un perfil con un carrusel visual publicado (portada, desarrollo, cierre con CTA y una lámina de estadísticas con
 * su dato) y un productor simulado: `answers` son sus respuestas en orden (la última se repite) y `calls` lo que
 * recibió Claude.
 */
async function harness() {
  const calls: ExecutorInput[] = [];
  const answers: object[] = [];
  const world = setup(async (input) => {
    calls.push(input);
    return structuredClone(answers.length > 1 ? answers.shift() : answers[0]);
  });
  const app = createApp(world.ctx);
  const headers = { cookie: await login(app), 'content-type': 'application/json' };
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const response = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as T & { error: string } };
  };
  const base = '/api/visual-templates/mi-carrusel';
  let state = (await call<VisualTemplateState>('POST', '/api/visual-templates?profile=squai', { name: 'mi-carrusel', format: 'carrusel' })).body;
  const edit = async (operations: Operation[]) => {
    const response = await call<VisualTemplateState>('POST', `${base}/draft?profile=squai`, { revision: state.revision, operations });
    if (response.status === 200) state = response.body;
    return response;
  };
  const publish = async () => {
    const response = await call<VisualTemplateState>('POST', `${base}/publish?profile=squai`, { revision: state.revision });
    assert.equal(response.status, 200, response.body.error);
    state = response.body;
  };
  const open = async () => {
    state = (await call<VisualTemplateState>('GET', `${base}?profile=squai`)).body;
    return state;
  };
  const [, , cierre] = slidesOf(state.document);
  const stats = starterSlide(state.document, 'estadisticas');
  await edit([{ op: 'fields', fields: FIELDS }]);
  await edit([
    { op: 'slide-create', slide: stats, index: 2 },
    { op: 'create', parent: cierre.id, layer: text('llamado', 'cta', 1000) },
    { op: 'create', parent: stats.id, layer: text('destacado', 'dato', 760) },
  ]);
  await publish();
  activate(world.ctx);
  return { ...world, calls, answers, call, edit, publish, open, current: () => state, base };
}

const designs = (document: TemplateDocument) => Object.fromEntries(slidesOf(document).map((slide) => [slide.kind as string, slide.id]));
const answer = (slides: object[]) => ({ ...proposal, template: 'mi-carrusel.html', slides });
const slide = (title: string, extra: object = {}) => ({ kicker: '', title, body: 'Apoyo.', note: '', source: '', ...extra });
/** El diseño que muestra cada página renderizada: el elegido o, sin elección, el de su lugar. */
const shown = (html: string) => /<body data-posicion="(\w+)" data-diseno="([\w-]*)">/.exec(html)?.slice(1);

test('el productor elige el diseño de cada lámina, completa sus campos y la pieza sale en ese orden en Instagram y en el PDF de LinkedIn', async () => {
  const { ctx, calls, answers, current, rendered, instagram, linkedin, clock } = await harness();
  const kind = designs(current().document);
  // Primero olvida el dato de la lámina de estadísticas y elige un diseño que no existe: el servidor lo devuelve con el motivo.
  answers.push(
    answer([slide('Gancho'), slide('Una cifra', { design: kind.estadisticas }), slide('Otro', { design: 'inventado' }), slide('Cierre', { fields: { cta: 'Escribe GUIA' } })]),
    answer([
      slide('Gancho'),
      slide('Una cifra', { design: kind.estadisticas, fields: { dato: '7 de cada 10' } }),
      slide('Cómo empezar', { design: kind.desarrollo }),
      slide('Cierre', { design: kind.cierre, fields: { cta: 'Escribe GUIA' } }),
    ]),
  );
  instagram.connected = true;
  ctx.store.createProfile({ id: 'ana', name: 'Ana', type: 'persona' });
  ctx.store.saveChannel('ana', 'linkedin', ANA);
  const piece = lifecycle.create(ctx, { title: 'Carrusel con cifras', format: 'carrusel' });
  ctx.store.addPublication(piece.id, 'ana', 'linkedin', { copy: '', first_comment: '' });
  answers.forEach((each) => Object.assign(each, { copies: [...copies('Copy de Instagram'), ...copies('Copy de LinkedIn', 'ana/linkedin')] }));
  await ctx.queue.work();

  // El productor recibe los diseños de la plantilla con los campos que muestra cada uno.
  const producer = calls.filter((input) => input.agent === 'productor');
  assert.equal(producer.length, 2);
  assert.match(producer[0].prompt, new RegExp(`- ${kind.estadisticas} · Estadísticas: title\\* \\(Título, texto\\), source \\(Fuente, texto\\), dato\\* \\(Dato destacado, texto\\)`));
  assert.match(producer[0].prompt, new RegExp(`- ${kind.cierre} · Cierre: title\\* \\(Título, texto\\), note \\(Nota, texto\\), cta\\* \\(Llamada a la acción, cta\\)`));
  assert.match(producer[1].prompt, /Lámina 2 \(Estadísticas\): falta Dato destacado\./);
  assert.match(producer[1].prompt, /Lámina 3: la plantilla no tiene el diseño «inventado»/);

  const item = ctx.store.getItem(piece.id) as Item;
  assert.equal(item.status, 'revision');
  assert.deepEqual(item.spec?.slides.map((each) => each.design ?? null), [null, kind.estadisticas, kind.desarrollo, kind.cierre]);
  // Cada lámina renderizada muestra el diseño elegido, en el orden de la pieza; sin elección, el de su lugar.
  const pages = rendered.slice(-4).map((job) => job.html);
  assert.deepEqual(pages.map(shown), [['first', ''], ['middle', kind.estadisticas], ['middle', kind.desarrollo], ['last', kind.cierre]]);
  assert.match(pages[1], /data-capa="destacado">7 de cada 10</);
  assert.match(pages[3], /data-capa="llamado">Escribe GUIA</);
  assert.deepEqual(rendered.slice(-4).map((job) => [job.width, job.height]), Array(4).fill([1080, 1350]));

  // Aprobada, sale con las mismas láminas en el mismo orden en Instagram y como documento en LinkedIn.
  lifecycle.edit(ctx, piece.id, { status: 'aprobada', scheduled_at: new Date(ctx.now().getTime() + DAY).toISOString() });
  clock.advance(DAY + 60000);
  await lifecycle.publishDue(ctx);
  const [toInstagram] = instagram.published;
  const [toLinkedIn] = linkedin.published;
  assert.equal(toLinkedIn.format, 'carrusel');
  assert.equal(toLinkedIn.title, 'Carrusel con cifras');
  assert.equal(toLinkedIn.files.length, 4);
  assert.deepEqual(toLinkedIn.files, toInstagram.files);
  assert.deepEqual(toLinkedIn.files, item.assets.map((asset) => toInstagram.files.find((file) => file.replaceAll('\\', '/').endsWith(asset))));
});

test('una versión nueva de la plantilla cambia las producciones siguientes y deja intactas las piezas ya producidas', async () => {
  const { ctx, answers, current, edit, publish, rendered, call } = await harness();
  const kind = designs(current().document);
  answers.push(
    answer([slide('Gancho'), slide('Una cifra', { design: kind.estadisticas, fields: { dato: '7 de cada 10' } }), slide('Cómo empezar'), slide('Cierre', { fields: { cta: 'Escribe GUIA' } })]),
  );
  const first = lifecycle.create(ctx, { title: 'Antes', format: 'carrusel' });
  await ctx.queue.work();
  const before = structuredClone(ctx.store.getItem(first.id) as Item);
  const pagesBefore = rendered.map((job) => job.html);
  assert.equal(before.status, 'revision');

  await edit([{ op: 'slide-update', slide: kind.portada, changes: { background: '#ff0066' } }]);
  await publish();
  assert.deepEqual(current().versions.map((version) => version.number), [2, 1]);

  const second = lifecycle.create(ctx, { title: 'Después', format: 'carrusel' });
  await ctx.queue.work();
  // La pieza anterior no se vuelve a renderizar ni cambia: sus láminas son las de la versión 1.
  assert.deepEqual(ctx.store.getItem(first.id), before);
  assert.deepEqual(rendered.slice(0, pagesBefore.length).map((job) => job.html), pagesBefore);
  assert.doesNotMatch(pagesBefore[0], /#ff0066/);
  assert.match(rendered.at(-4)?.html ?? '', /\[data-lamina="[\w-]+"\] \{ background: #ff0066; \}/);
  assert.equal(ctx.store.getItem(second.id)?.status, 'revision');
  // La vista previa con la pieza anterior la muestra en el diseño activo sin modificarla.
  const preview = await call<{ pages: PreviewPage[] }>('POST', '/api/visual-templates/mi-carrusel/preview?profile=squai', { document: current().document, content: { item: first.id } });
  assert.deepEqual(preview.body.pages.map((page) => page.label), ['Lámina 1 · Portada', 'Lámina 2 · Estadísticas', 'Lámina 3 · Desarrollo', 'Lámina 4 · Cierre']);
  assert.deepEqual(ctx.store.getItem(first.id), before);
});

test('el editor muestra la zona segura de cada destino y avisa por separado medidas y márgenes, con una corrección que no toca la versión activa', async () => {
  const { ctx, current, edit, call } = await harness();
  const state = current();
  assert.deepEqual(state.checks, []);
  assert.deepEqual(state.destinations, [
    { network: 'instagram', label: 'Instagram · carrusel', area: { x: 65, y: 68, w: 950, h: 1188 } },
    { network: 'linkedin', label: 'LinkedIn · carrusel', area: { x: 65, y: 108, w: 950, h: 1121 } },
  ]);
  const active = ctx.workspace.profile('squai').read('templates', 'mi-carrusel.html');

  // El título de la portada pegado arriba sale de la zona segura de LinkedIn; la de Instagram la respeta.
  const [portada] = slidesOf(state.document);
  const title = portada.layers.find((layer) => layer.type === 'text' && 'field' in layer.content && layer.content.field === 'title') as Layer;
  await edit([{ op: 'update', layer: title.id, changes: { geometry: { y: 80 } } }]);
  const [margin] = current().checks;
  assert.deepEqual(
    { kind: margin.kind, layer: margin.layer, networks: margin.networks, message: margin.message },
    { kind: 'margen', layer: title.id, networks: ['linkedin'], message: `«${title.name}» (Portada) sale de la zona segura de LinkedIn.` },
  );
  // Un fondo que cubre la lámina no cuenta; una forma decorativa tampoco.
  await edit([{ op: 'create', parent: portada.id, index: 0, layer: { id: 'fondo', type: 'shape', name: 'Fondo', shape: 'rect', fill: '#000000', radius: 0, geometry: { x: -20, y: -20, width: 1200, height: 1400, rotation: 0 } } }]);
  assert.equal(current().checks.length, 1);

  // Corregir mueve la capa dentro de la zona segura de todos los destinos, en el borrador.
  assert.equal((await edit(margin.fix as Operation[])).status, 200);
  assert.deepEqual(current().checks, []);
  assert.equal(current().published, false);
  assert.equal(ctx.workspace.profile('squai').read('templates', 'mi-carrusel.html'), active);

  // Una medida vertical 9:16 no la admite Instagram para un carrusel: aviso de medida, distinto del de márgenes,
  // que con la lámina más alta vuelve a ver el título fuera del margen superior de LinkedIn.
  const tall = structuredClone(current().document);
  tall.formats[0].height = 1920;
  await edit([{ op: 'replace', document: tall }]);
  assert.deepEqual(
    current().checks.map((check) => [check.kind, check.networks, check.message]),
    [
      ['medida', ['instagram'], '1080×1920 no es una medida que admita Instagram para carrusel.'],
      ['margen', ['linkedin'], `«${title.name}» (Portada) sale de la zona segura de LinkedIn.`],
    ],
  );
  assert.equal(ctx.workspace.profile('squai').read('templates', 'mi-carrusel.html'), active);

  // Los campos que faltan se avisan aparte, en la vista previa de cada lámina.
  const empty = await call<{ pages: PreviewPage[] }>('POST', '/api/visual-templates/mi-carrusel/preview?profile=squai', { document: current().document, content: 'vacio' });
  assert.deepEqual(empty.body.pages.map((page) => page.missing), [['Título'], ['Título'], ['Título', 'Dato destacado'], ['Título', 'Llamada a la acción']]);
});

test('abrir, guardar y cambiar una skill no llaman a Claude; el cambio de versión se avisa y las pruebas con IA corren solo si el perfil las activa', async () => {
  const { calls, answers, call, edit, open, current, base } = await harness();
  assert.deepEqual((await open()).checks, []);
  const [portada] = slidesOf(current().document);
  await edit([{ op: 'sample', slide: portada.id, values: { title: 'Muestra propia' } }]);

  // Cambiar la skill de generación del carrusel desde Archivos: el editor avisa que cambió desde la versión activa.
  const skill = (await call<{ content: string }>('GET', '/api/files/skills/carrusel-squai')).body.content;
  assert.equal((await call('PUT', '/api/files/skills/carrusel-squai', { content: `${skill}\n10. Cada título cabe en dos líneas.\n` })).status, 200);
  const [changed] = (await open()).checks;
  assert.equal(changed.kind, 'skill');
  assert.match(changed.message, /^La skill carrusel-squai cambió de versión \(sin versión → v2\) desde la versión activa 1\. .*no un error comprobado\./);
  assert.equal(calls.length, 0);

  // Las pruebas con IA empiezan apagadas: pedir un ejemplo se rechaza sin llamar a Claude.
  assert.deepEqual((await call('GET', '/api/profiles/squai/ai-tests')).body, { enabled: false });
  assert.equal(current().ai_tests, false);
  const off = await call('POST', `${base}/ai-sample?profile=squai`, { document: current().document });
  assert.equal(off.status, 409);
  assert.match(off.body.error, /desactivadas para este perfil/);
  assert.equal(calls.length, 0);

  // Activadas, cada pedido es una sola llamada con las mismas skills del productor y deja muestras, no cambia el diseño.
  assert.deepEqual((await call('PUT', '/api/profiles/squai/ai-tests', { enabled: true })).body, { enabled: true });
  assert.equal((await open()).ai_tests, true);
  assert.equal(calls.length, 0);
  const kind = designs(current().document);
  const generated = {
    slides: [
      { design: kind.portada, values: { title: 'Delegar sin perder el control', kicker: 'Guía' } },
      { design: kind.cierre, values: { title: 'Empieza hoy', cta: 'Escribe GUIA', extra: 'no es un campo' } },
      { design: 'otra', values: { title: 'No existe' } },
    ],
  };
  answers.push(generated);
  const sample = await call<{ operations: Operation[] }>('POST', `${base}/ai-sample?profile=squai`, { document: current().document });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].agent, 'productor');
  assert.match(calls[0].prompt, /Cada título cabe en dos líneas/);
  assert.match(calls[0].prompt, /## diseno-pieza/);
  assert.deepEqual(sample.body.operations, [
    { op: 'sample', slide: kind.portada, values: { title: 'Delegar sin perder el control', kicker: 'Guía' } },
    { op: 'sample', slide: kind.cierre, values: { title: 'Empieza hoy', cta: 'Escribe GUIA' } },
  ]);
  const html = current().html;
  await edit(sample.body.operations);
  assert.equal(current().document.samples?.[kind.cierre]?.cta, 'Escribe GUIA');
  assert.equal(current().html, html);
  assert.equal(calls.length, 1);

  // Publicar con la skill nueva deja de avisar: la versión activa ya se probó con ella.
  assert.equal((await call('POST', `${base}/publish?profile=squai`, { revision: current().revision })).status, 200);
  assert.deepEqual((await open()).checks, []);
  assert.equal(calls.length, 1);
});
