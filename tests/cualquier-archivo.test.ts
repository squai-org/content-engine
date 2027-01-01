/** Cualquier archivo entra al hilo, llega a la carpeta que ve Claude y lo que él hace vuelve como adjunto (ADR 0369). */
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ExecutorInput } from '../src/server/agents.ts';
import { attachmentFile, saveAttachment } from '../src/server/attachments.ts';
import * as chat from '../src/server/chat.ts';
import { setup, useTool } from './support.ts';

const answer = { respuesta: 'Listo.', piezas: [] };
const posix = { skip: process.platform === 'win32' && 'la consola solo existe en Linux' };

async function scene(turn: (input: ExecutorInput) => Promise<unknown>, works = true) {
  const { ctx } = setup(turn, {}, { adapter: async () => ({ name: 'claude-code', version: 'prueba', models: [], console: works }) });
  const adapter = await ctx.adapter();
  const upload = async (name: string, content: string, profile = 'squai') => (await saveAttachment(ctx, profile, crypto.randomUUID(), name, new Blob([content]).stream() as never)).attachment;
  const say = async (text: string, attachments: { id: string }[] = [], thread?: string) => {
    const body = { text, key: crypto.randomUUID(), refs: [], attachments: attachments.map(({ id }) => ({ id, use: 'referencia' })) };
    const { id } = thread ? chat.send(ctx, 'squai', thread, body, undefined, adapter) : chat.start(ctx, 'squai', body, adapter);
    await ctx.queue.work('chat');
    return chat.view(ctx, 'squai', id);
  };
  return { ctx, upload, say };
}
/** Las rutas que el mensaje le da a Claude para sus adjuntos. */
const paths = ({ prompt }: ExecutorInput) => [...prompt.matchAll(/"ruta":"([^"]+)"/g)].map(([, path]) => path);

test('un archivo de cualquier formato se adjunta y Claude lo encuentra en su ruta, también en el mensaje siguiente', async () => {
  const seen: string[][] = [];
  const { upload, say } = await scene(async (input) => {
    seen.push((input.dirs ?? []).flatMap((dir) => readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf8'))));
    for (const path of paths(input)) assert.ok(input.dirs!.some((dir) => path.startsWith(dir)) && existsSync(path), path);
    assert.equal(paths(input).length > 0, seen.length === 1);
    return answer;
  });
  const [json, raw, none] = [await upload('datos.parquet', 'PARQUET'), await upload('proyecto.fig', 'FIGMA'), await upload('LICENCIA', 'SIN-EXTENSION')];
  const { id } = await say('Mira esto', [json, raw, none]);
  await say('¿Y ahora?', [], id);
  for (const files of seen) assert.deepEqual(files.sort(), ['FIGMA', 'PARQUET', 'SIN-EXTENSION']);
});

test('sin consola, un formato que no se lee llega con su aviso y sin ninguna ruta', async () => {
  const { upload, say } = await scene(async (input) => {
    assert.deepEqual([paths(input), input.dirs], [[], undefined]);
    assert.match(input.prompt, /no puede leer este formato/);
    return answer;
  }, false);
  await say('Mira esto', [await upload('datos.parquet', 'PARQUET')]);
});

test('lo que Claude entrega queda con su respuesta, se descarga y sirve como un adjunto de la persona', posix, async () => {
  let given = '';
  const { ctx, say } = await scene(async (input) => {
    writeFileSync(join(input.drafts!, 'reporte.xlsx'), 'PK\x03\x04-REPORTE');
    const delivered = await useTool(input, 'entregar_archivo', { ruta: join(input.drafts!, 'reporte.xlsx'), nombre: 'Reporte de enero.xlsx' });
    given = delivered.adjunto;
    assert.ok(given, JSON.stringify(delivered));
    // Con otro nombre o contenido pasa por lo mismo que uno que se sube.
    for (const nombre of ['foto.png', '../', 'x'.repeat(201)]) assert.ok((await useTool(input, 'entregar_archivo', { ruta: 'reporte.xlsx', nombre })).error, nombre);
    assert.deepEqual(readdirSync(join(ctx.config.dataDir, 'cache/entregas')), [], 'no queda ninguna copia');
    return answer;
  });
  const { messages } = await say('Hazme el reporte');
  assert.deepEqual(messages.map(({ author, attachments }) => [author, attachments.map(({ id, name }) => [id, name])]), [['persona', []], ['coordinador', [[given, 'Reporte de enero.xlsx']]]]);
  const { folder, file } = attachmentFile(ctx, 'squai', given);
  assert.equal(readFileSync(join(folder, file), 'utf8'), 'PK\x03\x04-REPORTE');
});

test('un archivo entregado se abre en el mismo turno, y lo de un intento que falló no se repite', posix, async () => {
  let attempt = 0;
  const { ctx, say } = await scene(async (input) => {
    attempt += 1;
    writeFileSync(join(input.drafts!, 'notas.md'), 'NOTAS');
    const { adjunto } = await useTool(input, 'entregar_archivo', { ruta: 'notas.md', nombre: 'notas.md' });
    assert.match(JSON.stringify(await useTool(input, 'abrir_adjunto', { adjunto })), /NOTAS/);
    if (attempt === 1) throw new Error('se cortó');
    return answer;
  });
  const failed = await say('Hola');
  assert.deepEqual(failed.messages.flatMap(({ attachments }) => attachments), []);
  chat.retry(ctx, 'squai', failed.id, failed.messages[0].id);
  await ctx.queue.work('chat');
  assert.deepEqual(chat.view(ctx, 'squai', failed.id).messages.map(({ attachments }) => attachments.map(({ name }) => name)), [[], ['notas.md']]);
});

test('no se entrega nada de fuera de su carpeta, aunque un enlace lo ponga dentro', posix, async () => {
  const { say } = await scene(async (input) => {
    const folder = input.drafts!;
    const secret = join(folder, '..', 'secreto.db');
    writeFileSync(secret, 'SECRETO');
    symlinkSync(secret, join(folder, 'enlace.db'));
    linkSync(secret, join(folder, 'duro.db'));
    symlinkSync(join(folder, '..'), join(folder, 'afuera'));
    mkdirSync(join(folder, 'carpeta'));
    for (const ruta of [secret, join(folder, '../secreto.db'), join(folder, 'enlace.db'), join(folder, 'duro.db'), join(folder, 'afuera/secreto.db'), join(folder, 'carpeta'), join(folder, 'no-existe'), '/etc/passwd']) {
      const result = await useTool(input, 'entregar_archivo', { ruta, nombre: 'x.db' });
      assert.match(String(result.error), /carpeta de trabajo/, ruta);
    }
    return answer;
  });
  const { messages } = await say('Hola');
  assert.deepEqual(messages[1].attachments, []);
});

test('quien recibe un encargo también encuentra los adjuntos del hilo', async () => {
  const seen: string[] = [];
  const { ctx, upload, say } = await scene(async (input) => {
    if (input.agent === 'coordinador') {
      await useTool(input, 'encargar_investigacion', { encargo: 'Resume los datos', referencias: [], fuentes: [] });
      return answer;
    }
    seen.push(...(input.dirs ?? []).flatMap((dir) => readdirSync(dir)).filter((name) => input.prompt.includes(name)));
    return { hallazgos: [], resumen: 'x', fuentes: [], informe: 'x', aclaracion: '' };
  });
  await say('Investiga', [await upload('ventas.parquet', 'X')]);
  await ctx.queue.work('encargo');
  await ctx.queue.work();
  assert.equal(seen.length, 1);
  assert.match(seen[0], /ventas\.parquet$/);
});
