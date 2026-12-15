# Desde foto y desde video

From Calendario a person uploads a photo or a recorded video. A piece is created around that material for the filtered profile and opens in its dialog. The planner then completes it and places it in the calendar.

## Sub-features

- `mat-photo` covers `Desde foto`, which creates a `story` piece in `Preproducción` with the photo as `Foto de fondo`.
- `mat-video` covers `Desde video`, which creates a piece from recorded footage. This one is not verified (see Gotchas).
- `mat-plan` covers the planner run that completes the piece. This one is not verified.

## How to get to it (user POV)

- Calendario toolbar, `Desde foto` or `Desde video`, then the system file picker.

## Driving it with ce-verify

Preconditions:

- `launch --agentes-falsos` on a fresh instance.
- The sample photo is `.claude/skills/verify-content-engine/samples/foto.jpg` (1080×1350).

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/desde-foto.json`. It ends with `OK 8 pasos`.
- **Upload.** Step `{"upload":{"css":"input[type=file][accept*='.jpg']","files":[".claude/skills/verify-content-engine/samples/foto.jpg"]}}`. The buttons open a hidden file input, so upload into the input directly.
- **Result.** A dialog opens with pill `Preproducción`, an `img "Foto de fondo"`, the combobox `Story de`, and a run `Planear semana planner … En cola`.
- **Second view.** `GET api/items` has a new item with `"format":"story"` and `"status":"preproduccion"`.

## Gotchas

- On Windows the planner job fails with `spawn ENAMETOOLONG`, because the planner prompt goes in the `-p` argument and passes the Windows command-line limit. This happens with real `claude` too. Linux, where production runs, is not affected. Verify the planner step on Linux.
- No fake answer exists for the planner (`scripts/respuestas/planner.json`), so even on Linux the planner step fails with `claude falso: no hay respuesta guardada para el agente planner`. Add one only after copying the planner's real schema.
- `Desde video` needs a real video plus ffmpeg normalization and transcription. It is not scripted.
