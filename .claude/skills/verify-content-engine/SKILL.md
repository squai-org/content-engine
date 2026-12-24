---
name: verify-content-engine
description: Drive content-engine (the "Contenido" web app plus its Hono API) the way a user does, on an isolated throwaway instance, and capture proof. Use to prove a change to the web UI, the API, the item lifecycle, files, or automations works in the real app, not just in `npm test`.
---

# Verify content-engine

The surface is one web app ("Contenido", React from `src/web`, served by the Hono server in `src/server`) plus its JSON API under `/api`. A user logs in with a password, creates and reviews pieces in Calendario and Revisión, edits workspace documents, and configures automations. Agents (planner, productor, revisor) run as `claude` subprocesses from a queue.

Everything goes through one helper, run from the repo root:

```bash
H=.claude/skills/verify-content-engine/scripts/ce-verify.mjs
node $H help
```

Each run lives in `.verify/<run>/` (git-ignored): `state.json`, `data/` (the disposable `DATA_DIR`), and `evidence/`.

## Launch

```bash
node $H launch --run <id>                    # bare mode
node $H launch --run <id> --agentes-falsos   # pieces run through the whole cycle, at no cost
```

The command:

- runs `npm run build`, so the server serves the web from the current checkout;
- seeds a fake Instagram channel for the `squai` profile, because a profile without a channel is inactive and rejects new pieces (`--bare` skips this);
- starts `node src/server/index.ts` on a free port at `127.0.0.1`, with a random `ADMIN_PASSWORD` and `SESSION_SECRET` and `DATA_DIR=.verify/<id>/data`. It never reads `.env`.

Ready means `/api/health` answers 200 and a login plus `GET /api/status` succeed. The command prints JSON with `"ready": true`, `url`, `password`, and `pid`. On an empty data dir the server creates `content.db`, the default automations, and the initial workspace files.

Prerequisite: `npm install` has run in this checkout. Playwright's Chromium must be installed (`npx playwright-core install chromium`), or `CHROMIUM_PATH` must point to a Chromium binary.

Two modes, and the feature map names which one each feature needs:

- **Bare** (default): the server creates its initial workspace, which has no templates, and `claude` is disabled. Agent jobs fail with `spawn ce-verify-sin-claude ENOENT` and spend nothing. Pieces stay in `idea`.
- **`--agentes-falsos`**: `data/workspace` starts as a copy of `tests/fixtures/workspace`, which has real templates. The server runs with `node --import scripts/claude-falso-hook.mjs src/server/index.ts`. The hook changes only one thing: when the server spawns the binary `ce-verify-claude-falso`, it runs `scripts/claude-falso.mjs` instead. That script answers in Claude's stream-json with `scripts/respuestas/<agente>.json` (or `<agente>-propuesta`, `-composicion` and `-marca` for the steps that ask for something else), and with an error naming the agent when no answer exists. The rest is the real code path, including the Chromium render. This mocks only the `claude` subprocess boundary, so it proves app flows, not what agents write.

Safety defaults:

- Real Claude runs only with `--with-claude`, which cannot be combined with `--agentes-falsos`. Use it only when the change is about agent output and the user has accepted the cost. Each call is capped by `AGENT_MAX_BUDGET_USD` (default 3 USD).
- All `IG_*` credentials are blanked and `IG_GRAPH_URL` points to a closed port, so nothing reaches Instagram.

Teardown is `stop` (see Cleanup).

## Doctor

```bash
node $H doctor --run <id>
```

This command is read-only. It checks that the pid is alive, `/api/health` answers, the run's password logs in (so the instance is ours), the commit in the startup log line equals `git rev-parse HEAD`, the data dir is under `.verify/`, and whether real Claude is on. Exit 1 means do not drive the instance: stop it and launch again. Run doctor first whenever anything looks off.

Two instances can run side by side with different `--run` ids. Never drive an instance this run did not launch, such as the user's `npm start` on 8787 or the production server.

## Drive

Use the API for state and a second view of results:

```bash
node $H api --run <id> GET api/items
node $H api --run <id> POST api/items '{"title":"X","format":"post","profile_id":"squai"}'
```

Write the path without a leading slash. Git Bash rewrites `/api/...` into a Windows path. The helper logs in for each call. It prints the status code and then the body, and exits 2 on a status of 400 or higher.

Use the browser for the real user path:

```bash
node $H browse --run <id> .claude/skills/verify-content-engine/recipes/crear-idea.json
```

A recipe is a JSON array of one-key steps, run in order by Playwright at 1440×900:

| Step | Effect |
|---|---|
| `{"login": true}` | Open the app, type the run's password into `Contraseña`, choose `Entrar`, and wait for the `Calendario` button |
| `{"goto": "/ruta"}` | Navigate inside the instance |
| `{"back": true}`, `{"url": "/?vista=cola"}` | Browser Back, or wait until the page is at that exact URL |
| `{"click": L}`, `{"fill": L+value}`, `{"select": L+value}` | Act on locator `L`. A click can carry `modifiers`, such as `["Shift"]` |
| `{"see": L}`, `{"gone": L}` | Wait until `L` is visible, or hidden (10 s, or `timeout` on the step) |
| `{"upload": L+files}` | Set files on a file input. Paths are relative to the repo root. Sample files are in `samples/` |
| `{"confirm": true}` | Accept the next `window.confirm`, or dismiss it with `false`. A string answers a `window.prompt` with that text. Put it right before the click that raises the dialog |
| `{"press": "Enter"}` | Keyboard |
| `{"drag": L+by}` | Press `L` at `from` (fractions of its box, the center by default), move by `by: [dx, dy]` screen px in `steps` moves (20), and release. `browse.log` lists the `/api` requests made while moving and in the 1.5 s after release |
| `{"size": [390, 844]}` | Resize the page |
| `{"reach": L}` | Every visible, enabled control inside `L` can be scrolled into view and nothing covers it, and the page has no horizontal overflow. Run it once per `size`; `browse.log` lists the count and any problem |
| `{"wait": 500}` | Fixed delay. Use it only when nothing observable changes |
| `{"shot": "f/x.png"}`, `{"aria": "f/x.txt"}` | Screenshot or ARIA snapshot, written under `evidence/` |

A locator `L` is one of `role` (+ `name`, `level`), `label`, `placeholder`, `text`, `title`, or, as a last resort, `css`. It can also carry `exact: true`, `nth`, or `within: L` to scope it inside another locator, such as `{"role":"dialog"}`. Prefer roles and accessible names. Nav entries are buttons named after the view. Click them with `{"role":"button","name":"Revisión","within":{"role":"navigation"}}`, because some names carry a count (`Revisión 1`). The item form is a `dialog`. Its actions (`Aprobar`, `Pedir ajustes`, `Publicar ahora`) are in its `contentinfo`, and its status pill is in its `banner`.

A failed step writes `evidence/fallo-paso-N.png` and `fallo-paso-N.aria.txt` and exits 1. JavaScript errors on the page also fail the run.

The feature map in [`features/README.md`](features/README.md) holds the maintained recipes. Read it before driving a feature.

## Evidence

Proof goes in `.verify/<run>/evidence/`. `server.log` holds the server's stdout and stderr, including JSON log lines. `build.log` holds the build output. `browse.log` holds each browser step. Screenshots and ARIA snapshots go under the paths the recipe names.

Proof standards:

- Drive the real user path, meaning the UI or the same `/api` routes the UI calls. Don't use store setters or test helpers.
- Capture the action and the resulting state: a screenshot or ARIA snapshot after the action, plus a second read-only view, usually `api GET`, saved to a file in `evidence/`.
- Verify side effects as well as the screen: the item's `status` in `GET api/items/<id>`, file versions in `GET api/files/<kind>/<name>/versions`, jobs in `GET api/queue`, and log lines in `server.log` or `GET api/logs`.
- Mocks only at production boundaries: the fake channel, the closed Graph API port, and the disabled or fake `claude` binary. A flow that needs a real agent result or a real Instagram publish is unverified without `--with-claude` or real credentials. Say so instead of claiming it passed.

## Cleanup

```bash
node $H stop --run <id>
node $H list
```

`stop` kills only the process tree of the pid this run started (`taskkill /T` on Windows, the process group elsewhere), never a process by name. It then deletes `data/`, retrying for up to 30 s while Windows releases the SQLite files. It keeps `evidence/` and `state.json`. Run `stop` after every failed attempt too. `list` shows each run as `viva`, `detenida`, or `muerta (haz stop)`. Remove `.verify/<id>/` by hand once the proof has been reported.

## Helpers

- `scripts/ce-verify.mjs`: the harness, covering `launch`, `doctor`, `api`, `browse`, `stop`, `list`, and `help`. It uses only Node and the repo's `playwright-core`.
- `scripts/claude-falso.mjs`, `scripts/claude-falso-hook.mjs`, and `scripts/respuestas/`: the fake `claude` for `--agentes-falsos`. To cover another agent, add `respuestas/<agente>.json` in that agent's real schema (see `tests/support.ts` and the agent's tests).
- `recipes/*.json`: browser recipes the feature map references. All of them pass on a fresh `--agentes-falsos` instance.
- `samples/foto.jpg` and `samples/tema.wav`: upload material for the recipes.
