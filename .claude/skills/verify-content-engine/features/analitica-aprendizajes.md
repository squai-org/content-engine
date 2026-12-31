# Analítica

Analítica is a window with the figures each network gives, for all profiles or one. The learnings are in [Biblioteca](./biblioteca.md) › Memoria and are decided in the chat.

## Sub-features

- `ana-view` covers the Analítica window. The seeded Instagram cannot be reached, so it shows `Instagram no entregó las cifras` and `Reintentar`. With `--bare` it shows `No hay cuentas conectadas`.

## How to get to it (user POV)

- The bars icon at the foot of the menu, next to Ajustes, opens Analítica.

## Driving it with ce-verify

Preconditions:

- Any fresh instance.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/analitica-aprendizajes.json`. It ends with `OK 4 pasos`.
- **Analítica.** The text `Instagram no entregó las cifras` appears, because the instance cannot reach Instagram.

## Gotchas

- Real metrics are not verifiable without a connected Instagram account. Report Analítica as error-state only.
- A weekly report appears only when the `Informe semanal` automation runs.
