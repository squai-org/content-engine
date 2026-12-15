# Preproducción

A new visual piece first goes through preproduction. The productor writes the script (one slide per lámina), the message, the copy, and the fields without rendering anything. With the `Aprobar preproducción` automation on, the piece is approved and produced on its own. With it off, the piece waits so the person can correct the script and then choose `Aprobar preproducción`. Production then uses exactly what the person left.

## Sub-features

- `pre-wait` stops the piece in `Preproducción` when the automation is off.
- `pre-edit` lets the person edit each lámina (`kicker`, `title`, `body`), the script, and the copy.
- `pre-approve` produces the piece from the edited preproduction.
- `pre-redo` asks the productor for a new preproduction (`Rehacer preproducción`). This one is not scripted.

## How to get to it (user POV)

- Create a piece (Calendario, `Nueva idea`). The piece opens in its dialog with the `Preproducción` pill.
- Automatización, the `Aprobar preproducción` switch, controls whether the piece stops.

## Driving it with ce-verify

Preconditions:

- `launch --agentes-falsos` on a fresh instance. The fixture workspace has templates, and the fake productor answers from `scripts/respuestas/productor.json`.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/preproduccion.json`. It ends with `OK 19 pasos`.
- **Stop at preproduction.** In Automatización, click `{"role":"checkbox","nth":3,"within":{"role":"main"}}` (Aprobar preproducción).
- **Create and wait.** Create a carrusel. The footer shows `Aprobar preproducción` once the productor has answered (up to 60 s).
- **Edit.** Fill textbox `title de la lámina 1`.
- **Approve.** Click `Aprobar preproducción`. The banner reaches `En revisión`, with 4 rendered láminas.
- **Second view.** Run `node $H api --run <id> GET api/items`. The piece has `"status":"revision"`, `iteration` 1, and `spec.slides[0].title` equal to the edited title.

## Gotchas

- The recipe leaves `Aprobar preproducción` off on that instance. Later recipes that expect a piece to reach revision on its own fail there. Run this recipe last, or on its own instance.
- In bare mode (no `--agentes-falsos`) the workspace has no templates, so the piece stays in `idea` and never reaches preproduction.
