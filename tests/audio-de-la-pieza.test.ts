import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import type { Item, SoundSource } from '../src/server/domain.ts';
import * as lifecycle from '../src/server/lifecycle.ts';
import * as sounds from '../src/server/sounds.ts';
import { compositionFolder } from '../src/server/composicion.ts';
import { applyWorkspaceUpdates } from '../src/server/workspace-updates.ts';
import { assetText } from '../src/server/workspace-updates/assets.ts';
import { WORKSPACE_UPDATES } from '../src/server/workspace-updates/index.ts';
import { copies, MP3, reelProposal, setup } from './support.ts';

/** Lo que el productor busca: sonidos de Sonidos por id y candidatos externos con su procedencia. */
type Candidate = { url: string; kind: 'musica' | 'efecto'; title: string; author: string; license: string; attribution: string; page: string };
type Search = { local: string[]; imports: Candidate[]; notas: string; sin_musica?: boolean };

const search = (local: string[], imports: Candidate[] = []): Search => ({ local, imports, notas: 'Busqué por intención, duración y ritmo.' });

const candidate = (url: string, extra: Partial<Candidate> = {}): Candidate => ({
  url, kind: 'musica', title: 'Tema encontrado', author: 'Autora', license: 'CC0 1.0', attribution: '', page: 'https://freesound.org/s/1/', ...extra,
});

const html = (sounds: string[]) => '<!doctype html><html><head></head><body><div data-composition-id="root"></div>' +
  `${sounds.map((path) => `<audio src="${path}"></audio>`).join('')}</body></html>`;

/**
 * Un perfil con composición nativa (144) y audio autónomo (145). El productor falso responde según el turno: la
 * búsqueda de sonidos (con red, sin carpeta), la composición (en su carpeta, sin red) y la escucha del MP4.
 */
function audioSetup(options: {
  searches: (input: ExecutorInput, turn: number) => Search;
  source?: SoundSource;
  heard?: { aprobado: boolean; revision: string }[];
}) {
  const searchInputs: ExecutorInput[] = [];
  const composeInputs: ExecutorInput[] = [];
  const listenInputs: ExecutorInput[] = [];
  const fetched: string[] = [];
  const heard = [...(options.heard ?? [])];
  const env = setup(
    async (input) => {
      const properties = (input.schema as { properties?: Record<string, unknown> }).properties ?? {};
      if ('imports' in properties) {
        searchInputs.push(input);
        return options.searches(input, searchInputs.length);
      }
      if ('aprobado' in properties) {
        listenInputs.push(input);
        return heard.shift() ?? { aprobado: true, revision: 'La música suena bajo el texto y el golpe cae en la transición.' };
      }
      if (!input.writable) return reelProposal;
      composeInputs.push(input);
      const { writable } = input;
      // La composición usa la primera música y el primer efecto de su carpeta.
      const staged = ['musica', 'efectos'].flatMap((kind) => {
        const dir = join(writable, 'audio', kind);
        return existsSync(dir) ? readdirSync(dir).slice(0, 1).map((file) => `audio/${kind}/${file}`) : [];
      });
      writeFileSync(join(writable, 'index.html'), html(staged));
      return { copies: copies('Copy del motion'), revision: 'Revisé texto y audio.', learning: '', learning_scope: 'formato' };
    },
    {},
    {
      soundSource: async (url) => {
        fetched.push(url);
        if (!options.source) throw new Error('Sin red en esta prueba.');
        return options.source(url);
      },
    },
  );
  applyWorkspaceUpdates(env.ctx, WORKSPACE_UPDATES.filter((update) => update.number === 144 || update.number === 145));
  return { ...env, searchInputs, composeInputs, listenInputs, fetched };
}

async function approvedMotion(ctx: ReturnType<typeof setup>['ctx']): Promise<Item> {
  const item = lifecycle.create(ctx, { title: 'Una idea', format: 'motion', service: 'One', cta: 'Diagnóstico' });
  await ctx.queue.work();
  assert.equal(ctx.store.getItem(item.id)?.status, 'preproduccion');
  lifecycle.approve(ctx, item.id);
  await ctx.queue.work();
  return ctx.store.getItem(item.id) as Item;
}

const body = () => new Response(MP3).body as ReadableStream;

test('una selección adecuada de Sonidos se reutiliza sin acceso externo y solo esa se prepara en la carpeta', async () => {
  let calmo = '';
  const env = audioSetup({ searches: () => search([calmo]) });
  const { ctx } = env;
  calmo = (await sounds.importSound(ctx, { name: 'calmo.mp3', title: 'Tema calmo', tags: ['calma'], duration: 30, bpm: 90 }, body())).id;
  await sounds.importSound(ctx, { name: 'otro.mp3', title: 'Otro tema', tags: ['épico'] }, body());

  const item = await approvedMotion(ctx);

  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(env.searchInputs.length, 1);
  // La búsqueda ve el catálogo con lo que sirve para elegir: intención (etiquetas), duración y ritmo.
  const prompt = env.searchInputs[0].prompt;
  assert.ok(prompt.includes(calmo));
  assert.match(prompt, /Tema calmo/);
  assert.match(prompt, /calma/);
  assert.match(prompt, /30 s/);
  assert.match(prompt, /90 BPM/);
  // Buscar sí tiene red, pero no escribe en la carpeta de composición.
  assert.ok(env.searchInputs[0].tools.includes('WebSearch'));
  assert.equal(env.searchInputs[0].writable, undefined);
  // Nada salió a buscar afuera.
  assert.deepEqual(env.fetched, []);
  // Solo la música elegida está en la carpeta del productor.
  const folder = env.composeInputs[0].writable as string;
  assert.deepEqual(readdirSync(join(folder, 'audio', 'musica')), ['tema-calmo.mp3']);
  assert.match(env.composeInputs[0].prompt, /audio\/musica\/tema-calmo\.mp3/);
  // La versión recuerda qué sonidos usó.
  assert.deepEqual(item.spec?.sounds, [calmo]);
});

test('con Sonidos vacío: una consulta sin resultados, una fuente caída y un candidato sin licencia llevan a otra alternativa que se importa con procedencia', async () => {
  const env = audioSetup({
    searches: (_input, turn) => {
      if (turn === 1) return search([]);
      return search([], [
        candidate('https://cdn.pixabay.com/caido.mp3'),
        candidate('https://cdn.pixabay.com/sin-licencia.mp3', { license: '' }),
        candidate('https://cdn.pixabay.com/bueno.mp3', { title: 'Pulso suave', author: 'Ana', license: 'Pixabay Content License', attribution: 'Ana / Pixabay' }),
      ]);
    },
    source: async (url) => {
      if (url.includes('caido')) throw new Error('503 Service Unavailable');
      return body();
    },
  });
  const item = await approvedMotion(env.ctx);

  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(env.searchInputs.length, 2);
  // La segunda búsqueda sabe que la primera no encontró nada.
  assert.match(env.searchInputs[1].prompt, /sin música utilizable/);
  // El servidor descargó solo candidatos con licencia, nunca el que no la tenía.
  assert.deepEqual(env.fetched, ['https://cdn.pixabay.com/caido.mp3', 'https://cdn.pixabay.com/bueno.mp3']);
  const [imported] = env.ctx.store.listSounds();
  assert.equal(imported.title, 'Pulso suave');
  assert.deepEqual(item.spec?.sounds, [imported.id]);
  const origin = env.ctx.store.soundImports(imported.id)[0];
  assert.equal(origin.author, 'Ana');
  assert.equal(origin.license, 'Pixabay Content License');
  assert.equal(origin.attribution, 'Ana / Pixabay');
  assert.equal(origin.source, 'https://cdn.pixabay.com/bueno.mp3');
  assert.deepEqual(readdirSync(join(env.composeInputs[0].writable as string, 'audio', 'musica')), ['pulso-suave.mp3']);
});

test('un candidato de una fuente no autorizada no se descarga y se busca otro', async () => {
  const env = audioSetup({
    searches: (_input, turn) => search([], [turn === 1 ? candidate('https://ejemplo.com/tema.mp3') : candidate('https://cdn.pixabay.com/tema.mp3')]),
    source: async () => body(),
  });
  const item = await approvedMotion(env.ctx);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.deepEqual(env.fetched, ['https://cdn.pixabay.com/tema.mp3']);
  assert.match(env.searchInputs[1].prompt, /ejemplo\.com/);
});

test('el mismo archivo importado otra vez, aunque cambie de nombre, reutiliza el sonido sin duplicarlo', async () => {
  const env = audioSetup({
    searches: (_input, turn) => search([], [candidate(`https://cdn.pixabay.com/${turn}-tema.mp3`, { title: turn === 1 ? 'Tema' : 'Tema renombrado' })]),
    source: async () => body(),
  });
  const first = await approvedMotion(env.ctx);
  const second = await approvedMotion(env.ctx);
  assert.equal(second.status, 'revision', second.error ?? '');
  assert.equal(env.ctx.store.listSounds().length, 1);
  assert.deepEqual(first.spec?.sounds, second.spec?.sounds);
});

test('una caída general conserva la pieza en producción y la cola reanuda la búsqueda sin pedir música ni entregar silencio', async () => {
  let down = true;
  const env = audioSetup({
    searches: () => search([], [candidate('https://cdn.pixabay.com/tema.mp3')]),
    source: async () => {
      if (down) throw new Error('getaddrinfo ENOTFOUND');
      return body();
    },
  });
  const item = lifecycle.create(env.ctx, { title: 'Una idea', format: 'motion', service: 'One', cta: 'Diagnóstico' });
  await env.ctx.queue.work();
  lifecycle.approve(env.ctx, item.id);
  await env.ctx.queue.work();
  // Primer intento agotado: la pieza sigue en producción y el trabajo vuelve a la cola, sin componer ni renderizar.
  const waiting = env.ctx.store.getItem(item.id) as Item;
  assert.equal(waiting.status, 'produciendo');
  assert.equal(env.composeInputs.length, 0);
  assert.equal(env.folderRenders.length, 0);
  assert.equal(env.ctx.store.latestJob(item.id)?.status, 'queued');
  const searches = env.searchInputs.length;

  down = false;
  env.clock.advance(60 * 60_000);
  await env.ctx.queue.work();
  const done = env.ctx.store.getItem(item.id) as Item;
  assert.equal(done.status, 'revision', done.error ?? '');
  // La búsqueda reanudada sabe qué falló antes.
  assert.match(env.searchInputs[searches].prompt, /ENOTFOUND/);
  assert.equal(env.folderRenders.length, 1);
});

test('el productor escucha el MP4: si el audio no está bien vuelve a componer, y su comprobación queda en la revisión', async () => {
  let calmo = '';
  const env = audioSetup({
    searches: () => search([calmo]),
    heard: [{ aprobado: false, revision: 'El golpe llega tarde a la transición.' }, { aprobado: true, revision: 'Ahora el golpe cae en la transición.' }],
  });
  calmo = (await sounds.importSound(env.ctx, { name: 'calmo.mp3', title: 'Tema calmo' }, body())).id;
  const item = await approvedMotion(env.ctx);
  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(env.listenInputs.length, 2);
  assert.match(env.listenInputs[0].prompt, /Nivel RMS/);
  assert.ok(!env.listenInputs[0].tools.includes('WebSearch'));
  assert.equal(env.composeInputs.length, 2);
  assert.match(env.composeInputs[1].prompt, /El golpe llega tarde/);
  const delivery = compositionFolder(env.ctx.config).delivery(item.id, 1);
  assert.match(delivery?.review ?? '', /Ahora el golpe cae en la transición/);
});

test('si la marca o la propuesta piden un video sin música, el productor lo dice y la pieza sale sin ella', async () => {
  let golpe = '';
  const env = audioSetup({ searches: () => ({ ...search([golpe]), sin_musica: true }) });
  await sounds.importSound(env.ctx, { name: 'tema.mp3', title: 'Tema' }, body());
  golpe = (await sounds.importSound(env.ctx, { name: 'golpe.mp3', title: 'Golpe', kind: 'efecto' }, new Response(Buffer.concat([MP3, Buffer.from('golpe')])).body as ReadableStream)).id;

  const item = await approvedMotion(env.ctx);

  assert.equal(item.status, 'revision', item.error ?? '');
  assert.equal(env.searchInputs.length, 1, 'no insiste en buscar música');
  assert.match(env.searchInputs[0].prompt, /`sin_musica`/);
  assert.ok(!existsSync(join(env.composeInputs[0].writable as string, 'audio', 'musica', 'tema.mp3')), 'no se le ofrece la música que la marca no quiere');
  assert.deepEqual(item.spec?.sounds, [golpe]);
});

/** Un sonido distinto de los demás: el mismo contenido no se importa dos veces. */
const other = (text: string) => new Response(Buffer.concat([MP3, Buffer.from(text)])).body as ReadableStream;
/** Los datos que el encargo da de los últimos videos, uno por línea. */
const recentLines = (prompt: string) => (prompt.split('Sonidos de los últimos videos del perfil')[1] ?? '').split('\n\n')[0].split('\n').slice(1).map((line) => JSON.parse(line));

test('quien elige los sonidos y quien compone saben qué sonó en los últimos videos del perfil', async () => {
  const chosen: string[][] = [];
  const env = audioSetup({ searches: () => search(chosen.shift() ?? []) });
  const calmo = (await sounds.importSound(env.ctx, { name: 'calmo.mp3', title: 'Tema calmo' }, body())).id;
  const golpe = (await sounds.importSound(env.ctx, { name: 'golpe.mp3', title: 'Aaa golpe', kind: 'efecto' }, other('golpe'))).id;
  const vivo = (await sounds.importSound(env.ctx, { name: 'vivo.mp3', title: 'Tema vivo' }, other('vivo'))).id;
  chosen.push([calmo, golpe], [vivo]);

  await approvedMotion(env.ctx);
  await approvedMotion(env.ctx);

  assert.deepEqual(recentLines(env.searchInputs[0].prompt), [], 'el primer video no tiene con qué compararse');
  for (const { prompt } of [env.searchInputs[1], env.composeInputs[1]]) {
    const [first, ...rest] = recentLines(prompt);
    assert.deepEqual(rest, [], 'la pieza no se compara consigo misma');
    assert.deepEqual([...first.elegidos].sort(), [`${calmo} · Tema calmo`, `${golpe} · Aaa golpe`].sort());
    assert.deepEqual(first.suenan, ['audio/musica/tema-calmo.mp3', 'audio/efectos/aaa-golpe.mp3']);
  }
});

test('un ajuste dice con qué sonaba el video y avisa si uno de esos sonidos ya no está en Sonidos', async () => {
  const chosen: string[][] = [];
  const env = audioSetup({ searches: () => search(chosen.shift() ?? []) });
  const calmo = (await sounds.importSound(env.ctx, { name: 'calmo.mp3', title: 'Tema calmo' }, body())).id;
  const vivo = (await sounds.importSound(env.ctx, { name: 'vivo.mp3', title: 'Tema vivo' }, other('vivo'))).id;
  chosen.push([calmo], [vivo]);
  const item = await approvedMotion(env.ctx);
  env.ctx.store.removeMusic(calmo);

  lifecycle.edit(env.ctx, item.id, { status: 'ajustes', annotations: [{ target: 'general', text: 'Mejora las transiciones' }] });
  await env.ctx.queue.work();

  const adjusted = env.ctx.store.getItem(item.id) as Item;
  assert.equal(adjusted.status, 'revision', adjusted.error ?? '');
  const previous = JSON.parse(env.searchInputs[1].prompt.split('Sonidos de la versión anterior:\n')[1].split('\n')[0]);
  assert.deepEqual(previous, { elegidos: [], ya_no_estan_en_sonidos: [calmo], suenan: ['audio/musica/tema-calmo.mp3'] });
  const events = env.ctx.store.listJobEvents(env.ctx.store.latestJob(item.id)?.id ?? '');
  assert.ok(events.some(({ name, body }) => name === 'Sonidos de la versión anterior que ya no están en Sonidos' && body === calmo));
});

test('la actualización 288 escribe en las skills cuándo variar y cuándo conservar los sonidos, una vez', () => {
  const { ctx } = setup(async () => null, {}, { updates: [144, 145, 249] });
  const general = ctx.workspace.files(null);
  const update = WORKSPACE_UPDATES.filter(({ number }) => number === 288);
  general.write('skills', 'audio-de-la-pieza', assetText('249-audio-de-la-pieza.md'), 'archivos');
  general.write('skills', 'composicion-hyperframes', assetText('249-composicion-hyperframes.md'), 'archivos');
  applyWorkspaceUpdates(ctx, update);
  applyWorkspaceUpdates(ctx, update);

  const audio = general.read('skills', 'audio-de-la-pieza') as string;
  assert.equal(audio.split('## Variar').length, 2);
  assert.match(audio, /No repitas la música/);
  assert.match(audio, /conserva la música y los efectos de la versión anterior/);
  assert.match(audio, /si lo que sirve ya sonó en los últimos videos/);
  assert.match(audio, /sin repetir lo que sonó en los últimos videos, no hace falta salir/);
  assert.match(general.read('skills', 'composicion-hyperframes') as string, /usa el que no se oyó/);
});

test('la actualización 288 no toca la skill de audio que ya dice cómo variar', () => {
  const { ctx } = setup(async () => null, {}, { updates: [144, 145, 249] });
  const general = ctx.workspace.files(null);
  const mine = '# Audio\n\nSolo si Sonidos no tiene algo que sirva.\n\n## Variar\n\nSiempre la misma canción.\n';
  general.write('skills', 'audio-de-la-pieza', mine, 'archivos');
  applyWorkspaceUpdates(ctx, WORKSPACE_UPDATES.filter(({ number }) => number === 288));
  assert.equal(general.read('skills', 'audio-de-la-pieza'), mine);
});
