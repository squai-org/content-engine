// Set de regresión de prompts. Corre a mano, nunca en CI: llama a Claude Code de verdad y gasta.
//   npm run regresion -- correr [etiqueta] [--solo id,id]
//   npm run regresion -- comparar <antes> <despues>
// Los archivos quedan en regression/runs. Ver README, sección "Set de regresión".
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { claudeExecutor } from '../src/server/claude.ts';
import { agentMaxBudgetUsd } from '../src/server/config.ts';
import { createStore } from '../src/server/db.ts';
import {
  compareRuns,
  loadFixtures,
  type RegressionRun,
  renderReport,
  runRegression,
} from '../src/server/regression.ts';
import { createWorkspace } from '../src/server/workspace.ts';

const RUNS = resolve('regression/runs');
const [command, ...args] = process.argv.slice(2);

function usage(): never {
  console.error('Uso:\n  npm run regresion -- correr [etiqueta] [--solo id,id]\n  npm run regresion -- comparar <antes> <despues>');
  process.exit(1);
}

const read = (label: string): RegressionRun => JSON.parse(readFileSync(join(RUNS, `${label}.json`), 'utf8'));

if (command === 'correr') {
  if (process.env.CI) {
    console.error('El set de regresión llama a Claude Code y cuesta dinero: no corre en CI.');
    process.exit(1);
  }
  const soloAt = args.indexOf('--solo');
  const only = soloAt === -1 ? null : (args[soloAt + 1] ?? '').split(',');
  const rest = args.filter((_, index) => index !== soloAt && index !== soloAt + 1 || soloAt === -1);
  const label = rest[0] ?? new Date().toISOString().replace(/[:.]/g, '-');
  const fixtures = loadFixtures().filter((fixture) => !only || only.includes(fixture.id));
  if (!fixtures.length) {
    console.error('Ninguna pieza coincide con --solo.');
    process.exit(1);
  }
  const dataDir = resolve(process.env.DATA_DIR ?? 'data');
  const workspace = createWorkspace(join(dataDir, 'workspace'));
  // Con la base de datos local, los prompts llevan los aprendizajes aprobados, como en producción.
  const database = join(dataDir, 'content.db');
  const store = existsSync(database) ? createStore(database) : undefined;
  console.log(store ? `Aprendizajes aprobados de ${database}` : 'Sin base de datos: los prompts van sin aprendizajes aprobados.');
  const claude = claudeExecutor(process.env.CLAUDE_BIN ?? 'claude', agentMaxBudgetUsd(process.env), { isolated: true });
  console.log(`Corriendo ${fixtures.length} piezas con el workspace ${workspace.root}`);
  const run = await runRegression({
    label,
    fixtures,
    workspace,
    store,
    run: async (input) => {
      console.log(`- ${input.prompt.split('\n')[0]}`);
      return claude(input);
    },
  });
  mkdirSync(RUNS, { recursive: true });
  writeFileSync(join(RUNS, `${label}.json`), JSON.stringify(run, null, 2));
  writeFileSync(join(RUNS, `${label}.md`), renderReport(run));
  console.log(`Listo: regression/runs/${label}.md`);
} else if (command === 'comparar' && args.length === 2) {
  const text = compareRuns(read(args[0]), read(args[1]));
  const file = join(RUNS, `${args[0]}-vs-${args[1]}.md`);
  writeFileSync(file, text);
  console.log(text);
  console.log(`Guardado en ${file}`);
} else {
  usage();
}
