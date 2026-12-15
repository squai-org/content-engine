# Ajustes

A person stores the OAuth app credentials the server needs to connect channels: LinkedIn for personal profiles and LinkedIn for company pages. Secrets are write-only. The form shows only whether each one is configured.

## Sub-features

- `set-save` covers filling `Client ID` and `Client Secret` for one app and choosing its `Guardar`.
- `set-state` covers the secret label: `Client Secret · sin configurar` before a save, and the configured state after it.

## How to get to it (user POV)

- Nav `Ajustes`.

## Driving it with ce-verify

Preconditions:

- Any fresh instance.

- **Whole journey.** Run `node $H browse --run <id> .claude/skills/verify-content-engine/recipes/ajustes.json`. It ends with `OK 8 pasos`.
- **Save.** Fill the first `Client ID` and `Client Secret` (`nth` 0) and click the first `Guardar`.
- **Second view.** `GET api/setup/apps` shows app `linkedin` with `clientId` configured, value `verify-client-id`, and `clientSecret` configured. The secret value is never returned.

## Gotchas

- Both apps have fields with the same names. Pick the app with `nth` (0 for personal, 1 for company).
- Instagram credentials are not here. They are server environment variables (`IG_APP_ID`, `IG_APP_SECRET`, `IG_CONFIG_ID`).
