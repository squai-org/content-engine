# Templates

A person browses the profile's templates with sample content, opens one to see its slides in `Diseño` or edit its HTML in `Código` with a live preview, and keeps a version history. Shared styles live in `tokens.css`.

## Sub-features

- `tpl-list` shows one preview card per template with its formats and size (for example `editorial Carrusel, Post · 1080×1350`), plus the profile tabs `One`, `Grow`, and `Learn`.
- `tpl-open` covers `Diseño`, which shows the sample slides (`6 láminas de muestra…`).
- `tpl-code` covers the `Código` tab, with `Guardar`, `Historial`, and `Eliminar`.
- `tpl-new` covers `Nuevo`. This one is not scripted.
- `tpl-visual` covers `Nueva plantilla visual`: the editor with layers and properties, the autosaved draft, `Publicar versión`, and `Versiones` with `Restaurar`. The status line says whether the producer uses a version and whether the draft has unpublished changes.
- `tpl-canvas` covers the editor's canvas: chat column (placeholder), `Lienzo` and `Código` tabs, `Añadir` text, image, shape, container and SVG, the layer tree with hide and lock, `Duplicar`, `Borrar`, `Agrupar`, `Desagrupar`, `Subir`, `Bajar`, align buttons, zoom, `Deshacer` and `Rehacer` (Ctrl+Z, Ctrl+Shift+Z).

## How to get to it (user POV)

- Nav `Templates`, then `Vista previa <nombre>`.
- Inside a profile, the `Templates` tab.

## Driving it with ce-verify

Preconditions:

- `launch --agentes-falsos`, because the bare workspace has no templates and the list is empty.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/templates.json`. It ends with `OK 10 pasos`.
- **Open.** Click `Vista previa editorial`. Heading `editorial.html` appears with the text `láminas de muestra`.
- **Code.** Click tab `Código` and capture ARIA. `Volver` returns to heading `Templates`.
- **Visual template.** Run `recipes/plantilla-visual.json` (create `mi-post`, select its title layer, edit, publish version 1, leave an unpublished change; `OK 17 pasos`), then `recipes/plantilla-visual-reabrir.json` in a new browser (the draft is recovered, restoring version 1 creates version 2; `OK 16 pasos`). Run them once per instance: the name `mi-post` is taken afterwards. Second view: `api GET 'api/visual-templates/mi-post?profile=squai'` and `api GET 'api/files/templates/mi-post.html?profile=squai'`, the HTML the producer uses.

- **Canvas.** Run `recipes/lienzo.json` (`OK 49 pasos`): it builds a group inside a group with an SVG and a container, locks `Título`, drags the locked title (nothing moves) and the outer group, undoes and redoes, zooms, opens `Código`, and reloads. `browse.log` lists the `/api` requests of each `drag`: none while moving; on release one `POST …/draft` and one `POST /api/templates/preview` (the app's own `GET /api/items` poll can show up too). Second view: `api GET 'api/visual-templates/lienzo?profile=squai'`.
- **Template chat.** Run `recipes/chat-plantilla.json` (`OK 50 pasos`) on a fresh `--agentes-falsos` instance: it selects `Título`, asks «Hazlo más grande» (the fake `disenador` answers from `respuestas/disenador.json`), sees the proposal applied with `Tamaño` 120, undoes it in one step (88), then asks again with «(lento)» (the fake waits 6 s), edits `X` meanwhile and sees the conflict notice with `Aplicar` and `Descartar`, applies it over the current draft (X 300, Tamaño 120), cancels a third request, starts another conversation and reopens the template on the most recent one. Second view: `api GET 'api/visual-templates/chat/chats?profile=squai'` and `api GET 'api/visual-templates/chat?profile=squai'` (`active` stays `null`). Error, invalid answer and restart are covered in `tests/chat-plantilla.test.ts`.

- **Import and code.** Needs `--agentes-falsos` (the fixture templates). Run `recipes/importar-codigo.json` (`OK 36 pasos`): it imports `afirmacion.html` as `afirmacion-visual` (the `Importación` region lists 3 native layers and 1 point to review), adds a `Bloque HTML` whose CSS colors its text red and tries to hide `.capa` (only the block changes), applies an external `<img>` (rejected with the block named, the draft keeps its revision), opens `Código` (editable `Documento`, `Original importado`), then imports `carrusel-squai.html` and publishes it after accepting the import warning. Second view: `api GET 'api/visual-templates?profile=squai'` (`afirmacion-visual` at revision 3, `carrusel-visual` active 1), `api GET 'api/files/templates/carrusel-visual.html?profile=squai'` (formats `carrusel`, a `Content-Security-Policy` meta) and `api GET 'api/files/templates/carrusel-squai.html/versions?profile=squai'` (the original is untouched). Run once per instance: the names are taken afterwards.

## Gotchas

- The canvas boxes are `[data-proxy="<id>"]`; drive them with `drag` and `css`. A locked layer lets the press through to whatever is under it, so drag it with `from` on a spot nothing else covers.

- Previews are iframes rendered by the server. They take about a second, so assert on the caption text, not on iframe content.
- Saving a template edit is not scripted yet. A save changes the instance's real rendering for later recipes.
