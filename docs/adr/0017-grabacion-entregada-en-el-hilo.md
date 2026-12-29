# La grabación de un reel o una story se entrega en el hilo, y la misma grabación no se produce dos veces

Estado: aceptado (2026-12-28)

Amplía el [ADR 0014](0014-preproduccion-aprobada-en-el-hilo.md).

## Contexto

Un reel y una story de video ya se aprobaban en el hilo, pero la grabación se subía desde la ventana de la pieza. Un video adjunto al chat no servía como grabación: había que subirlo otra vez. Y repetir la subida de un video volvía a producirlo.

## Decisión

- **Dos entradas, un mismo recorrido.** La tarjeta sube el video con la carga reanudable de siempre. Un video adjunto lo prepara el coordinador con `proponer_grabacion` y la persona lo confirma. Las dos guardan la grabación igual y siguen el estado de la pieza.
- **Un adjunto no es la grabación hasta que la persona lo confirma.** También puede ser una referencia o un video terminado. Tiene que haberse enviado en ese hilo.
- **Una pieza por grabar también empieza en el hilo.** Sin adjunto, `proponer_grabacion` crea el reel o la story de video y escribe su guion. Así una story de video no depende de elegir su material en la ventana de la pieza.
- **La confirmación caduca si cambió la grabación o el video, no si avanzó la pieza.** Aprobar el guion entre la propuesta y la confirmación no obliga a pedirla otra vez.
- **Lo aprobado no se reescribe.** Si el guion ya está escrito, la grabación solo se guarda; si ya se aprobó, el video se produce. Solo una pieza que nace de una grabación escribe su guion a partir de lo que se dijo en ella.
- **El formato se elige al crear y no cambia por el archivo.** Un reel sale en los canales del perfil que lo admiten. Una story de video sale solo en Instagram, como story.
- **La grabación se reconoce por su huella.** El mismo archivo otra vez no interrumpe ni repite la producción, salvo que la pieza estuviera detenida: entonces la retoma. La voz en off ya funcionaba así y ahora comparten el código.

## Alternativas

- **Usar solo el video más reciente del hilo.** Ahorra una confirmación, pero produce sobre una referencia si la persona mandó dos videos.
- **Que el planner elija el formato, como en «Desde video».** En el hilo la persona ya dijo qué quiere, y si no quedó claro el coordinador pregunta.

## Consecuencias

- Las grabaciones guardadas antes de este cambio no tienen huella: la primera vez que se repitan se producen de nuevo.
- Una pieza aprobada para publicar no cambia de grabación desde el chat: hay que devolverla a revisión.
- El guion y las tomas quedan a la vista mientras se graba. La propuesta aprobada se abre con un botón.
- La actualización 224 del workspace le enseña al coordinador cuándo usar un video adjunto.
