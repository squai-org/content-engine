# Templates

A person browses the profile's templates with sample content, opens one to see its slides in `Diseño` or edit its HTML in `Código` with a live preview, and keeps a version history. Shared styles live in `tokens.css`.

## Sub-features

- `tpl-list` shows one preview card per template with its formats and size (for example `editorial Carrusel, Post · 1080×1350`), plus the profile tabs `One`, `Grow`, and `Learn`.
- `tpl-open` covers `Diseño`, which shows the sample slides (`6 láminas de muestra…`).
- `tpl-code` covers the `Código` tab, with `Guardar`, `Historial`, and `Eliminar`.
- `tpl-new` covers `Nuevo`. This one is not scripted.
- `tpl-visual` covers `Nueva plantilla visual`: the editor with layers and properties, the autosaved draft, `Publicar versión`, and `Versiones` with `Restaurar`. The status line says whether the producer uses a version and whether the draft has unpublished changes.

## How to get to it (user POV)

- Nav `Templates`, then `Vista previa <nombre>`.
- Inside a profile, the `Templates` tab.

## Driving it with ce-verify

Preconditions:

- `launch --agentes-falsos`, because the bare workspace has no templates and the list is empty.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/templates.json`. It ends with `OK 10 pasos`.
- **Open.** Click `Vista previa editorial`. Heading `editorial.html` appears with the text `láminas de muestra`.
- **Code.** Click tab `Código` and capture ARIA. `Volver` returns to heading `Templates`.
- **Visual template.** Run `recipes/plantilla-visual.json` (create `mi-post`, edit, publish version 1, leave an unpublished change; `OK 16 pasos`), then `recipes/plantilla-visual-reabrir.json` in a new browser (the draft is recovered, restoring version 1 creates version 2; `OK 15 pasos`). Run them once per instance: the name `mi-post` is taken afterwards. Second view: `api GET 'api/visual-templates/mi-post?profile=squai'` and `api GET 'api/files/templates/mi-post.html?profile=squai'`, the HTML the producer uses.

## Gotchas

- Previews are iframes rendered by the server. They take about a second, so assert on the caption text, not on iframe content.
- Saving a template edit is not scripted yet. A save changes the instance's real rendering for later recipes.
