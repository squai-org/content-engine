## La app es un puente

La app conecta a la IA con la publicación y la orquestación de piezas. Todo lo que la IA usa para producir está en documentos que la persona puede editar desde la app: skills, marca, sistema de video y contexto.

- En código: datos, permisos, estados, versiones, herramientas, formato de respuesta, límites técnicos de cada red y cómo la IA gestiona los datos hacia la app, por ejemplo qué se guarda y qué se actualiza en una pieza con ajustes.
- Nunca en código: instrucciones de cómo producir una pieza, criterios creativos o de revisión, márgenes, tono ni valores de respaldo de ellos. La descripción de una herramienta, un error o un reintento dice qué dato se entrega o falta, no cómo producir la pieza ni con qué criterio.
- Si la IA produce algo mal, se corrige primero el documento. Se toca el código solo si faltó un dato o una herramienta.
- Antes de abrir un PR, revisar en el diff cada texto que recibe la IA.
- Si solo cambia cómo produce la IA, se edita el documento desde la app, sin PR.
- Antes de escribir una actualización del workspace para llevar ese cambio a otros espacios, preguntar.
- Del código, a la IA solo le llegan datos, formato de respuesta y límites técnicos o de seguridad. Cómo interpretarlos va en la skill o en el documento del agente.
- Cada PR, o cada hotfix, lista los textos nuevos que recibe la IA y por qué no van en un documento.

## Agent skills

### Desarrollo de #194

El entorno de #237 ya está operativo. Para las entregas de #194, partir de `origin/v2` y dirigir los PR a `v2`. Comprobar la rama base antes de publicar. Cada push integrado y validado por CI se despliega en `https://contenido.squai.io/v2/`. No usar el workflow Deploy de producción, fusionar en `main`, volver a clonar el workspace ni ejecutar pruebas con envíos reales. El cambio a la raíz requiere aprobación explícita al terminar #194. Ver `deploy/v2/README.md`.

### Issue tracker

Issues live in GitHub Issues for `squai-org/content-engine` (via `gh`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.
