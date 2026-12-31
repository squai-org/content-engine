# content-engine verification map

This directory is the maintained source for verifying what a content-engine user can do. Read this index before you drive the app, then use the matching feature file as the recipe.

## Baseline preconditions

- Launch a fresh instance with `node $H launch --run <id> [--agentes-falsos]`, where `H=.claude/skills/verify-content-engine/scripts/ce-verify.mjs`. Each feature file names the mode it needs.
  - Bare mode (no flag): the server's initial workspace, which has no templates, and `claude` disabled. Pieces stay in `idea`.
  - `--agentes-falsos`: the `tests/fixtures/workspace` workspace, which has templates, and a fake `claude` that answers from `scripts/respuestas/<agente>.json`. Pieces go through preproducción, production (a real Chromium render), and revisión. It spends nothing.
- `node $H doctor --run <id>` passes every check.
- The `squai` profile is active, with the seeded `Squai · Instagram @verify_squai` channel. With `--bare` it is inactive and rejects new pieces.
- Either mode has the bases `estrategia`, `ficha`, `icp`, `personajes`, `research`, `sistema-de-diseno`, `sistema-de-video`, `voz-y-tono`, and the agents `bibliotecario`, `planner`, `productor`, `revisor`.
- A recipe that changes an automation leaves it changed on that instance. Run every recipe on a fresh instance, or run the full list in the order of the index below on one `--agentes-falsos` instance (`preproduccion` last).

## Driving conventions

- Start every recipe from a fresh instance unless its preconditions say otherwise.
- Prefer roles and accessible names. Click a nav entry with `{"role":"button","name":"<Vista>","within":{"role":"navigation"}}`, because some names carry a count (`Revisión 1`). The item form is a `dialog`, and its action buttons are in its `contentinfo` (footer).
- Write API paths without a leading slash (`api/items`).
- Never drive an instance this run did not launch.

## Proof and skip reporting

- UI proof is an ARIA snapshot plus a screenshot taken after the action.
- Every mutation also gets a read-only second view through `api GET`, saved under `evidence/`.
- Record the feature file and entry point used with each artifact.
- A path that needs a real agent result or a real network publish is unverified without `--with-claude` or real credentials. Report it that way and never as passed.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with ce-verify`, and `Gotchas`.

## Features

All recipes passed together on one fresh `--agentes-falsos` instance at commit c342fc2, in this order:

- [Navegación](./navegacion.md) covers the view and profile in the URL, Back, and direct links. Either mode.
- [Crear idea](./crear-idea.md) covers creating a piece from Calendario and seeing it in Revisión. Either mode.
- [Documentos](./documentos.md) covers editing a workspace document and checking its version history. Either mode.
- [Automatización](./automatizacion.md) covers viewing, toggling, and firing the six default automations. Either mode.
- [Revisión y ajustes](./revision-ajustes.md) covers annotations and `Pedir ajustes` through to version 2. `--agentes-falsos`.
- [Aprobar y publicar](./aprobar-publicar.md) covers `Siguiente libre`, approving, going back to review, `Publicar ahora`, a failed publication, and `Reintentar`. `--agentes-falsos`.
- [Perfiles](./perfiles.md) covers creating a profile and its Canales and Planificación tabs. Either mode.
- [Encargos al coordinador](./encargos-al-coordinador.md) covers asking for an idea in the chat, its clarification, the resulting piece, and an action that waits for confirmation. `--agentes-falsos`.
- [Memoria en el hilo](./memoria-en-el-hilo.md) covers deciding a learning on its chat card and seeing it in Memoria. `--agentes-falsos`.
- [Marca por chat](./marca-por-chat.md) covers the read-only brand skills in Marca and changing the brand, or one piece, from the chat. `--agentes-falsos`.
- [Chat por perfil](./chat-por-perfil.md) covers Principal, pending pieces, threads, drafts per profile, and a provider failure. `--agentes-falsos`.
- [Agenda y vuelta al hilo](./agenda.md) covers the week agenda, moving a date with confirmation, and the thread a piece came from. `--agentes-falsos`.
- [Templates](./templates.md) covers the template previews and the `Diseño` and `Código` tabs. `--agentes-falsos`.
- [Sonidos](./sonidos.md) covers uploading a music track and the moods and effects. Either mode.
- [Ajustes](./ajustes.md) covers storing the LinkedIn app credentials. Either mode.
- [Servidor y registros](./servidor-registros.md) covers machine gauges and filtered logs. Either mode.
- [Analítica y aprendizajes](./analitica-aprendizajes.md) covers the error state without Instagram and the empty learnings. Either mode.
- [Desde foto y desde video](./desde-foto.md) covers creating a story from an uploaded photo. `--agentes-falsos`.
- [Preproducción](./preproduccion.md) covers stopping in preproducción, editing the script, approving it, the three video formats up to their MP4, and recovering a missing video skill. `--agentes-falsos`. Run it last.
- [Cola y agentes](./cola-agentes.md) covers requesting an agent run and watching its job. API steps plus a Cola check, with no recipe file.

Added later, run on its own fresh instance:

- [Selector de perfil y temas](./selector-perfil-temas.md) covers the theme and active profile menus. Either mode, with extra profiles.
- [Recursos visuales](./recursos.md) covers search, versions, scope, retirement, and recovery of visual resources, and who can open `/media/*`. Driven by its browser test, with no recipe file.

## Not verified here

These need real Claude, real network accounts, or material and models this harness does not ship. Report them as unverified, never as passed:

- What agents write (quality of the copy, láminas, scripts, learnings). The fake agents return canned answers.
- Connecting a channel (Meta or LinkedIn OAuth), a real publish, and real metrics in Analítica.
- How a video looks and sounds. The fake productor delivers a canned HyperFrames folder; the render, the recording and the voice are real. Look at real compositions with `node --test tests/motion-nativo-render.test.ts tests/revision-real.test.ts tests/componentes-render.test.ts`.
- The planner on Windows (`spawn ENAMETOOLONG`, see [Desde foto](./desde-foto.md)), and approving or archiving learnings.
