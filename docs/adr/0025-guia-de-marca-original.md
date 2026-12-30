# La guía de marca se conserva como llegó y los demás documentos la completan

Estado: aceptado (2026-12-30)

Amplía el [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md) y el [ADR 0008](0008-cambios-de-archivos-por-chat.md).

## Contexto

La persona entrega su manual en el chat. Reescribirlo en los documentos del perfil pierde reglas y obliga a preguntar lo que ya decía.

## Decisión

- **El original no se toca.** Al confirmar, el adjunto se copia a `bases/perfiles/<perfil>/guia/<id>.<ext>`, donde los agentes del perfil lo pueden leer. Esa copia no se sobrescribe con otro contenido ni se borra.
- **`guia-de-marca.md` es su índice.** Nombra los archivos y anota qué dicen, con sus palabras. Es una base más: tiene historial, se restaura desde el chat, queda en los insumos de lo que está en marcha y llega a los agentes por el manifiesto.
- **La guía manda y los demás documentos completan.** Lo que falta se pregunta una vez y se guarda en el documento de su tema. Qué es imprescindible y cómo se pregunta lo dice el coordinador (actualización 210), no el código.
- **Activarla es una propuesta.** Un adjunto por sí solo es una referencia. Descartar deja la guía anterior.
- **Un archivo ilegible se detecta antes de enviarlo a Claude.** La API rechaza el turno entero por un PDF con contraseña o un archivo cortado. El coordinador recibe el motivo en su lugar.

## Alternativas

- **Enviar el PDF en cada ejecución.** Gasta contexto en cada llamada, también cuando el detalle no hace falta.
- **Repartir la guía entre los documentos del perfil.** Quedan dos versiones de la misma regla y se pierde el original.

## Consecuencias

- Un agente que no lee archivos recibe con `abrir` el texto y las imágenes del original. De un PDF tiene lo que anotó el índice.
- Para leer un PDF largo por páginas, Claude Code necesita `poppler-utils` en el servidor.
