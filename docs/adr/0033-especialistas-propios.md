# Un especialista propio es un archivo del perfil que solo consulta

Estado: aceptado (2026-12-30)

Amplía el [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md) y precisa el [ADR 0009](0009-laminas-compuestas-en-carpeta.md) sobre los subagentes. No cambia el límite del [ADR 0007](0007-aislamiento-por-perfil.md).

## Contexto

Hasta aquí un especialista era un agente de la app, igual para todos los perfiles, y quién atendía cada encargo estaba en el código. La persona no podía crear uno para un trabajo propio ni cambiar quién hace qué sin desplegar ([#214](https://github.com/squai-org/content-engine/issues/214)).

## Decisión

- **Un archivo por especialista**, en `bases/perfiles/<id>/especialistas/<nombre>.md`. Es del perfil: el límite de lectura del ADR 0007 ya cubre esa carpeta, y otro perfil no lo ve ni lo encarga. Se lee, se cambia y se restaura como cualquier archivo.
- **El alta es una propuesta** del ADR 0006. Muestra objetivo, instrucciones, perfil y herramientas. Los permisos salen de campos cerrados: nada escrito en el objetivo, en las instrucciones o en un adjunto los amplía. Cambiar el archivo después tampoco: para otras herramientas se da de alta otro.
- **Solo consulta.** Tiene `buscar` y `abrir`, acotadas a su perfil. Puede declarar además la web y la ayuda de `explorador`. No recibe herramientas que creen, cambien, programen o publiquen, y ninguna rutina lo ejecuta.
- **Un tipo de encargo, `especialista`**, para todos. Corre en la cola con el nombre del especialista, así que se detiene, se reintenta y se cuesta como los demás. Devuelve un resumen, y las versiones leídas las registra el servidor.
- **Contexto propio.** Recibe el encargo, los materiales señalados y las skills que nombra su archivo. No recibe la conversación, la memoria ni las skills del coordinador.
- **La delegación nativa es una ayuda dentro del encargo.** Con la versión comprobada de Claude Code, `explorador` recibe las mismas consultas que el especialista y nada del disco. Con otra versión el especialista hace solo el mismo trabajo, con los mismos permisos.
- **Quién atiende cada encargo está en `contexto/encargos.md`.** Se rechaza guardar un agente que no existe o dejar un encargo sin agente. Si el agente desaparece del disco, atiende el de fábrica. El montaje de video no está en la lista: su productor es único.

## Alternativas

- **Subagentes nativos llamados por el coordinador.** Se descartó en el ADR 0006: no se detienen ni se cuestan aparte.
- **Guardarlos en `.claude/agents`.** Esa carpeta es General: cada perfil vería los de los demás.

## Consecuencias

- El nombre de un especialista no puede ser el de un agente de la app.
- `npm run comprobar-claude` comprueba la delegación con el CLI instalado. Hay que correrlo antes de cambiar la versión.
