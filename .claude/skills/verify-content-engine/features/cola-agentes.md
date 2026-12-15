# Cola y agentes

A user asks an agent to work, either by firing an automation or with `Producir` on a piece. They then follow the run in the Cola as a conversation, where they can cancel it, rerun it, and open its logs.

## Sub-features

- `job-enqueue` creates a job when a weekly automation is fired or a piece run is requested.
- `job-list` lists jobs in the Cola with their status pill.
- `job-cancel-rerun` cancels a running job or reruns a finished one.
- `job-produce-guard` refuses to produce a piece whose format has no template.

## How to get to it (user POV)

- Nav `Cola`, where you choose a run in the list.
- Item dialog, with `Producir` and the piece's own run thread.
- Automatización, with `Ejecutar ahora`.

## Driving it with ce-verify

Preconditions:

- A fresh instance. `claude` is disabled unless the run used `--with-claude`.

- **Enqueue.** Run `node $H api --run <id> POST api/hooks/parrilla-semanal/fire`. The response is `{"ok":true}`.
- **Observe the job.** After about 5 s, run `node $H api --run <id> GET api/queue`. It shows the job with `"action":"plan"`, `"agent":"planner"`, `"status":"queued"`, `"attempts":1`, `"error":"spawn ce-verify-sin-claude ENOENT"`, and a `run_after` about 10 minutes later. This proves the queue picked the job up and the executor was called.
- **Cola UI.** Click nav `Cola`. Heading `Cola` (level 1) appears, and the list has a button named like `Planear semana planner · 15 dic, 14:45 En cola` (job label, agent, time, status pill). Capture ARIA and a screenshot.
- **Produce guard.** Create a piece (see [Crear idea](./crear-idea.md)), then run `node $H api --run <id> POST api/items/<itemId>/run '{"action":"produce"}'`. On a workspace with no templates it returns 400 `Formato sin plantilla: el perfil squai no tiene una plantilla para <formato>.` (`carrusel` for the recipe's piece).

## Gotchas

- Without `--with-claude` no agent run can succeed. A failing spawn is retried later (`status` stays `queued` and `run_after` moves forward), so the job does not become `failed` at once. Don't wait for `done`.
- Producing needs a template for the piece's format. Add one through `PUT api/files/templates/<name>.html` before you test produce with real Claude.
- With `--with-claude`, every run spends real money up to `AGENT_MAX_BUDGET_USD` per call. Get the user's approval first.
