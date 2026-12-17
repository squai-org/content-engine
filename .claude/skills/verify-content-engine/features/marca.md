# Marca del perfil

Edit a profile's brand with its own Claude chat, publish it to `tokens.css`, and see inheritance in a visual template: a local exception, restore inheritance, and a copy to another profile (issue #127, ADR 0003).

## Sub-features

- `mk-chat` covers `Templates` › `Marca`, `Subir manual o imagen de referencia`, asking the `Chat de la marca` with a reference, `Aplicar al borrador`, and the `Procedencia:` of each value.
- `mk-publish` covers editing a value (it becomes `Manual`), `Guardar borrador`, `Publicar versión`, and `Versiones` with `Restaurar`.
- `mk-inherit` covers a text layer's `Hereda de la marca: --x = …`, `Excepción local`, and `Restaurar herencia`.
- `mk-copy` covers `Copiar a otro perfil` › `Crear copia`, with the warning about variables and resources the destination lacks.

## Driving it with ce-verify

Preconditions: a fresh `--agentes-falsos` instance plus a second profile (`api POST api/profiles '{"name":"Ana","type":"persona"}'`). The fake `claude` answers the brand chat (agent `disenador`, schema with `brand`) from `scripts/respuestas/disenador-marca.json`.

Recipe: `recipes/marca.json`. Second views: `api GET "api/files/templates/tokens.css?profile=squai"` (the published brand) and `api GET "api/visual-templates/portada-ana?profile=ana"` (the copy, unpublished).
