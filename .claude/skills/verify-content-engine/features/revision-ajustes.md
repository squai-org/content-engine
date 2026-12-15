# Revisión y ajustes

A produced piece waits in `En revisión` with its rendered láminas, copy per channel, and annotation boxes. The person writes annotations (general, copy, or per lámina) and chooses `Pedir ajustes`. The revisor applies them and the piece comes back as the next version.

## Sub-features

- `rev-view` shows the rendered láminas (links to `/media/<id>/v<n>-<k>.jpg`), the copy, and the runs.
- `rev-annotate` covers annotation boxes: `General`, `Copy`, and `Lámina N`.
- `rev-adjust` covers `Pedir ajustes`: status `Ajustes`, then `El agente está trabajando en esta pieza.`, then back in `En revisión` at `Versión 2`.
- `rev-regenerate` regenerates only one lámina or the copy (`Regenerar` next to it). This one is not scripted.
- `rev-list` covers Revisión: the `Esperan tu revisión` section and the count badge on the nav button.

## How to get to it (user POV)

- Nav `Revisión`, then the piece's card.
- Calendario, then the piece's chip.

## Driving it with ce-verify

Preconditions:

- `launch --agentes-falsos` on a fresh instance, with `Aprobar preproducción` on (the default).

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/revision-ajustes.json`. It ends with `OK 16 pasos`.
- **Reach revision.** Create a carrusel and wait for `En revisión` in the dialog (up to 90 s, which covers preproduction, production, and the Chromium render).
- **Annotate and adjust.** Fill textbox `General` (exact) and click footer `Pedir ajustes`.
- **Result.** `Versión 2` appears, and the runs list shows a button `Aplicar ajustes revisor · … Hecho`.
- **Second view.** `GET api/items` shows the piece with `"status":"revision"`, `iteration` 2, and `annotations` empty.

## Gotchas

- The nav button's name carries the count (`Revisión 1`). Click it with `{"role":"button","name":"Revisión","within":{"role":"navigation"}}`, without `exact`.
- The fake revisor returns the same proposal, so version 2 shows the same text. This verifies the flow, not what the agent writes.
- `Pedir ajustes` without an annotation is refused (`Escribe las anotaciones antes de pedir ajustes.`).
