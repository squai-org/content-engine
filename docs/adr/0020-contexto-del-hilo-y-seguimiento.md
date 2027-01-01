# El hilo avisa lo que cambió, y cada respuesta dice con qué se hizo

Estado: aceptado (2026-12-29)

Amplía el [ADR 0015](0015-actividad-en-vivo-del-chat.md).

## Contexto

El coordinador recibe al empezar la estrategia, las fichas, la marca y una línea por pieza, y desde ahí sigue en la misma sesión de Claude. Pero cualquier cambio en cualquier pieza, hasta pasar de «produciendo» a «revisión», tiraba esa sesión: el turno siguiente volvía a recibir todo y perdía lo que el coordinador ya había abierto. Con 39 piezas de prueba, un turno pasaba de unos 470 caracteres a más de 25.000.

De una respuesta se guardaban sus pasos y su costo total, pero no con qué modelo o versión se hizo, cuánto se leyó en cada llamada, por qué se rehízo la sesión, ni si Claude tuvo que reintentar. Sin eso no se sabe qué encarece o frena a un agente ([#194](https://github.com/squai-org/content-engine/issues/194)).

## Decisión

- **Al empezar, el coordinador recibe las piezas y dónde están la estrategia, las fichas y la marca.** Abre el documento que necesita con sus herramientas, y el pedido inicial no crece con el catálogo ([#201](https://github.com/squai-org/content-engine/issues/201)). Al principio recibía la estrategia y las fichas completas.
- **Si cambian piezas, el hilo sigue en su sesión y recibe solo esas líneas**, con la indicación de que reemplazan lo anterior. Anthropic recomienda avisar los cambios en la conversación y no rehacer su comienzo ([caché de Claude Code](https://code.claude.com/docs/en/prompt-caching)).
- **Con los encargos y las propuestas del hilo pasa lo mismo.** La sesión recibe lo que cambió desde su última respuesta y, en corto, lo que sigue pendiente. Ver el [ADR 0355](0355-el-informe-de-cada-version.md).
- **La sesión se rehace cuando seguir en ella no sería fiel:** si cambian las instrucciones, la estrategia, las fichas, la marca o la tarea, si algo sale de la memoria o si una pieza deja de estar en el perfil. Lo retirado no puede quedarse en una sesión.
- **También se rehace si seguir costaría más:** con piezas cambiadas y la sesión fuera de la caché del proveedor, o de más de 60.000 tokens.
- **Un cambio se da por avisado solo si el turno terminó.** Si falla, el siguiente lo vuelve a decir.
- **Cada respuesta de un agente deja una fila en `agent_runs`:** modelo, esfuerzo, versión, sesión y su motivo, reintentos, costo, duración y lo leído en cada llamada. Sale del stream que el servidor ya lee: no llama de más a Claude ni abre otro proceso.
- **No guarda textos.** El pedido, los pasos y la respuesta ya están en los eventos de la ejecución.
- **El seguimiento nunca cuesta una respuesta.** Si no se puede guardar, queda en los registros y la respuesta sale igual.
- **Se conserva 30 días**, como los registros, y se resume al abrir Servidor, «Agentes».

## Alternativas descartadas

- **Empezar solo con un índice y que el coordinador abra lo que necesite:** ahorra poco y arriesga que escriba un encargo sin haber leído la estrategia.
- **Seguir siempre en la sesión:** una muy larga o ya fuera de caché cuesta más de releer que de rehacer.
- **OpenTelemetry con un recolector aparte:** es otro servicio en la misma máquina para responder lo que cabe en una tabla.

## Consecuencias

- Las sesiones de antes de este cambio se rehacen una vez.
- Lo que el coordinador abrió de una pieza puede quedar viejo dentro de la sesión. Se le avisa, y una propuesta preparada sobre otra versión se sigue rechazando al confirmarla.
- El ahorro por turno es de unos centavos. Lo que más cambia es que el coordinador no pierde lo que ya leyó.
