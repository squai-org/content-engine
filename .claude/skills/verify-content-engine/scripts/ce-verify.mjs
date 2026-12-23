#!/usr/bin/env node
// Arnés de verificación de content-engine: levanta una instancia aislada, la revisa, la maneja por
// API o navegador y la apaga. Uso: node .claude/skills/verify-content-engine/scripts/ce-verify.mjs help
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const VERIFY = join(ROOT, '.verify');
const NO_CLAUDE = 'ce-verify-sin-claude';
const FAKE_CLAUDE = 'ce-verify-claude-falso';
const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'claude-falso-hook.mjs');
const HELP = `ce-verify <comando> [opciones]

  launch [--run ID] [--agentes-falsos | --with-claude] [--bare]
                                      compila la web y levanta una instancia aislada; imprime su estado.
                                      Siembra un Instagram ficticio para squai salvo con --bare.
                                      --agentes-falsos: workspace de tests/fixtures (con plantillas) y un
                                      claude falso que responde con scripts/respuestas/<agente>.json
  doctor --run ID                     revisa (solo lectura) que la instancia esté viva y sea nuestra
  api --run ID MÉTODO RUTA [JSON]     llamada autenticada; imprime el código y el cuerpo.
                                      RUTA sin barra inicial (api/items): Git Bash reescribe /api/... como ruta de Windows
  browse --run ID PASOS.json          maneja la web con Playwright según una lista de pasos
  stop --run ID                       apaga la instancia y borra sus datos; conserva la evidencia
  list                                corridas en .verify/ y si siguen vivas

Evidencia: .verify/<ID>/evidence/ (server.log, browse.log, capturas). stop no la borra.`;

function fail(message) {
  console.error(`ce-verify: ${message}`);
  process.exit(1);
}

function parse(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--with-claude') flags.withClaude = true;
    else if (arg === '--bare') flags.bare = true;
    else if (arg === '--agentes-falsos') flags.fakeAgents = true;
    else if (arg === '--run') flags.run = argv[(i += 1)];
    else rest.push(arg);
  }
  return { flags, rest };
}

const paths = (run) => {
  const base = join(VERIFY, run);
  return { base, state: join(base, 'state.json'), data: join(base, 'data'), evidence: join(base, 'evidence') };
};

function readState(run) {
  if (!run) fail('falta --run ID (lo imprime launch).');
  const file = paths(run).state;
  if (!existsSync(file)) fail(`no existe la corrida ${run} (${file}).`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function freePort() {
  return new Promise((done, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

async function login(state) {
  const response = await fetch(`${state.url}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: state.password }),
  });
  if (response.status !== 200) throw new Error(`login respondió ${response.status}`);
  const cookie = response.headers.get('set-cookie');
  if (!cookie) throw new Error('login no devolvió cookie');
  return cookie.split(';')[0];
}

async function call(state, method, path, body) {
  const cookie = await login(state);
  const response = await fetch(`${state.url}${path.startsWith('/') ? path : `/${path}`}`, {
    method,
    headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : body,
  });
  const text = await response.text();
  return { status: response.status, text };
}

async function launch(flags) {
  const run = flags.run ?? `run-${Date.now().toString(36)}`;
  const p = paths(run);
  if (existsSync(p.state) && alive(readState(run).pid)) fail(`la corrida ${run} sigue viva; usa otra o haz stop.`);
  if (flags.fakeAgents && flags.withClaude) fail('--agentes-falsos y --with-claude se excluyen.');
  mkdirSync(p.data, { recursive: true });
  mkdirSync(p.evidence, { recursive: true });
  // Andamiaje: el workspace de los tests trae plantillas; el servidor agrega los archivos iniciales que falten.
  if (flags.fakeAgents) cpSync(join(ROOT, 'tests/fixtures/workspace'), join(p.data, 'workspace'), { recursive: true });

  const build = spawnSync('npm run build', { cwd: ROOT, encoding: 'utf8', shell: true });
  writeFileSync(join(p.evidence, 'build.log'), `${build.stdout ?? ''}${build.stderr ?? ''}`);
  if (build.status !== 0) fail(`npm run build falló; ver ${join(p.evidence, 'build.log')}`);

  if (!flags.bare) {
    // Andamiaje de verificación: un perfil sin canal queda inactivo y no admite piezas, y conectar uno de
    // verdad exige OAuth de Meta. Se siembra un Instagram ficticio en la base aislada; publicar falla contra
    // IG_GRAPH_URL, que apunta a un puerto cerrado.
    const seed = `import { createStore } from './src/server/db.ts';
const store = createStore(${JSON.stringify(join(p.data, 'content.db'))}, () => new Date());
store.saveChannel('squai', 'instagram', { accountId: 'verify-ig', username: 'verify_squai', avatar: '', token: 'verify-token', expiresAt: null });`;
    const seeded = spawnSync(process.execPath, ['--input-type=module', '-e', seed], { cwd: ROOT, encoding: 'utf8' });
    if (seeded.status !== 0) fail(`no pude sembrar el canal ficticio: ${seeded.stderr}`);
  }

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const password = randomBytes(12).toString('hex');
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    PUBLIC_URL: url,
    ADMIN_PASSWORD: password,
    SESSION_SECRET: randomBytes(24).toString('hex'),
    DATA_DIR: p.data,
    CLAUDE_BIN: flags.withClaude ? process.env.CLAUDE_BIN || 'claude' : flags.fakeAgents ? FAKE_CLAUDE : NO_CLAUDE,
    // Nada de redes reales: sin cuenta heredada y la Graph API apuntando a un puerto cerrado.
    IG_USER_ID: '',
    IG_ACCESS_TOKEN: '',
    IG_APP_ID: '',
    IG_APP_SECRET: '',
    IG_CONFIG_ID: '',
    IG_GRAPH_URL: 'http://127.0.0.1:9',
  };
  const log = openSync(join(p.evidence, 'server.log'), 'a');
  const nodeArgs = flags.fakeAgents ? ['--import', pathToFileURL(HOOK).href, 'src/server/index.ts'] : ['src/server/index.ts'];
  const child = spawn(process.execPath, nodeArgs, {
    cwd: ROOT,
    env,
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
  });
  child.unref();
  closeSync(log);

  const state = { run, pid: child.pid, port, url, password, dataDir: p.data, evidence: p.evidence, withClaude: Boolean(flags.withClaude), fakeAgents: Boolean(flags.fakeAgents), seededChannel: !flags.bare, startedAt: new Date().toISOString() };
  writeFileSync(p.state, JSON.stringify(state, null, 2));

  const deadline = Date.now() + 60_000;
  let last = '';
  while (Date.now() < deadline) {
    if (!alive(child.pid)) fail(`el servidor murió al arrancar; ver ${join(p.evidence, 'server.log')}`);
    try {
      const health = await fetch(`${url}/api/health`);
      if (health.status === 200) {
        const status = await call(state, 'GET', '/api/status');
        if (status.status === 200) {
          console.log(JSON.stringify({ ready: true, ...state }, null, 2));
          return;
        }
        last = `status ${status.status}`;
      }
    } catch (error) {
      last = error.message;
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  fail(`no quedó lista en 60 s (${last}); ejecuta stop --run ${run}`);
}

async function doctor(flags) {
  const state = readState(flags.run);
  const checks = [];
  const check = (name, ok, detail = '') => checks.push({ name, ok, detail });
  check('proceso vivo', alive(state.pid), `pid ${state.pid}`);
  try {
    const health = await fetch(`${state.url}/api/health`);
    check('health', health.status === 200, `${state.url} → ${health.status} ${await health.text()}`);
  } catch (error) {
    check('health', false, error.message);
  }
  try {
    await login(state);
    check('es nuestra instancia (acepta la contraseña de esta corrida)', true);
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
    const started = /Servidor iniciado en el commit (\w+)/.exec(readFileSync(join(state.evidence, 'server.log'), 'utf8'));
    const commit = started?.[1];
    check('commit del arranque = HEAD del checkout', commit === head, `servidor ${commit ?? '(sin línea de arranque)'} · HEAD ${head}`);
  } catch (error) {
    check('es nuestra instancia', false, error.message);
  }
  check('datos aislados', state.dataDir.startsWith(VERIFY), state.dataDir);
  check('claude', true, state.withClaude ? 'REAL: los agentes gastan' : state.fakeAgents ? 'FALSO: respuestas guardadas en scripts/respuestas/' : `deshabilitado (${NO_CLAUDE}); los trabajos de agente fallan con ENOENT`);
  for (const entry of checks) console.log(`${entry.ok ? 'OK  ' : 'FAIL'} ${entry.name}${entry.detail ? ` — ${entry.detail}` : ''}`);
  if (checks.some((entry) => !entry.ok)) process.exitCode = 1;
}

async function api(flags, rest) {
  const state = readState(flags.run);
  const [method, path, body] = rest;
  if (!method || !path) fail('uso: api --run ID MÉTODO RUTA [JSON]');
  const result = await call(state, method.toUpperCase(), path, body);
  console.log(result.status);
  console.log(result.text);
  if (result.status >= 400) process.exitCode = 2;
}

function locate(page, target) {
  const options = target.exact ? { exact: true } : {};
  let locator;
  if (target.role) locator = page.getByRole(target.role, target.name ? { name: target.name, ...options } : {});
  else if (target.label) locator = page.getByLabel(target.label, options);
  else if (target.placeholder) locator = page.getByPlaceholder(target.placeholder, options);
  else if (target.text) locator = page.getByText(target.text, options);
  else if (target.title) locator = page.getByTitle(target.title, options);
  else if (target.css) locator = page.locator(target.css);
  else throw new Error(`paso sin localizador: ${JSON.stringify(target)}`);
  if (target.within) locator = locate(page, target.within).locator(locator);
  return target.nth === undefined ? locator.first() : locator.nth(target.nth);
}

async function browse(flags, rest) {
  const state = readState(flags.run);
  const file = rest[0];
  if (!file) fail('uso: browse --run ID PASOS.json');
  const steps = JSON.parse(readFileSync(resolve(file), 'utf8'));
  const require = createRequire(join(ROOT, 'package.json'));
  const { chromium } = require('playwright-core');
  const out = (name) => {
    const target = resolve(state.evidence, name);
    mkdirSync(dirname(target), { recursive: true });
    return target;
  };
  const logFile = out('browse.log');
  const note = (line) => {
    appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
    console.log(line);
  };
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'es-CO' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const requests = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/')) requests.push(`${request.method()} ${url.pathname}`);
  });
  let index = 0;
  try {
    for (const step of steps) {
      index += 1;
      const [kind, arg] = Object.entries(step)[0];
      note(`#${index} ${kind} ${JSON.stringify(arg)}`);
      const timeout = step.timeout ?? 10_000;
      if (kind === 'goto') await page.goto(`${state.url}${arg}`);
      else if (kind === 'login') {
        await page.goto(state.url);
        await page.getByPlaceholder('Contraseña').fill(state.password);
        await page.getByRole('button', { name: 'Entrar' }).click();
        await page.getByRole('button', { name: 'Calendario' }).first().waitFor({ timeout });
      } else if (kind === 'click') await locate(page, arg).click({ timeout, modifiers: arg.modifiers });
      else if (kind === 'fill') await locate(page, arg).fill(arg.value, { timeout });
      else if (kind === 'select') await locate(page, arg).selectOption(arg.value, { timeout });
      else if (kind === 'upload') await locate(page, arg).setInputFiles(arg.files.map((file) => resolve(ROOT, file)), { timeout });
      else if (kind === 'back') await page.goBack({ timeout });
      else if (kind === 'url') await page.waitForURL(`${state.url}${arg}`, { timeout });
      else if (kind === 'press') await page.keyboard.press(arg);
      else if (kind === 'drag') {
        // Arrastra desde `from` (fracción de la caja de L; el centro si falta) en `steps` movimientos y anota las
        // peticiones a /api durante y después.
        const box = await locate(page, arg).boundingBox({ timeout });
        if (!box) throw new Error('el elemento a arrastrar no se ve');
        const [dx, dy] = arg.by;
        const [fx, fy] = arg.from ?? [0.5, 0.5];
        const [x, y] = [box.x + box.width * fx, box.y + box.height * fy];
        const steps = arg.steps ?? 20;
        await page.mouse.move(x, y);
        await page.mouse.down();
        const start = requests.length;
        for (let step = 1; step <= steps; step += 1) await page.mouse.move(x + (dx * step) / steps, y + (dy * step) / steps);
        await page.waitForTimeout(300);
        note(`  peticiones /api durante el arrastre (${steps} movimientos): ${JSON.stringify(requests.slice(start))}`);
        const released = requests.length;
        await page.mouse.up();
        await page.waitForTimeout(1500);
        note(`  peticiones /api al soltar: ${JSON.stringify(requests.slice(released))}`);
      }
      else if (kind === 'scheme') await page.emulateMedia({ colorScheme: arg });
      else if (kind === 'size') await page.setViewportSize({ width: arg[0], height: arg[1] });
      else if (kind === 'reach') {
        // Cada control visible y habilitado dentro de L se puede llevar a la vista y nada lo tapa; la página no se
        // desborda a lo ancho.
        const root = locate(page, arg);
        await root.waitFor({ state: 'visible', timeout });
        const { total, problems } = await root.evaluate((element) => {
          const name = (control) => (control.getAttribute('aria-label') || control.innerText || control.name || control.type || control.tagName).trim().slice(0, 40);
          const controls = [...element.querySelectorAll('button, input:not([type=hidden], [type=file]), select, textarea, summary, a[href]')]
            .filter((control) => !control.disabled && !control.closest('[inert]') && control.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && control.getBoundingClientRect().width > 0);
          const found = [];
          if (document.documentElement.scrollWidth > innerWidth) found.push(`la página mide ${document.documentElement.scrollWidth} px de ancho en ${innerWidth}`);
          for (const control of controls) {
            control.scrollIntoView({ block: 'center', inline: 'center' });
            const box = control.getBoundingClientRect();
            const [x, y] = [box.left + box.width / 2, box.top + Math.min(box.height / 2, 20)];
            const top = document.elementFromPoint(x, y);
            if (!top) found.push(`«${name(control)}» queda fuera de la vista`);
            else if (!control.contains(top) && !top.contains(control) && top.closest('label')?.control !== control) found.push(`«${name(control)}» tapado por <${top.tagName.toLowerCase()} class="${top.className}">`);
          }
          return { total: controls.length, problems: found };
        });
        const { width, height } = page.viewportSize();
        note(`  ${total} controles a ${width}×${height}: ${problems.length ? problems.join('; ') : 'todos accesibles'}`);
        if (!total || problems.length) throw new Error(problems.join('; ') || 'no hay controles que comprobar');
      }
      else if (kind === 'confirm') page.once('dialog', (dialog) => (arg === false ? dialog.dismiss() : dialog.accept(typeof arg === 'string' ? arg : undefined)));
      else if (kind === 'see') await locate(page, arg).waitFor({ state: 'visible', timeout });
      else if (kind === 'gone') await locate(page, arg).waitFor({ state: 'hidden', timeout });
      else if (kind === 'wait') await page.waitForTimeout(arg);
      else if (kind === 'shot') await page.screenshot({ path: out(arg), fullPage: true });
      else if (kind === 'aria') writeFileSync(out(arg), await page.locator('body').ariaSnapshot());
      else throw new Error(`paso desconocido: ${kind}`);
    }
    if (errors.length) throw new Error(`errores de JavaScript en la página: ${errors.join(' | ')}`);
    note(`OK ${steps.length} pasos`);
  } catch (error) {
    note(`FAIL en el paso #${index}: ${error.message.split('\n')[0]}`);
    await page.screenshot({ path: out(`fallo-paso-${index}.png`), fullPage: true }).catch(() => {});
    writeFileSync(out(`fallo-paso-${index}.aria.txt`), await page.locator('body').ariaSnapshot().catch(() => ''));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

function stop(flags) {
  const state = readState(flags.run);
  if (alive(state.pid)) {
    // Solo el árbol del proceso que lanzó esta corrida; nunca por nombre.
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(state.pid), '/T', '/F'], { stdio: 'ignore' });
    else {
      try {
        process.kill(-state.pid, 'SIGTERM');
      } catch {
        process.kill(state.pid, 'SIGTERM');
      }
    }
  }
  for (let i = 0; i < 20 && alive(state.pid); i += 1) sleep(250);
  if (alive(state.pid)) fail(`el pid ${state.pid} sigue vivo; no borro los datos.`);
  // Windows suelta los archivos de SQLite varios segundos después de matar el proceso: se reintenta hasta 30 s.
  for (let attempt = 1; ; attempt += 1) {
    try {
      rmSync(paths(state.run).data, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      break;
    } catch (error) {
      if (attempt >= 30 || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) fail(`no pude borrar ${paths(state.run).data}: ${error.message}`);
      sleep(1000);
    }
  }
  writeFileSync(paths(state.run).state, JSON.stringify({ ...state, stoppedAt: new Date().toISOString() }, null, 2));
  console.log(`detenida ${state.run}; evidencia en ${state.evidence}`);
}

function list() {
  if (!existsSync(VERIFY)) return console.log('sin corridas');
  for (const run of readdirSync(VERIFY)) {
    const file = paths(run).state;
    if (!existsSync(file)) continue;
    const state = JSON.parse(readFileSync(file, 'utf8'));
    console.log(`${run}\t${state.stoppedAt ? 'detenida' : alive(state.pid) ? `viva ${state.url}` : 'muerta (haz stop)'}`);
  }
}


const [command, ...argv] = process.argv.slice(2);
const { flags, rest } = parse(argv);
const commands = { launch: () => launch(flags), doctor: () => doctor(flags), api: () => api(flags, rest), browse: () => browse(flags, rest), stop: () => stop(flags), list };
if (!command || command === 'help' || !commands[command]) console.log(HELP);
else await commands[command]();
