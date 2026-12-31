/** Lo que cuenta la tarjeta de un cambio de archivos: se entiende sin leer el código, y el texto exacto queda aparte. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Call, scene } from './chat-support.ts';

type Edit = { archivo: string; anterior?: string; instruccion?: string; restaurar?: number; borrar?: boolean };
const change = (cambios: Edit[], conflicto = ''): Call => [
  'proponer_cambio',
  { alcance: 'todo', conflicto, cambios: cambios.map((edit) => ({ anterior: '', seccion: '', instruccion: '', restaurar: 0, borrar: false, ...edit })) },
];
const TOKENS = 'templates/tokens.css';
const VIDEO = 'bases/DESIGN.md';

async function brandScene() {
  const chat = await scene();
  const files = chat.ctx.workspace.profile('squai');
  files.write('templates', 'tokens.css', "/* Panel. */\n:root {\n  --acento: #7c8cff;\n  --fuente: 'Inter', sans-serif;\n  --radio: 8px;\n}\n", 'archivos');
  files.write('bases', 'DESIGN.md', '---\ncolors: {}\ntypography:\n  family: "Inter"\n---\n\n# Marca\n', 'archivos');
  const propose = async (cambios: Edit[], conflicto?: string) => (await chat.cards(await chat.say('Cambia esto', change(cambios, conflicto))))[0];
  return { ...chat, files, propose };
}

test('los mismos colores en imagen y video son una sola fila, con su nombre y sin código', async () => {
  const { propose } = await brandScene();
  const { summary } = await propose([
    { archivo: TOKENS, anterior: '/* Panel. */', instruccion: '/* Paleta. */\n:root {\n  --color-grass: #0B9D4A;\n  --color-river: #3F6BB4;\n}\n\n/* Panel. */' },
    { archivo: VIDEO, anterior: 'colors: {}', instruccion: 'colors:\n  grass: "#0B9D4A"\n  river: "#3F6BB4"' },
  ]);
  assert.equal(summary.title, 'Cambiar los colores de Squai');
  const { rows, notes, texts } = summary.change!;
  assert.deepEqual(rows, [{
    title: 'Colores y tipografía y Marca de video', kind: 'templates', font: null,
    colors: [{ name: 'grass', before: null, value: '#0B9D4A' }, { name: 'river', before: null, value: '#3F6BB4' }],
    headline: '2 colores nuevos en imágenes y video', line: 'grass y river',
  }]);
  assert.deepEqual(notes, ['Las piezas en curso no cambian.']);
  assert.deepEqual(texts.map(({ title }) => title), ['Colores y tipografía', 'Marca de video']);
  assert.match(texts[0].fragments[0][1], /--color-grass: #0B9D4A;/);
});

test('de un color que cambia se dice el de antes, y la tipografía y los demás ajustes se cuentan', async () => {
  const { propose } = await brandScene();
  const { summary } = await propose([{ archivo: TOKENS, anterior: "--acento: #7c8cff;\n  --fuente: 'Inter', sans-serif;\n  --radio: 8px;", instruccion: "--acento: #ff5500;\n  --fuente: 'Lora', serif;\n  --radio: 12px;" }]);
  const [row] = summary.change!.rows;
  assert.deepEqual(row.colors, [{ name: 'acento', before: '#7c8cff', value: '#ff5500' }]);
  assert.deepEqual([row.font, row.headline, row.line], ['Lora', '1 color cambia, tipografía Lora y 1 ajuste más en imágenes', '']);
  // Un cambio que no toca colores ni letra no se hace pasar por uno.
  const { summary: radius } = await propose([{ archivo: TOKENS, anterior: '--radio: 8px;', instruccion: '--radio: 16px;' }]);
  assert.equal(radius.title, 'Cambiar Colores y tipografía de Squai');
  assert.deepEqual(radius.change!.rows.map(({ colors, headline, line }) => [colors, headline, line]), [[[], '1 cambio', '']]);
});

test('de un documento se lee la frase nueva sin sus marcas, y el conflicto va primero', async () => {
  const { propose } = await brandScene();
  const { summary } = await propose([{ archivo: 'bases/voz-y-tono.md', anterior: 'Tono formal.', instruccion: '## Humor\n\n- **Ironía** seca, como en [la guía](https://ejemplo.com).' }], 'La guía pide seriedad.');
  assert.deepEqual(summary.change!.rows.map(({ headline, line }) => [headline, line]), [['1 cambio', 'Ironía seca, como en la guía.']]);
  assert.deepEqual(summary.change!.notes, ['Choca con la guía: La guía pide seriedad.', 'Las piezas en curso no cambian.']);
  const { summary: less } = await propose([{ archivo: 'bases/voz-y-tono.md', anterior: 'Tono formal.' }]);
  assert.deepEqual(less.change!.rows.map(({ headline, line }) => [headline, line]), [['Se quita texto', 'Se quita: Tono formal.']]);
});

test('un ajuste de un agente se dice con palabras y avisa que rige en lo que está en marcha', async () => {
  const { propose } = await brandScene();
  const { summary } = await propose([{ archivo: 'agents/revisor.md', anterior: 'maxTurns: 20', instruccion: 'maxTurns: 40' }]);
  assert.deepEqual(summary.change!.rows.map(({ line }) => line), ['Máximo de turnos: de 20 a 40']);
  assert.deepEqual(summary.change!.notes, ['Afecta a todos los perfiles.', 'Los ajustes del agente rigen también en las piezas en curso.']);
});

test('lo que se restaura o se retira dice qué pasa, y deshacerlo queda dicho', async () => {
  const { files, propose, decide, call, cards, say } = await brandScene();
  files.write('bases', 'icp.md', 'Uno.\n', 'archivos');
  files.write('bases', 'icp.md', 'Dos.\n', 'archivos');
  const old = files.versions('bases', 'icp.md')[1].id;
  const { summary } = await propose([{ archivo: 'bases/icp.md', restaurar: old }]);
  const [row] = summary.change!.rows;
  assert.match(row.headline, new RegExp(`^Vuelve a la versión ${old}, del `));
  assert.equal(row.line, 'Uno.');

  files.write('research', 'nota.md', '# Nota\n', 'archivos');
  const path = await say('Retira la nota', change([{ archivo: 'research/nota.md', borrar: true }]));
  const [card] = await cards(path);
  assert.deepEqual(card.summary.change!.rows.map(({ headline }) => headline), ['Deja de usarse']);
  await decide(card.id, 'confirm');
  assert.equal((await cards(path))[0].undone, false);
  await call('POST', `/profiles/squai/proposals/${card.id}/undo`);
  assert.equal((await cards(path))[0].undone, true);
});

test('una propuesta ya decidida de antes también se ve sin su código', async () => {
  const { ctx, say, cards } = await brandScene();
  const path = await say('Nada', ['buscar', { consulta: 'marca' }]);
  const conversation_id = path.split('/').at(-1)!;
  const message_id = ctx.store.conversations.messages(conversation_id)[0].id;
  const payload = { profile: 'squai', scope: 'todas las piezas', edits: [{ kind: 'templates', name: 'tokens.css', seccion: '', anterior: '/* Panel. */', instruccion: ':root {\n  --color-red: #EB4E1B;\n}\n\n/* Panel. */', restaurar: null }] };
  const { id } = ctx.store.coordination.propose({
    profile_id: 'squai', conversation_id, message_id, kind: 'archivo', payload, target: TOKENS, item_id: null, expected_version: 'x',
    summary: { title: 'Cambiar Colores y tipografía de Squai', detail: 'Antes: /* Panel. */', confirm: 'Cambiar' },
  });
  assert.equal((await cards(path))[0].summary.change, undefined, 'sin decidir se lee como se propuso');
  ctx.store.coordination.settle(id, 'propuesta', 'descartada');
  assert.deepEqual((await cards(path))[0].summary.change!.rows.map(({ headline, line }) => [headline, line]), [['1 color nuevo en imágenes', 'red']]);
});
