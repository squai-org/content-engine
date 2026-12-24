# Agenda y vuelta al hilo de origen

Calendario por semana shows, for the filtered profile, its pieces, `Pendientes` and free slots. Moving a date (drag or `Reprogramar`) previews it and saves only on `Confirmar`. A piece born in a conversation offers `Ver conversación`, and the chat arrow goes back to the same day.

## How to get to it (user POV)

- Nav `Calendario`, then `Semana`. Direct link: `/?vista=calendario&perfil=<profile>&dia=YYYY-MM-DD&modo=semana`.

## Driving it with ce-verify

On a fresh `launch --run agenda --agentes-falsos`:

```bash
node $H api --run agenda POST api/items '{"title":"Pieza de agenda","format":"carrusel","profile_id":"squai","scheduled_at":"2030-05-01T14:00:00.000Z"}'
node $H api --run agenda POST api/profiles/squai/conversations '{"text":"Prepara la pieza de agenda","key":"agenda-000001"}'
# Nothing in the API links a piece to a message yet (the coordinator will), so write it in the disposable database:
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('.verify/agenda/data/content.db');db.exec(\"update items set conversation_id=(select id from conversations), message_id=(select min(id) from conversation_messages) where title='Pieza de agenda'\")"
node $H browse --run agenda .claude/skills/verify-content-engine/recipes/agenda.json   # OK 37 pasos
```

On a failure, record the failing step (`browse.log` has its number), what the recipe expected and what `aria`/the screenshot shows.

## Gotchas

- Free slots come from the profile's planning and only reach 28 days ahead, so a fixed date far in the future shows none. To check them, put a slot with `PUT api/profiles/squai/planning` and open the current week.
