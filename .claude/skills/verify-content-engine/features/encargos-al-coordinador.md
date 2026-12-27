# Encargos al coordinador

In a thread, a person asks for an idea. The coordinator delegates it to the planner, the result appears as a card, and the piece links back to the thread. An action with consequences waits in a card until the person confirms it.

## Sub-features

- `assignment` covers the card of an idea: `En cola`, `En curso`, `Falta un dato`, `Lista`, `Falló`, `Detenida`.
- `assignment-origin` covers `Origen de la idea` in the piece: the reason and the materials used. `Ver conversación`, in the header, returns to the message.
- `proposal` covers a card with `Producir` and `Descartar`, and what happens when the piece changed before confirming.

## Driving it with ce-verify

- Use `launch --agentes-falsos` on a fresh instance.
- Create a piece and wait until it reaches `revision`, as in [Chat por perfil](./chat-por-perfil.md).
- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/encargos-al-coordinador.json`.
- **Second view.** `GET api/profiles/squai/conversations/<thread>` has the cards in `messages[].cards`.
- Restart, double confirmation, two profiles, and a changed version are covered by `tests/encargos.test.ts` and `tests/encargos-navegador.test.ts`.

- A photo story made in a thread (missing, damaged, repeated, or wrong file, text correction, photo change, and return to an earlier version) is covered by `tests/story-de-foto-chat.test.ts` and `tests/story-de-foto-navegador.test.ts`. The fake `claude` has no answer for it.

## Gotchas

- The fake `claude` reads the message: `(idea)` delegates an idea, `(vago)` makes the planner ask for a fact first, `(aclara)` resumes the assignment that is waiting, and `(producir)` proposes producing the first pending piece.
- A new idea starts its own preproduction when the profile has that automation on.
