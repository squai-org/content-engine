# Sección Skills

Edit or create a skill of the video catalog as a draft, with its own Claude chat, reference videos, activation, and restore (issue #131, ADR 0004).

## Sub-features

- `sk-draft` covers `Nueva skill` or a card's `Editar`, `Crear borrador` or `Editar como borrador`, `Guardar borrador`, `Descartar borrador`, and what the catalog would say about the draft.
- `sk-reference` covers `Subir video de referencia` and asking the chat with a `Video de referencia`. The server normalizes the video with ffmpeg and extracts frames for Claude.
- `sk-activate` covers `Activar versión <n>`, which is refused when the engine lacks a capability, plus `Versiones` with `Restaurar como borrador`.

## How to get to it (user POV)

- Nav `Catálogo de skills`, then `Nueva skill` with an id, or `Editar` on a card.

## Driving it with ce-verify

Preconditions:

- A fresh `--agentes-falsos` instance with ffmpeg. The fake `claude` answers `editor-skills` from `scripts/respuestas/editor-skills.json`, which asks for the missing capability `zoom-magico`. The samples are `samples/referencia.mp4` (a real video) and `samples/roto.mp4` (not a video).

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/skills-referencias.json`. It ends with `OK 26 pasos`.
- **Second view.** `GET api/skills/ritmo-rapido` has `draft.revision` 2, `active` null, the `zoom-magico` reasons, and both references. `GET api/skills/ritmo-rapido/chats/<id>` has turn 1 `applied` and turn 2 `failed` with `No pude analizar la referencia`.

## Gotchas

- An `<option>` in a closed select is never visible. Wait for the reference with a `text` locator and `nth: 0`.
- The label `Video de referencia` also matches `Subir video de referencia`. Use `exact: true`.
- Brand conversations do not exist yet (#127).
