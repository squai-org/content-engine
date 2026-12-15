---
name: formal-publicacion
description: Exhaustively check content-engine's scheduled publishing (lifecycle.publishDue) against every interleaving of network results and user actions, within bounds. Use when a change touches publishDue, settle, the aprobada/revision/error moves in lifecycle.edit, retryPublication, remove, scheduled_at edits, or anything publishDue awaits.
---

# Formal check: scheduled publishing

## What it proves

`verification/publicacion.check.ts` runs the real `lifecycle.publishDue` with an in-memory store and a fake Instagram (`tests/support.ts` `setup`). Node runs one thread, so a user request can only run in between publishDue's steps at an `await`, and the slow `await` is the network call. At every network call, the checker tries:

- every network result: `sale` (published) or `falla` (error);
- each user action, taken through the same functions the API calls: `desaprobar` (`edit` → `revision`), `reaprobar` (`edit` → `aprobada`), `reintentar` (`retryPublication`, per channel), `borrar` (`remove`), and `posponer` (`edit` with `scheduled_at` 7 days later).

It walks every path depth-first within these bounds and checks three properties on each one:

| Id | Property | Harm if broken |
|---|---|---|
| P1 | The network only receives a piece the person has approved at that moment | A piece pulled back to review or deleted goes out anyway, which breaks "ninguna pieza se publica sin aprobación humana" |
| P2 | A piece goes out at most once per channel | A duplicate post on a client's account |
| P3 | The network never receives a piece before its scheduled date | A piece the person postponed goes out early |

The checker treats a user action as accepted only when the app accepts it. If `lifecycle` throws, the action counts as a 409 refusal and the person's intent does not change.

## Bounds and scope

- `PIEZAS` (default 2): due pieces, each owned by `squai`, approved, and set to go out on two channels: `squai/instagram` and `ana/instagram`.
- `ACCIONES` (default 1): user actions per path. The default explores 840 paths in about 5 minutes; nearly all of it is `createWorkspace` inside `setup()`, about 0.2 s per path. `ACCIONES=2` explores far more and takes much longer. Run it before you call a fix done.
- `OMITIR` (empty by default): actions to leave out, separated by commas, such as `OMITIR=borrar`. Use it to look past a known finding. Never use it to make a run pass.
- `TICKS` (default 2): scheduler ticks per path. Ticks run back to back, because the `ticking` guard in `pipeline.ts` stops them from overlapping.
- Out of scope: a server restart mid-publish (`recover` marks those publications as errors on purpose), the stale-date path (more than 24 h late), LinkedIn, `ChannelDisconnected`, channel activation and deactivation, and the network's own behavior. A pass covers only these bounds.

## Run

```bash
node --test verification/publicacion.check.ts
OMITIR=borrar,posponer node --test verification/publicacion.check.ts   # look past a known finding
ACCIONES=2 node --test verification/publicacion.check.ts               # deeper
```

The file is outside `tests/`, so `npm test` does not run it.

The checker prints the number of paths explored. On a violation it fails and prints, for each property, its shortest counterexample (fewest actions first, then fewest steps) as a story: each tick, each call to the network, each user action with whether the app accepted it, and the network's answer.

## Current status (at the sync commit)

The check **fails on P1 and P3**. These are known findings, not modeling errors. P2 holds within the bounds.

P1 has two counterexamples, both one user action long.

Counterexample 1: deleting a piece while it is being published. `remove` has no status guard, so its second channel still goes out.

```
— tick 1 del programador —
publishDue manda P1 en squai/instagram a la red (pieza guardada en publicando)
  la persona: borrar P1 → aceptado (la pieza queda en borrada)
  la red responde: publicada
publishDue manda P1 en ana/instagram a la red (pieza guardada en borrada)   ← P1
```

Counterexample 2: pulling a second piece back to review while the first one is being published. Run with `OMITIR=borrar,posponer` to see it.

```
— tick 1 del programador —
publishDue manda P1 en squai/instagram a la red (pieza guardada en publicando)
  la persona: desaprobar P2 → aceptado (la pieza queda en revision)
  la red responde: publicada
publishDue manda P1 en ana/instagram a la red (pieza guardada en publicando)
  la red responde: publicada
publishDue manda P2 en squai/instagram a la red (pieza guardada en publicando)   ← P1
```

P3 has the same shape as counterexample 2, with `posponer P2` in place of `desaprobar P2`.

Cause: `publishDue` reads the due pieces once (`scheduledUntil('aprobada', …)`) and the due publications once per piece, and then awaits the network. Two things go wrong:

- It never re-reads a piece before acting on it. `enter(ctx, item, 'publicando')` writes the status from the stale snapshot, so a piece the person moved to `revision` or postponed while an earlier piece was going out is published anyway.
- Inside one piece it keeps going through its `due` list after the person deleted the piece. `remove` accepts a piece in `publicando`.

Instagram publishes (reels poll the media container) take long enough for this to happen in production.

When a fix lands, the check must pass with the default bounds, with `ACCIONES=2`, and with no `OMITIR`. Then rewrite this section and move the sync commit.

## Is a failure a bug or a modeling error?

- The trace calls the real code, so a violation is a real ordering of real calls. Before you call it a bug, check two things. First, that each user action in the trace is one the UI or API allows at that status: the checker calls `lifecycle` directly, and `app.ts` might add a guard. Second, that the harness bookkeeping (`approved`, `dueAt`, `sent`) matches what the action means.
- A crash in the setup part of `run()`, before `— tick 1 —`, means `tests/support.ts` or the item creation path changed. Fix the harness, not the property.
- Never weaken a property or shrink the action set to make the check pass. Report the counterexample.

## Coverage and sync

Covered code:

- `src/server/lifecycle.ts`: `publishDue`, `settle`, `publicationDone`, `publicationFailed`, `publicationWaiting`, `edit` (moves to and from `aprobada`, `revision`, `error`, and `scheduled_at`), `retryPublication`, `remove`, `HUMAN_MOVES`, `DATE_LOCKED`
- `src/server/db.ts`: `scheduledUntil`, `listPublications`, `updatePublication`, `setStatus`
- `src/server/pipeline.ts`: the scheduler's `ticking` guard, which is the reason ticks don't overlap
- Harness: `tests/support.ts` (`setup`, `activate`, `copies`, `proposal`)

Last confirmed in sync at commit **c342fc2** (main, "Preproducción, material grabado y video por componentes… (#95)"). That commit added a second `await` before the network call (`verify()` of video outputs). Carousel pieces have no video, so the await returns at once, and the interleaving point is still the network call.

To check for drift, run `git diff c342fc2 -- src/server/lifecycle.ts src/server/db.ts src/server/pipeline.ts tests/support.ts`. If any covered function changed, re-read it and rerun the check. Also confirm that every `await` inside `publishDue` is still a point where the checker lets the person act. A new `await` before `enter(… 'publicando')` is a new interleaving point, and the harness needs a hook there. Move the sync commit forward in this file only after you have confirmed that the checker still describes the code at the new commit.

## Prove the check can fail

The check was shown failing on these breaks:

- P1 and P3: the current code (see above).
- P2: a scratch change to `edit` (the move to `aprobada`) that re-scheduled every publication not in `programada`, not only the ones in `error`. That means a re-approval also republishes channels where the piece already went out. With `OMITIR=borrar,posponer,desaprobar`, 512 paths in about 3 minutes, the checker found:

```
— tick 1 del programador —
publishDue manda P1 en squai/instagram a la red (pieza guardada en publicando)
  la red responde: publicada
publishDue manda P1 en ana/instagram a la red (pieza guardada en publicando)
  la red responde: falla
publishDue manda P2 en squai/instagram a la red (pieza guardada en publicando)
  la persona: reaprobar P1 → aceptado (la pieza queda en aprobada)
  la red responde: publicada
publishDue manda P2 en ana/instagram a la red (pieza guardada en publicando)
  la red responde: publicada
— tick 2 del programador —
publishDue manda P1 en squai/instagram a la red (pieza guardada en publicando)
  la red responde: publicada   ← P2: P1 en squai/instagram se publicó 2 veces
```

The scratch change was reverted with `git checkout -- src/server/lifecycle.ts`. After any change to the checker itself, repeat this break to confirm it still catches it. Revert it afterward.
