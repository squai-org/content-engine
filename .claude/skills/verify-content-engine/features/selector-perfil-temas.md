# Selector de perfil y temas

The header has two menus of the app's own: `Tema` (Sistema, Claro, Oscuro) and `Perfil`, the active profile. Both choices are kept in this browser and survive reopening the app. Neither writes to the server.

## Sub-features

- The active profile is the scope Biblioteca opens in, the proposed owner of a new piece, and the owner of a piece made with `Desde video` or `Desde foto` when Calendario has no profile filter.
- With 8 or more profiles the menu has a search field that ignores accents.
- Keyboard: Enter, Space, or an arrow opens; arrows, Home and End move; Enter chooses; Escape or a click outside cancels. Focus returns to the button.

## How to get to it (user POV)

1. Sign in. The menus are at the top right, on every view.

## Driving it with ce-verify

Preconditions:

- A fresh instance in either mode, with a profile `Ana Ruiz` and `Persona 01` to `Persona 11`. Create each with `node $H api --run <id> POST api/profiles '{"name":"Ana Ruiz","type":"persona"}'`.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/selector-perfil-temas.json`. It ends with `OK 42 pasos` and leaves the visual reference for both themes, desktop and mobile, in `evidence/selector-perfil-temas/`.

## Gotchas

- The header is not a `banner` landmark on purpose: recipes use `{"role": "banner"}` for the piece dialog's header.
- `exact` is needed for the buttons: their accessible names are `Perfil: <name>` and `Tema: <choice>`, and `Perfil` alone also matches other controls.
- Loading errors, the retry, touch, and rotation are covered by `tests/selector-perfil-temas.test.ts`.
