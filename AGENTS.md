## Agent skills

### Desarrollo de #194

El entorno de #237 ya está operativo. Para las entregas de #194, partir de `origin/v2` y dirigir los PR a `v2`. Comprobar la rama base antes de publicar. Cada push integrado y validado por CI se despliega en `https://contenido.squai.io/v2/`. No usar el workflow Deploy de producción, fusionar en `main`, volver a clonar el workspace ni ejecutar pruebas con envíos reales. El cambio a la raíz requiere aprobación explícita al terminar #194. Ver `deploy/v2/README.md`.

### Issue tracker

Issues live in GitHub Issues for `squai-org/content-engine` (via `gh`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.
