# Aprobar y publicar

A person schedules an approved piece. It goes out at its date on each active channel, or at once with `Publicar ahora`. A publication that fails puts the piece in `Error` with the reason per channel, and `Reintentar` schedules that channel again.

## Sub-features

- `pub-slot` covers `Siguiente libre`, which fills `Fecha` with the profile's next free slot.
- `pub-approve` covers `Aprobar`: the banner reads `Programada` and the footer offers `Volver a revisión`.
- `pub-unapprove` covers `Volver a revisión`, which goes back to `En revisión`.
- `pub-now` covers `Publicar ahora`. It asks for confirmation, then schedules for now, and the scheduler publishes within about 30 s.
- `pub-error` covers a failed publication: banner `Error`, `Error: <motivo>` in `Publicación por canal`, and a `Reintentar` button.
- `pub-retry` covers `Reintentar`, which schedules that channel again and puts the piece back in `aprobada`.

## How to get to it (user POV)

- Open a piece in `En revisión` and use the footer: `Aprobar`, `Publicar ahora`, `Volver a revisión`.
- Inside `Publicación por canal`, use `Reintentar` on a failed channel.

## Driving it with ce-verify

Preconditions:

- `launch --agentes-falsos` on a fresh instance. Instagram is the seeded fake channel and `IG_GRAPH_URL` points to a closed port, so every publish fails with `fetch failed`.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/aprobar-publicar.json`. It ends with `OK 22 pasos`.
- **Approve.** Click `Siguiente libre`, then footer `Aprobar`. The banner pill reads `Programada` (exact, within `banner`).
- **Back to review.** Click footer `Volver a revisión`. The pill reads `En revisión`.
- **Publish now.** Use step `{"confirm": true}`, then click footer `Publicar ahora`. Within 60 s, `Reintentar` and `Error: fetch failed` appear.
- **Retry.** Click `Reintentar`. The button disappears.
- **Second view.** `GET api/items` shows the piece with `"status":"error"` again after the next tick, and `server.log` or `Servidor → Registros` shows `instagram.publicar … fetch failed` once per attempt.

## Gotchas

- A real publish is not verified. It needs real Meta credentials and an account, and is out of scope by design.
- `Publicar ahora` uses `window.confirm`. Without a `confirm` step first, the dialog is dismissed and nothing happens.
- The banner shows the pill and the version as separate elements. Match `Programada` or `En revisión` with `exact` inside `{"role":"banner"}`, not `Programada Versión 1`.
- After `Reintentar`, the scheduler retries within 30 s and fails again against the closed port. Don't assert a lasting `Programada`.
- See the `formal-publicacion` skill for the known ordering bugs in `publishDue`.
