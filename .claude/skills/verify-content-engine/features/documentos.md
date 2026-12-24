# Documentos

A user edits the workspace documents that feed the agents (bases, fichas de servicio, research, skills, agents, manifiesto, reglas de las redes) in a document or Markdown editor. Each save keeps a version that can be viewed, diffed, and restored from `Historial`.

## Sub-features

- `doc-open` opens a document from the file list.
- `doc-edit` edits it in the `Markdown` tab, which enables `Guardar`.
- `doc-save` saves it. The button then reads `Guardado`, and the save adds a version with origin `archivos`.
- `doc-history` lists versions in `Historial`.

## How to get to it (user POV)

- Nav `Biblioteca`, then `Mantenimiento` (it opens in the read-only consultation), then the tab `Documentos` (tablist `Secciones de la Biblioteca`) for bases; the `Ámbito de la Biblioteca` menu (button `Ámbito de la Biblioteca: …`, then an option) picks a profile or `General`. The same editor is also used for the Ficha and Estrategia tabs of a profile. The Biblioteca tabs `Fichas`, `Research`, `Skills`, `Agentes`, `Manifiesto` and `Reglas de las redes` use the same editor on other kinds.

## Driving it with ce-verify

Preconditions:

- A fresh instance. The bases list holds `icp`.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/documentos.json`. It ends with `OK 14 pasos`.
- **Open.** Click nav `Documentos`, where heading `Documentos` (level 1) appears, then click the file button `icp` (exact).
- **Edit.** Click tab `Markdown` and fill `{"css":"textarea.editor"}`. Button `Guardar` appears.
- **Save.** Click `Guardar`. The button reads `Guardado`.
- **History.** Click `Historial`, then capture ARIA and a screenshot.
- **Second view.** Run `node $H api --run <id> GET api/files/bases/icp.md` for the new content and `node $H api --run <id> GET api/files/bases/icp.md/versions` for the new version, with `"origin":"archivos"`.

## Gotchas

- The Markdown editor textarea has no accessible name. Target it with `css: textarea.editor`.
- File buttons show the name without `.md`, but the API needs the extension.
- Opening another file with unsaved changes raises a `confirm` dialog, which the recipe runner does not answer. Save first.
- The brand documents (`ficha`, `voz-y-tono`, `sistema-de-diseno`, `DESIGN`, `sistema-de-video`, `personajes`, `tokens.css`) are read-only here: PUT returns 403. See [Marca por chat](./marca-por-chat.md).
- `informes` are read-only. PUT returns 400 `Los informes son de solo lectura.`
