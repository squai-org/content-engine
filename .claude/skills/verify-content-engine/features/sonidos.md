# Sonidos

The sound library for reels: mood labels (`Ánimos`), uploaded music tracks with title, mood, BPM, duration, and source link, and the built-in effects (`ding`, `pop`, `sparkle`, `step`, `tap`, `whoosh`).

## Sub-features

- `snd-moods` lists the moods, with `Quitar <ánimo>` and textbox `Agregar ánimo`.
- `snd-upload` covers `Subir temas`, which adds a music track with an editable `Título`, `Ánimo`, `BPM`, `Duración (s)`, `Enlace de origen`, and `Guardar`/`Borrar`.
- `snd-effects` lists the effects.

## How to get to it (user POV)

- Nav `Biblioteca`, `Ámbito de la Biblioteca` (menu button, then option) set to `General`, then `Mantenimiento`, then the tab `Sonidos`.

## Driving it with ce-verify

Preconditions:

- Any fresh instance. The sample track is `.claude/skills/verify-content-engine/samples/tema.wav`.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/sonidos.json`. It ends with `OK 17 pasos`.
- **Upload.** Step `upload` into `input[type=file][accept*='audio']`. A `Música` entry appears with textbox `Título` set to `tema`.
- **Persistence.** Go back to `/` and open Sonidos again. The track is still listed.
- **Second view.** `GET api/sonidos` has `music[0].title` `tema` and a `file` under `_musica/`.

## Gotchas

- `Subir temas` opens a hidden multi-file input. Upload into the input directly.
- Mood and BPM edits are not scripted.
