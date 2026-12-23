# Preproducción

A new visual piece first goes through preproduction. The productor writes the script (one slide per lámina), the message, the copy, and the fields without rendering anything. With the `Aprobar preproducción` automation on, the piece is approved and produced on its own. With it off, the piece waits so the person can correct the script and then choose `Aprobar preproducción`. Production then uses exactly what the person left.

## Sub-features

- `pre-wait` stops the piece in `Preproducción` when the automation is off.
- `pre-edit` lets the person edit each lámina (`kicker`, `title`, `body`), the script, and the copy.
- `pre-approve` produces the piece from the edited preproduction.
- `pre-redo` asks the productor for a new preproduction (`Rehacer preproducción`). This one is not scripted.
- `pre-video` is the video preproduction (motion, reel, story de video): script, takes, composition proposal, and one approval, with no music, skill, animation, or sketch step.
- `skill-ausente` is a video piece that stops because a needed skill is missing, and its recovery from Biblioteca.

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

### Video preproduction (`pre-video`)

Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/preproduccion-video.json` on a fresh `--agentes-falsos` instance. It takes several minutes, because the MP4 renders are real.

- **Music.** The recipe first uploads `samples/tema.wav` in Biblioteca → General → Mantenimiento → Sonidos, and the fake productor picks it. Without music in Sonidos the piece keeps looking and waits in the queue.
- For each format it edits `Guion` and `Dirección visual`, checks that `Música de la pieza` and `Skills de video` are absent, and approves once. At each capture it checks every control of the piece with `reach` at 1440×900 and 390×844.
- The reel and the story de video start with `Preproducir`, because a piece that waits for material is not preproduced on its own, and stop at `Esperando material` with the approved proposal open. Uploading `samples/grabacion.mp4` starts production. The motion goes straight to production.
- In `En revisión`, `Propuesta de composición aprobada` shows the edited text.
- **Material before approval.** `recipes/preproduccion-video-material.json` (`OK 89 pasos`, on its own instance) uploads the voice or the video before approving, and also starts a piece with `Desde video`. The edited text stays, and approving goes straight to `Produciendo`.
- **Missing skill (`skill-ausente`).** Run `recipes/skill-ausente.json` (`OK 40 pasos`, on its own instance). It deletes `propuesta-de-composicion`, sees the refusal with the recovery steps, creates the skill again, restores its earlier version from the history, and preproduces the piece.
- **Second view.** `GET api/items/<id>` has `spec.propuesta` as edited, one `aprobacion` event, and two `done` `produce` jobs.
- The fake productor writes `scripts/respuestas/composicion.html`, and `hyperframes transcribe` returns fixed words, so this proves the flow and the render, not what the productor writes or what whisper hears.

## Gotchas

- The recipe leaves `Aprobar preproducción` off on that instance. Later recipes that expect a piece to reach revision on its own fail there. Run this recipe last, or on its own instance.
- In bare mode (no `--agentes-falsos`) the workspace has no templates, so the piece stays in `idea` and never reaches preproduction.
