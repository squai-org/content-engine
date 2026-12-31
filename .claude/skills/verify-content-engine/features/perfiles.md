# Perfiles

A person manages the profiles content is made for: the company (`Squai`, type Empresa) and people (type Persona). Each profile has tabs for its Ficha, Estrategia, Canales, Planificación (planner numbers and publishing slots), Templates, and Aprendizajes.

## Sub-features

- `prof-create` covers `Nuevo perfil` (Nombre, Persona or Empresa, optionally `Copiar configuración de`) and then `Crear perfil`.
- `prof-tabs` covers the tabs `Ficha`, `Estrategia`, `Canales`, `Planificación`, `Templates`, and `Aprendizajes`.
- `prof-channels` covers Canales: connection state per network, `Desconectar`/`Reconectar`, and the Meta redirect URL.
- `prof-planning` covers the Planificación tab: spinbuttons such as `Piezas por semana`, each with `Restar 1: …` and `Sumar 1: …`, and publishing slots (buttons `Día: …` and `Hora: …`, `Agregar horario`, `Quitar Lunes, 12:00`).

## How to get to it (user POV)

- Nav `Perfiles`, then a profile card such as `Squai Empresa Activo`.
- Nav `Perfiles`, then `Nuevo perfil`.

## Driving it with ce-verify

Preconditions:

- Any fresh instance.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/perfiles.json`. It ends with `OK 16 pasos`.
- **Create.** Fill `Nombre`, choose tab `Persona`, and click `Crear perfil`. Heading `Verify Ana` (level 1) appears.
- **Tabs.** Tab `Canales` shows heading `Canales` with Instagram not connected. Tab `Planificación` shows headings `Piezas`, `Rendimiento e informe`, and `Horarios de publicación`.
- **List.** `Volver a Perfiles` lists a `Verify Ana` card.
- **Second view.** `GET api/profiles` includes `{"id":"verify-ana","name":"Verify Ana","type":"persona"}`.

## Gotchas

- Connecting a real channel (`Conectar`) needs Meta or LinkedIn OAuth and is not verifiable here. The squai channel is seeded.
- `Crear perfil` stays disabled until `Nombre` has text.
- The profile id is derived from the name (`Verify Ana` becomes `verify-ana`).
