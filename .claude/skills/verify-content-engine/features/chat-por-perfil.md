# Chat por perfil

A person opens Principal, sees what waits for them in the active profile, and asks about it in a thread. Threads, pending pieces, and drafts belong to one profile. The agent `coordinador` answers. What it delegates or proposes is in [Encargos al coordinador](./encargos-al-coordinador.md).

## Sub-features

- `chat-home` covers Principal: `Pendientes`, `Conversaciones`, the profile chosen in the header, and `Nuevo chat`.
- `chat-cite` covers `Citar` on a pending piece and `Quitar <title>` in the composer. A sent reference keeps the version it had.
- `chat-mention` covers `@` in the composer: the list of pieces and resources of the profile, a pasted permalink or id of an own publication, two references with the same title, and a reference that stopped being available. `tests/menciones-navegador.test.ts` drives it, and `tests/menciones.test.ts` follows each reference up to the producer.
- `chat-thread` covers sending with Enter, reloading, and opening a cited piece.
- `chat-activity` covers what the coordinator does while it answers: the line that says what it does now, the finished steps, `Ver el razonamiento`, the text as it is written, and the folded summary (`2 pasos en 12 s`) once it answered. Steps and `Detener` are driven by `tests/actividad-chat-navegador.test.ts`.
- `chat-failure` covers a provider failure, `Reintentar`, and a thread that does not exist in the profile.
- `chat-dictado` covers `Dictar`, `Terminar dictado` and `Cancelar dictado` in the composer. It needs a microphone and local Whisper, so `tests/dictado.test.ts` drives it with a fake device and fixed words.

## How to get to it (user POV)

- Nav `Principal`. The thread opens from `Conversaciones` or after the first message.
- Direct link: `/?vista=chat&perfil=<profile>&hilo=<thread id>`.

## Driving it with ce-verify

Preconditions:

- `launch --agentes-falsos` on a fresh instance.
- Create the piece and wait until it reaches `revision`:

  ```bash
  node $H api --run <id> POST api/items '{"title":"Pieza de Squai","format":"carrusel","profile_id":"squai"}'
  node $H api --run <id> GET api/profiles/squai/pending   # until "reason":"Revisar la versión"
  ```

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/chat-por-perfil.json`. It ends with `OK 68 pasos`.
- **Second view.** `GET api/profiles/squai/conversations` lists the thread; the same id under `api/profiles/verify-ana/conversations/<id>` answers 404.
- **Restart.** `stop` and `launch` create a new data folder, so restart is covered by `tests/chat-por-perfil.test.ts`.

## Gotchas

- The fake `claude` reads the message: `(lento)` thinks for a few seconds and writes its answer slowly, `(falla)` fails only the first time in the instance, and `(largo)` answers with 30 paragraphs. `(falla)` needs a fresh instance to fail again.
- `Enviar` becomes `Detener` while the thread waits for an answer. Wait for `.sq-chat-enviar[type=submit]:enabled` before pressing Enter.
- Chat runs in its own queue lane. A long render does not hold it, but it does count in `/api/health` `busy`.
