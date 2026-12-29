# Templates

A person browses the profile's templates with sample content, opens one to see its slides in `Diseño` or edit its HTML in `Código` with a live preview, and keeps a version history. Shared styles live in `tokens.css`.

## Sub-features

- `tpl-list` shows one preview card per template with its formats and size (for example `editorial Carrusel, Post · 1080×1350`), plus the profile tabs `One`, `Grow`, and `Learn`.
- `tpl-open` covers `Diseño`, which shows the sample slides (`6 láminas de muestra…`).
- `tpl-code` covers the `Código` tab, with `Guardar`, `Historial`, and `Eliminar`.
- `tpl-new` covers `Nuevo`. This one is not scripted.

## How to get to it (user POV)

- Nav `Biblioteca`, then `Mantenimiento`, then the tab `Templates` (a profile scope), then `Vista previa <nombre>`.
- Inside a profile, the `Templates` tab.

## Driving it with ce-verify

Preconditions:

- `launch --agentes-falsos`, because the bare workspace has no templates and the list is empty.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/templates.json`. It ends with `OK 12 pasos`.
- **Context in Biblioteca (#221).** Run `recipes/plantillas.json`. It ends with `OK 8 pasos`: the template shows `Para qué sirve` and leaves a written request in the chat, not sent.
- **Open.** Click `Vista previa editorial`. Heading `editorial.html` appears with the text `láminas de muestra`.
- **Code.** Click tab `Código` and capture ARIA. `Volver` returns to heading `Templates`.

## Gotchas

- Previews are iframes rendered by the server. They take about a second, so assert on the caption text, not on iframe content.
- Saving a template edit is not scripted yet. A save changes the instance's real rendering for later recipes.
