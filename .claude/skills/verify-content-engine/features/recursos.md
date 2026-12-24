# Recursos visuales

A person searches, previews, uploads, replaces, retires, and recovers the visual resources of one profile or of General. Agents find the same resources by content. Every version is kept, so an earlier piece never changes.

## Sub-features

- `resource-search` covers search by content, name or origin, pages of 20, and the split between the profile's own resources and the General ones.
- `resource-upload` covers the scope notice, the preview before saving, `Cancelar`, and an invalid file.
- `resource-versions` covers `Sustituir`, looking at an earlier version, and `Restaurar`, which creates a new version.
- `resource-retire` covers the confirmation with what still uses it, `Ver retirados`, and `Recuperar`.
- `resource-reading` covers the description inferred by the agent `bibliotecario`, and `Leer de nuevo` when it could not read the file.
- `media-access` covers `/media/*`: it needs the session, or the signed link that expires and is given only to the social networks.

## How to get to it (user POV)

- `Biblioteca` > `Mantenimiento` > `Íconos`, `Ilustraciones`, `Formas`, `Fuentes`, or `Logos e imágenes`.
- `Perfiles` > a profile > `Recursos`.

## Driving it with ce-verify

- **Visible journey.** `CE_CAPTURAS=<folder> node --test tests/gestion-de-recursos-navegador.test.ts` runs the whole journey on an isolated instance and leaves screenshots, light and dark, desktop and 375 px. A failed step prints the step, what was expected and what was on screen.
- **API and agent tools.** `node --test tests/gestion-de-recursos.test.ts tests/media-autorizada.test.ts`.
- **By hand.** `launch --agentes-falsos`; `GET api/profiles/squai/resources/search?q=<text>&offset=0&limit=20`, then `GET api/profiles/squai/resources/<id>/detail`.

## Gotchas

- Validating an upload opens a browser on the server and can take several seconds. `Validando…` is not a hang.
- Resources without a description queue a `describe` job when the server starts and after each upload. Its fake answer is `scripts/respuestas/bibliotecario.json`.
- A profile's logo has no `Sustituir` or `Retirar`: it is changed in the chat.
