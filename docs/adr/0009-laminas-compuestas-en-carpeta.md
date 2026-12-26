# El productor compone las láminas en la carpeta de la pieza y el servidor solo pone límites con motivo

Estado: aceptado (2026-12-26)

Amplía el [ADR 0005](0005-video-con-composicion-nativa.md) a las láminas y precisa el [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md) sobre los subagentes.

## Contexto

El [ADR 0005](0005-video-con-composicion-nativa.md) dejó al productor escribir cada video, mirarlo y corregirlo antes de entregarlo. Un post, un carrusel y una story de foto seguían en una sola respuesta JSON: el agente llenaba los campos de una plantilla sin ver cómo quedaba, y en los posts con foto solo podía cambiar la alineación y la posición. Las skills llegaban pegadas completas, cada corrección empezaba de cero y ningún agente veía las piezas anteriores de su perfil ([#249](https://github.com/squai-org/content-engine/issues/249)).

## Decisión

- **Un solo ciclo para todos los formatos.** Con los textos aprobados, el productor escribe `lamina-N.html` en la carpeta de la pieza, las mira con la herramienta `ver`, corrige y entrega. Su respuesta lleva solo lo que la app guarda. Las plantillas del perfil están en esa carpeta como punto de partida; puede usarlas, cambiarlas o componer otra cosa.
- **El servidor comprueba lo técnico y nada más:** que cada lámina exista, que se dibuje con la medida de la red y que no pida nada de fuera. No juzga la estética. Si un texto aprobado no se ve, se lo dice al productor una vez.
- **Buscar una foto es una ejecución aparte.** Quien escribe en una carpeta no tiene web, porque una página ajena podría dictar lo que se publica. El productor pide la foto con `buscar_foto` y otra ejecución, sin escritura, la busca.
- **El agente abre lo que necesita.** El mensaje ofrece las skills con su descripción y resume las últimas piezas del perfil, con la ruta de su imagen. En ideas y textos puede escribir borradores en una carpeta que se borra al terminar.
- **Una sesión por pieza y agente.** Corregir y reintentar continúan la conversación con la que se hizo la pieza. Se reconstruye desde lo guardado si se perdió, si cambió el agente o si cambiaron los documentos del perfil. Nunca sirve para otra pieza ni otro perfil. Los textos llevan otra conversación, que se guarda solo hasta que el agente responde: puede usar la web, y quien compone no.
- **Reintentar sigue el mismo encargo; otro encargo parte de lo que está en pantalla.** La carpeta conserva lo que quedó a medias solo si se reintenta lo mismo. Una corrección nueva empieza en la versión que la persona ve.
- **Un subagente para explorar, un encargo para lo demás.** Un subagente comparte la ejecución y el presupuesto de quien lo llama, y termina con ella: sirve para mirar y volver con una respuesta, no para un trabajo que se cancela o se cobra aparte. El productor puede delegar una exploración en `explorador`, que lee lo mismo que él, no escribe y gasta de su presupuesto. Solo con la versión de Claude Code comprobada.
- **La mirada nueva viene apagada.** `critico` ve la pieza, el encargo y la marca, sin saber cómo se hizo, y devuelve observaciones una vez. No bloquea, no puntúa ni propone otra dirección. Se enciende con `enabled: true` en su archivo si la [evaluación creativa](../evaluacion-creativa.md) muestra que mejora las piezas.
- **Topes por agente** en su archivo: modelo, esfuerzo, turnos, minutos y dólares. Al llegar a uno el trabajo queda guardado.
- **Todo límite tiene motivo.** Están en [Los límites de los agentes](../limites-de-los-agentes.md), y una prueba rechaza el que no lo tenga.
- **Versión fija de Claude Code**, en `deploy/claude-code.version`. El instalador y CI ponen esa, y el servidor avisa al arrancar si encuentra otra.

## Alternativas

- **Más campos en la plantilla** (tamaños, capas, máscaras). Cada idea nueva exigiría otra capacidad en el código, que es lo que el ADR 0005 retiró del video.
- **Que el agente reciba una imagen del render y responda correcciones en JSON.** Conserva el límite de lo que el JSON sabe describir.
- **Encender la mirada nueva desde el principio.** Cuesta otra ejecución por pieza y nadie ha medido si ayuda.

## Consecuencias

- Una pieza de láminas pasa de una ejecución a dos: escribir y componer. La segunda mira imágenes y puede dar varios turnos. Continuar la sesión y no pegar las skills compensa una parte; cuánto, solo se sabe midiendo.
- El productor puede salirse de la plantilla. Lo que la marca exige debe estar escrito en sus documentos.
- Las piezas anteriores se siguen viendo y reproduciendo con su plantilla. Corregir su aspecto las lleva a la carpeta como se dibujaron, con lo que hacían sus scripts ya resuelto, y toman las instrucciones de ahora con la marca con que se aprobaron.
- Un archivo de agente o skill editado en el servidor no se reescribe: la actualización 249 solo cambia los de fábrica. «Actualizaciones del workspace», en Archivos, dice cuáles cambió.
- El límite de escritura, los subagentes y las sesiones dependen de cómo Claude Code los aplica. `npm run comprobar-claude` lo comprueba sin gastar con el CLI instalado. Hay que correrlo antes de cambiar la versión.
- La preproducción todavía pide plantilla, alineación y posición, y un formato sin plantilla no se produce: eso cambia en [#219](https://github.com/squai-org/content-engine/issues/219).
