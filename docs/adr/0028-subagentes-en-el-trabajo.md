# Los subagentes se ven dentro del trabajo, y la Cola sale del menú

Estado: aceptado (2026-12-30)

Cierra lo que dejó abierto el [ADR 0026](0026-el-trabajo-junto-al-chat.md). Conserva del [ADR 0009](0009-laminas-compuestas-en-carpeta.md) que un subagente comparte la ejecución y el presupuesto de quien lo llama, y termina con ella.

## Contexto

Un subagente solo dejaba su nombre delante de cada paso. Con dos a la vez no se sabía de quién era cada resultado, ni cuándo empezó o terminó cada uno. Lo que el servidor pide aparte dentro de una producción, la mirada del crítico y la búsqueda de una foto, tampoco se distinguía de lo que hace el productor.

La Cola se quedó en el menú mientras el panel no lo cubriera todo.

## Decisión

- **Cada evento guarda su llamada y de quién es** (`call` y `helper` en `job_events`). Los resultados se juntan con su llamada, no por orden de llegada.
- **Un subagente es una fila del trabajo** con su estado, lo que hace y cuánto lleva. Por dentro: lo que le pidieron, lo que hizo y lo que encontró.
- **El crítico y la búsqueda de foto cuentan igual** que un subagente de Claude Code. Son otra ejecución de Claude que ayuda a la primera, y para la persona es lo mismo.
- **Solo se miran.** Se le habla al coordinador, y detener el trabajo detiene a todos.
- **Si uno falla se dice sin el error técnico**, que está en la ejecución.
- **La Cola sale del menú.** Su lista es la pestaña Ejecuciones de Servidor, con cancelar, reejecutar y los registros. El costo de la semana va junto al costo por agente. Un enlace viejo a la Cola abre Servidor.

## Alternativas

- **Una tabla de subagentes.** Los eventos ya dicen todo; bastaba saber de quién es cada uno.
- **Contar sus pasos entre los del productor.** Es lo que hacía confuso leerlo.
- **Quitar la lista de ejecuciones.** El orden de la memoria y las lecturas de la Biblioteca solo se ven y se cancelan ahí.

## Consecuencias

- Las ejecuciones anteriores no muestran subagentes: no guardaron de quién era cada paso.
- El crítico sigue apagado. Al encenderlo aparece sin cambiar nada más.
- Quien sume una ejecución de ayuda en el servidor la pide con `helped`, y le pone nombre en `HELPERS` si el de su agente no se entiende.
