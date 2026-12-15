# Analítica y aprendizajes

Analítica shows Instagram metrics and the weekly reports. Aprendizajes lists what the revisor proposes when it applies adjustments: pending ones to approve or discard, and active ones (up to 30) to archive or promote into the bases.

## Sub-features

- `ana-view` covers the Analítica view: `Actualizar`, heading `Informes semanales`, and the metrics. Without Instagram it shows `fetch failed`.
- `apr-empty` covers the empty Aprendizajes view: `0 de 30 activos`, `No hay aprendizajes pendientes.`, and `No hay aprendizajes activos.`
- `apr-review` covers approving, discarding, archiving, or promoting a learning. This one is not verified.

## How to get to it (user POV)

- Nav `Analítica`. Nav `Aprendizajes`.

## Driving it with ce-verify

Preconditions:

- Any fresh instance.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/analitica-aprendizajes.json`. It ends with `OK 8 pasos`.
- **Analítica.** Heading `Informes semanales` (level 2) and the text `fetch failed` appear, because the instance cannot reach Instagram.
- **Aprendizajes.** The text `No hay aprendizajes pendientes.` appears.

## Gotchas

- Real metrics are not verifiable without a connected Instagram account. Report Analítica as error-state only.
- Learnings come from the revisor's answer. The fake revisor proposes none, so approving, discarding, archiving, and promoting stay unverified until `scripts/respuestas/revisor.json` carries a learning in the revisor's real schema.
- A weekly report appears only when the `Informe semanal` automation runs.
