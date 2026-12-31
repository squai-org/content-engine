# Memoria en el hilo

A correction, or a rule the person dictates in the chat, leaves the card `Guardar aprendizaje` in that thread. It shows the rule, `Origen`, `Alcance` and `Motivo`. Nothing applies until the person decides.

## Sub-features

- `learning-save` covers `Guardar` with `Guardar en` on `Memoria`: later jobs in its scope receive the rule and Biblioteca › Memoria lists it with its provenance.
- `learning-promote` covers `Guardar en` on a document or skill of the profile.
- `learning-discard` covers `Descartar`: it does not reach Memoria and is not offered again.
- `learning-change` covers correcting, retiring or promoting an approved learning from the chat.

## Driving it with ce-verify

- Use `launch --agentes-falsos` on a fresh instance.
- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/memoria-en-el-hilo.json`.
- **Second view.** `GET api/library?scope=squai` has the learning in the section `memoria`, no longer as `pendiente`.
- Two profiles, corrections, repeated confirmation, promotion and retirement are covered by `tests/memoria-en-el-hilo.test.ts` and `tests/memoria-en-el-hilo-navegador.test.ts`.

## Gotchas

- The fake `claude` reads the message: `(aprende)` proposes always the same rule. The fake revisor proposes none.
