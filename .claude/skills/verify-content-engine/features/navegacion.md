# Navegación

The URL says where the user is: the view (`vista`), the open profile or Biblioteca scope (`perfil`), and the thread (`hilo`). Reloading, sharing the link, and browser Back all lead to the same place.

## Sub-features

- Choosing a view, a profile, or a Biblioteca scope changes the URL and adds a history entry.
- Opening a URL shows that view and profile. An unknown view opens Calendario; an unknown profile shows `No existe ese perfil.`
- Returning from connecting an account opens that profile in `Canales` and cleans the URL.

## How to get to it (user POV)

1. Sign in and use the side menu, or open a link such as `/?vista=perfiles&perfil=squai`.

## Driving it with ce-verify

Preconditions:

- Any fresh instance.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/navegacion.json`. It ends with `OK 36 pasos`.

## Gotchas

- No view uses `hilo` yet, so only `tests/lugar-en-url.test.ts` covers it.
