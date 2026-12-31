# Biblioteca

A person reads everything the agents use, in one profile or in General: brand, templates, components, visual resources, sounds, skills, agents, the context manifest, memory and routines. Nothing is edited there. A change is asked for in the chat and applies only after its card is confirmed. A routine can also be paused and resumed in place.

## Sub-features

- `lib-search` covers search by name or description inside the open view, and `Sin resultados`.
- `lib-resource` covers a resource's origin, description and versions, and `Leer de nuevo` when the agent `bibliotecario` could not read the file.
- `lib-template` covers what a template is for and its preview.
- `lib-ask` covers `Pedir un cambio en el chat` and `Añadir un recurso`, which leave a written request in the chat, not sent. From General it goes to the active profile's chat.
- `media-access` covers `/media/*`: it needs the session, or the signed link that expires and is given only to the social networks.

## How to get to it (user POV)

- Nav `Biblioteca`, then the `Ámbito de la Biblioteca` menu picks a profile or `General`.
- `Perfiles`, a profile, then `Biblioteca`.

## Driving it with ce-verify

Preconditions:

- `launch --agentes-falsos`, because the bare workspace has no templates.

- **Template and request.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/plantillas.json`. It ends with `OK 8 pasos`.
- **Whole journey.** `CE_CAPTURAS=<folder> node --test tests/retiro-de-mantenimiento-navegador.test.ts` runs on an isolated instance and leaves screenshots.
- **Changes from the chat.** `node --test tests/archivos-por-chat.test.ts tests/gestion-de-recursos.test.ts tests/recursos-y-sonidos-por-chat.test.ts tests/media-autorizada.test.ts`.
- **Second view.** `GET api/library?scope=squai` lists every entry, and `GET api/files/bases/icp.md/versions?profile=squai` the versions of a file.

## Gotchas

- `api/files` has no write routes: PUT and DELETE return 404.
- Resources without a description queue a `describe` job when the server starts and after each save. Its fake answer is `scripts/respuestas/bibliotecario.json`.
