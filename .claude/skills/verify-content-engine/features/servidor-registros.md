# Servidor y registros

Servidor shows the machine (CPU, memory, disk, monthly traffic against Oracle's free tier, and how the disk is used) and the structured logs, which can be filtered by level, text, piece, run, and dates, with `Copiar para depurar`.

## Sub-features

- `srv-machine` covers the `Máquina` tab: gauges (`img "Procesador: N %"` and the others) and warnings.
- `srv-logs` covers the `Registros` tab: filters `Nivel`, `Texto`, `Pieza`, `Ejecución`, `Desde`, `Hasta`, and `Límite`, plus one `group` per log line.

## How to get to it (user POV)

- Nav `Servidor`. In a piece's dialog, `Ver registros` opens the logs filtered by that piece.

## Driving it with ce-verify

Preconditions:

- Any fresh instance.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/servidor-registros.json`. It ends with `OK 8 pasos`.
- **Machine.** The text `Procesador` is visible. Take a screenshot.
- **Logs.** Choose tab `Registros` and fill `Texto` with `arranque`. A line with `Servidor iniciado en el commit <sha>` appears.
- **Second view.** `GET api/logs?q=arranque` returns the same line. That sha is the one `doctor` compares with HEAD.

## Gotchas

- Log lines are `group` elements with no accessible name. Match their text.
- The free-tier warnings depend on the machine running the instance. Don't assert them.
