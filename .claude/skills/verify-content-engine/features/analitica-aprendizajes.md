# Analítica

Analítica shows Instagram metrics and the weekly reports. The learnings are in [Biblioteca](./biblioteca.md) › Memoria and are decided in the chat.

## Sub-features

- `ana-view` covers the Analítica view: `Actualizar`, heading `Informes semanales`, and the metrics. Without Instagram it shows `fetch failed`.

## How to get to it (user POV)

- Nav `Analítica`.

## Driving it with ce-verify

Preconditions:

- Any fresh instance.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/analitica-aprendizajes.json`. It ends with `OK 5 pasos`.
- **Analítica.** Heading `Informes semanales` (level 2) and the text `fetch failed` appear, because the instance cannot reach Instagram.

## Gotchas

- Real metrics are not verifiable without a connected Instagram account. Report Analítica as error-state only.
- A weekly report appears only when the `Informe semanal` automation runs.
