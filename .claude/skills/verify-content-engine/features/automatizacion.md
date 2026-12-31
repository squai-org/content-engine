# Automatización

A user sees the automatic agents (Parrilla semanal, Informe semanal, Producir propuesta, Aprobar preproducción, Aplicar ajustes). For each one they can choose the agent, the weekday and time for weekly ones, switch it on or off, and run a weekly one now. The same view sets which profiles the planner plans and each profile's pieces per week and publishing slots.

## Sub-features

- `auto-view` lists the six default automations and the planner profiles.
- `auto-toggle` switches an automation on or off.
- `auto-agent` changes which agent runs an action.
- `auto-fire` runs a weekly automation now and enqueues a job.
- `auto-planning` changes pieces per week and the publishing slots.

## How to get to it (user POV)

- Nav `Automatización`.

## Driving it with ce-verify

Preconditions:

- A fresh instance. Every default automation starts on.

- **View.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/automatizacion.json`. It ends with `OK 5 pasos`, and `automatizacion/01-vista.aria.txt` lists the five automations and `Planificar Squai`.
- **Toggle.** The switches are unlabeled checkboxes in list order: Parrilla semanal (0), Informe semanal (1), Producir propuesta (2), Aprobar preproducción (3), Aplicar ajustes (4). In the UI, use `{"click":{"role":"checkbox","nth":2,"within":{"role":"main"}}}` for Producir propuesta. Check the result with `node $H api --run <id> GET api/hooks`, which shows `"enabled":false` for `producir-propuesta`. The equivalent API call is `PATCH api/hooks/producir-propuesta '{"enabled":false}'`.
- **Fire.** Click the first `Ejecutar ahora` (Parrilla semanal), or run `POST api/hooks/parrilla-semanal/fire`, which returns `{"ok":true}`. `GET api/queue` shows a `plan` job for agent `planner`.

## Gotchas

- The weekday and agent pickers are buttons named `Día de <automation>: …` and `Agente de <automation>: …`. The checkboxes have no accessible name: use `nth` within `main` and confirm through `GET api/hooks`. A new default automation shifts the indexes: check the ARIA snapshot first.
- `Aprobar preproducción` approves and produces a piece whose preproduction ends without needing material. With it off, the piece waits in `preproduccion` for human approval.
- The weekly automations fire on their own at their weekday and time (Sunday 18:00 and Monday 08:00, America/Bogota). An instance left running across those times enqueues jobs.
- Without `--with-claude` a fired job does not produce a plan (see [Cola y agentes](./cola-agentes.md)).
