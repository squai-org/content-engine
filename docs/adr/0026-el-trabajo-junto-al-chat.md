# El trabajo se ve en un panel junto al chat

Estado: aceptado (2026-12-30)

Lleva al trabajo aparte lo que el [ADR 0023](0023-trabajo-de-la-ia-y-respuesta.md) hizo con la respuesta. Cambia el [ADR 0015](0015-actividad-en-vivo-del-chat.md) en dónde se detiene algo. Conserva el [ADR 0025](0025-una-tarjeta-por-pieza.md): una sola tarjeta por pieza en cada hilo.

## Contexto

Para saber en qué iba una pieza había que salir del chat a la Cola, o leer «Componiendo el video con lo que aprobaste» todo el rato ([#194](https://github.com/squai-org/content-engine/issues/194)). La Cola muestra ejecuciones, no piezas, y no dice qué hace cada una. Tampoco se veía junto qué corre, qué espera turno y qué espera a la persona.

## Decisión

- **El trabajo se sigue a la derecha del chat**, en el Panel lateral del kit. Primero la lista: Te esperan, En curso, En espera y Terminados hoy. Al elegir uno, qué hace, cuánto lleva y lo que ya hizo. En el teléfono va encima del chat.
- **En el hilo queda una tarjeta corta**, con el mismo estado y la misma frase. Tocarla abre su detalle.
- **Un trabajo es uno aunque se repita.** Se identifica por su pieza o su encargo, no por su ejecución. Los reintentos no suman filas.
- **Se detiene y se repite desde su detalle.** El botón de la caja del chat detiene solo la respuesta del coordinador.
- **Cada paso sale de algo que pasó**: una herramienta que usó el agente o un paso que anotó el servidor. Se cuenta con palabras de la persona y una sola vez. Lo que no tiene frase no se cuenta. No hay comandos, archivos ni nombres técnicos.
- **El porcentaje es solo el del render.** Antes, la barra no promete cuánto falta.
- **Lo que espera turno dice detrás de qué va**, y lo que se repite solo, a qué hora y qué intento es.
- **Cada perfil ve lo suyo.** Si va detrás de una pieza de otro perfil, dice «otro trabajo». El plan y el informe de la semana son de todos.
- **El panel se abre solo cuando empieza un trabajo**, sin quitar el foco. Si la persona lo cierra, no se vuelve a abrir solo.

## De dónde sale

T3 Code abre los subagentes en el panel derecho y muestra el tiempo junto a lo que hace. El kit da el panel de 340 px, el Progreso de la IA, la tarjeta clicable, la Lista y la Insignia. El kit no define la marca de estado de cada fila: es un punto de 8 px en `acento` mientras corre, un aro en `control-contorno` mientras espera y el ícono de `exito` o `error` al terminar.

## Alternativas

- **Todo dentro de la tarjeta.** Con pasos y varios trabajos a la vez, el hilo se vuelve un tablero.
- **Mejorar la Cola.** Sigue lejos de donde se pidió el trabajo.
- **Guardar los avances en otra tabla.** Ya están en los eventos de cada ejecución.

## Consecuencias

- Una herramienta nueva del productor necesita su frase en `activity.ts`, y un paso nuevo del servidor, en `work-steps.ts`. Sin ella no se ve.
- La lista se pide cada 4 segundos y el detalle, cada segundo mientras corre.
- La Cola siguió en el menú hasta que el panel cubrió también a los subagentes ([ADR 0028](0028-subagentes-en-el-trabajo.md)).
