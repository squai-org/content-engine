# Crear idea

A user creates a new piece (an "idea") from Calendario. Saving opens the new piece in its own dialog. The piece then appears in the "Sin fecha" tray of the calendar and under "En proceso" in Revisión, with status `idea`.

## Sub-features

- `idea-open` opens the empty item form from `Nueva idea`.
- `idea-save` stores the title, message, and format for the owner profile and its channels.
- `idea-tray` shows an unscheduled piece in the calendar's `Sin fecha` tray.
- `idea-review` lists the piece under `En proceso` in Revisión.

## How to get to it (user POV)

- Calendario toolbar, `Nueva idea` button.
- Double-click a calendar day, which pre-fills `Fecha` with that day. This entry point is not yet scripted.

## Driving it with ce-verify

Preconditions:

- A fresh instance with the seeded channel, so `squai` is active. Either mode works.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/crear-idea.json`. It ends with `OK 20 pasos`.
- **Open form.** Step `click` `{"role":"button","name":"Nueva idea","exact":true}`. A `dialog` appears with `Perfil dueño` and the `Squai · Instagram` channel switch on.
- **Fill.** Fill textbox `Idea` (exact) and textbox `Mensaje a transmitir`, and select `carrusel` in combobox `Formato`.
- **Save.** Click `Crear idea`. The dialog stays open and becomes the saved piece: pill `Idea`, plus `Eliminar` and `Ver registros` buttons.
- **Calendar.** Close with `Cerrar`. A button named after the title appears under `Sin fecha`.
- **Revisión.** Click nav `Revisión` (within `navigation`). A card button with the piece's title is listed. In bare mode it is under `En proceso` with status `Idea`. With `--agentes-falsos` it reaches `Esperan tu revisión` once produced.
- **Second view.** Run `node $H api --run <id> GET api/items > .verify/<id>/evidence/crear-idea/04-api-items.txt`. The file holds the title with `"status":"idea"` and `"format":"carrusel"`.

## Gotchas

- `Crear idea` does not close the dialog. Assert on `Eliminar` inside the dialog, not on the dialog disappearing.
- In bare mode the workspace has no templates, so the form shows `Formato sin plantilla: la pieza no se produce hasta que haya una plantilla para este formato.` Creating still works. Producing does not (see [Cola y agentes](./cola-agentes.md)).
- Without a channel (`--bare`), `POST api/items` returns 400 `Squai está inactivo: conecta un canal para crearle piezas.`
- The API needs `profile_id` on create. Without it the response is 400 `Elige el perfil dueño de la pieza.`
- Rerunning the recipe on the same instance creates a duplicate with the same title, which makes `see` ambiguous. Use a fresh instance.
