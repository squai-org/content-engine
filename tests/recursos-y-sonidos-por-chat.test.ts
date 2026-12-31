/** Lo que ya está en la Biblioteca se sustituye, se retira y se recupera desde el chat, en el perfil o en la General. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Call, PNG, scene } from './chat-support.ts';
import { headlessShell } from './support.ts';

const upload = { kind: 'imagen' as const, name: 'aula.png', mime: 'image/png', bytes: PNG, origin: { type: 'subida' as const } };
const state = (recurso: string, accion: 'retirar' | 'restaurar', version = 0): Call => ['proponer_estado_de_recurso', { recurso, accion, version }];
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 1)]);
const NONE = { titulo: '', descripcion: '', etiquetas: [], animo: '', bpm: 0, duracion: 0, autor: '', licencia: '', atribucion: '', origen: '', quitar: [] as string[] };
const sound = (args: object): Call => ['proponer_sonido', { accion: 'guardar', sonido: '', adjunto: '', enlace: '', tipo: 'musica', ...NONE, ...args }];

async function library() {
  const base = await scene();
  const { ctx, results, say } = base;
  const tell = async (text: string, call: Call) => {
    await say(text, call);
    return JSON.parse(results.at(-1) ?? '');
  };
  const listed = (profile: string) => ctx.workspace.profile(profile).resources.list().map(({ id }) => id);
  const attach = async (name: string, bytes: Buffer) => {
    const id = crypto.randomUUID();
    const { status, body } = await base.call('PUT', `/profiles/squai/attachments/${id}?name=${name}`, undefined, bytes);
    assert.equal(status, 201, JSON.stringify(body));
    return id;
  };
  return { ...base, tell, listed, attach };
}

test('un recurso se retira diciendo dónde se usa y se recupera después', async () => {
  const { ctx, say, cards, decide, agree, tell, listed } = await library();
  const own = ctx.workspace.profile('squai').resources;
  const [saved] = own.save([upload]);
  ctx.workspace.profile('squai').write('templates', 'aula.html', `<img src="recurso:${saved.id}-v1">`, 'archivos');
  const [card] = await cards(await say('Quita la foto del aula', state(`recursos:${saved.id}`, 'retirar')));
  assert.match(card.summary.title, /Retirar «aula\.png» de Squai/);
  assert.match(card.summary.detail, /Sigue en uso en: aula\.html/);
  assert.ok(listed('squai').includes(saved.id), 'espera la confirmación');
  assert.equal((await decide(card.id, 'confirm', 'ana')).status, 404);
  await decide(card.id, 'confirm');
  assert.ok(!listed('squai').includes(saved.id));

  const found = await tell('¿Qué fotos retiré?', ['buscar', { texto: 'aula', seccion: 'sistema' }]);
  const retired = found.resultados.find(({ id }: { id: string }) => id.endsWith(saved.id));
  assert.equal(retired?.detalle, 'retirado');
  await agree('Tráela de vuelta', state(retired.id, 'restaurar'));
  assert.ok(listed('squai').includes(saved.id));
});

test('se vuelve a una versión anterior de un recurso, y lo aprobado conserva la suya', async () => {
  const { ctx, say, cards, agree, tell } = await library();
  const { resources } = ctx.workspace.profile('squai');
  const [{ id }] = resources.save([upload]);
  resources.save([{ ...upload, name: 'aula-nueva.png' }], id);
  const page = await tell('Ábrelo', ['abrir', { id: `recursos:${id}` }]);
  assert.deepEqual(page.historial.map(({ numero }: { numero: number }) => numero), [2, 1]);
  const card = await agree('La de antes', state(`recursos:${id}`, 'restaurar', 1));
  assert.match(card.summary.detail, /versión 1/);
  const [now] = resources.versions(id);
  assert.deepEqual([now.version, now.name], [3, 'aula.png']);
  assert.ok(resources.read(`${id}-v2`).bytes.length, 'la que citaba una pieza sigue');
  assert.deepEqual(await cards(await say('Otra', state(`recursos:${id}`, 'restaurar', 9))), []);
});

test('lo General se retira para todos diciéndolo, y el de otro perfil o el logo no se tocan', async () => {
  const { ctx, results, say, cards, agree, listed } = await library();
  const [general] = ctx.workspace.generalResources.save([upload]);
  const [foreign] = ctx.workspace.profile('ana').resources.save([upload]);
  const [logo] = ctx.workspace.profile('squai').resources.save([{ ...upload, kind: 'logo' }]);
  const card = await agree('Quita la foto común', state(`recursos:${general.id}`, 'retirar'));
  assert.match(card.summary.detail, /todos los perfiles/);
  for (const profile of ['squai', 'ana']) assert.ok(!listed(profile).includes(general.id));
  assert.deepEqual(await cards(await say('La de Ana', state(`recursos:${foreign.id}`, 'retirar'))), []);
  assert.deepEqual(await cards(await say('El logo', state(`recursos:${logo.id}`, 'retirar'))), []);
  assert.match(results.at(-1) ?? '', /proponer_logo/);
});

test('un adjunto se guarda en General o sustituye a un recurso del mismo tipo', { skip: !(process.env.CHROMIUM_PATH ?? headlessShell()) && 'falta el headless shell de playwright' }, async () => {
  const { ctx, results, say, cards, agree, attach } = await library();
  const save = (adjunto: string, extra: object = {}): Call => ['proponer_recurso', { adjunto, tipo: 'imagen', descripcion: '', paquete: '', procedencia: '', condiciones: '', ambito: 'perfil', reemplaza: '', ...extra }];
  const send = async () => {
    const id = await attach('aula.png', PNG);
    return { id, files: [{ id, use: 'recurso' }] };
  };
  const shared = await send();
  const card = await agree('Para todas las marcas', save(shared.id, { ambito: 'general', procedencia: 'https://example.com/fotos', condiciones: 'CC BY 4.0' }), shared.files);
  assert.match(card.summary.detail, /todos los perfiles/);
  const [general] = ctx.workspace.generalResources.list().filter(({ name }) => name === 'aula.png');
  assert.ok(general);

  const next = await send();
  await agree('Cámbiala', save(next.id, { reemplaza: `recursos:${general.id}` }), next.files);
  const [now] = ctx.workspace.generalResources.versions(general.id);
  assert.deepEqual([now.version, now.pack?.terms], [2, 'CC BY 4.0'], 'sustituir no pierde la licencia');
  const other = await send();
  assert.deepEqual(await cards(await say('Que sea ícono', save(other.id, { tipo: 'icono', reemplaza: `recursos:${general.id}` }), other.files)), []);
  assert.match(results.at(-1) ?? '', /mismo tipo/);
});

test('un audio adjunto se guarda en los sonidos con su licencia, se corrige y se borra', async () => {
  const { ctx, results, say, cards, agree, decide, tell, attach } = await library();
  const file = await attach('tema.mp3', MP3);
  const kept = await agree('Guárdalo', sound({ adjunto: file, titulo: 'Tarde', licencia: 'CC0', autor: 'Ana', animo: 'sereno' }), [{ id: file, use: 'recurso' }]);
  assert.match(kept.summary.detail, /todos los perfiles[^]*Licencia: CC0/);
  const [track] = ctx.store.listMusic();
  assert.deepEqual([track.title, track.license, track.mood], ['Tarde', 'CC0', 'sereno']);

  const found = await tell('Búscalo', ['buscar', { texto: 'Tarde' }]);
  const { id } = found.resultados.find(({ titulo }: { titulo: string }) => titulo === 'Tarde');
  assert.match((await tell('Ábrelo', ['abrir', { id }])).contenido, /CC0/);
  await agree('Es de 90 pulsos', sound({ accion: 'corregir', sonido: id, tipo: '', bpm: 90, duracion: 12.5 }));
  await agree('No es de Ana', sound({ accion: 'corregir', sonido: id, tipo: '', quitar: ['autor'] }));
  const { bpm, duration, license, author } = ctx.store.listMusic()[0];
  assert.deepEqual([bpm, duration, license, author], [90, 12.5, 'CC0', ''], 'lo que no se dice queda igual');
  for (const wrong of [{ origen: 'mi disco' }, { quitar: ['titulo'] }]) assert.deepEqual(await cards(await say('Corrige', sound({ accion: 'corregir', sonido: id, tipo: '', ...wrong }))), [], 'se rechaza antes de confirmar');

  const [gone] = await cards(await say('Bórralo', sound({ accion: 'borrar', sonido: id })));
  assert.match(gone.summary.detail, /no se puede recuperar/);
  await decide(gone.id, 'confirm');
  assert.deepEqual(ctx.store.listMusic(), []);
  assert.deepEqual(await cards(await say('Otra vez', sound({ accion: 'borrar', sonido: id }))), []);
  assert.match(results.at(-1) ?? '', /No existe/);
});

test('un sonido de un enlace solo entra de una fuente autorizada', async () => {
  const { ctx, results, say, cards } = await library();
  assert.deepEqual(await cards(await say('Este', sound({ enlace: 'https://example.com/tema.mp3' }))), []);
  assert.match(results.at(-1) ?? '', /fuente autorizada/);
  assert.deepEqual(ctx.store.listMusic(), []);
});
