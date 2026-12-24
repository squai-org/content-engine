# Marca por chat

Biblioteca, `Marca`, shows two read-only skills of a profile: `Identidad visual` (logo, palette, typography, composition, movement) and `Voz y tono`. They are views over the brand documents. A brand change is asked for in the chat and applies only after the person confirms its card.

## Sub-features

- `brand-skills` covers the two entries and their current values. A missing value reads `Sin definir`.
- `brand-change` covers the card `Cambiar <part> de <profile>`: before, after, scope, conflict and effect, with `Cambiar la marca` and `Descartar`.
- `piece-only` covers the card `Ajustar «<piece>»`, which leaves the brand as it was.
- `brand-locked` covers the documents, `tokens.css` and the Ficha tab without save, delete or restore. The API answers 403.

## Driving it with ce-verify

- Use `launch --agentes-falsos` on a fresh instance.
- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/marca-por-chat.json`.
- **Second view.** `GET api/profiles/squai/brand` has the visual values. `GET api/files/bases/voz-y-tono.md/versions` has a version with `"origin":"marca"`.
- Pieces in progress, two profiles, stale cards and logos are covered by `tests/marca-por-chat.test.ts` and `tests/marca-por-chat-navegador.test.ts`.

## Gotchas

- The fake `claude` reads the message: `(marca)` proposes adding a tone rule and `(ajuste)` proposes a change to the first pending piece.
- Repeating `(marca)` after confirming adds the same rule again: use a fresh instance.
