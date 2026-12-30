# Un video se aprueba en el hilo con una tarjeta que se arma con la pieza, y sus pasos los nombra el manifiesto

Estado: aceptado (2026-12-27)

Amplía el [ADR 0005](0005-video-con-composicion-nativa.md) y el [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md). El [ADR 0025](0025-una-tarjeta-por-pieza.md) la junta con las demás tarjetas que hicieron trabajar la pieza.

## Contexto

La preproducción de un video ya se aprobaba una sola vez, pero solo en la ventana de la pieza: quien pedía un motion en el chat tenía que salir del hilo para leer el guion y la propuesta ([#223](https://github.com/squai-org/content-engine/issues/223)). La propuesta tenía siempre cuatro partes escritas en el código, y el nombre de cada skill de video también: cambiarle el nombre a una detenía la producción.

## Decisión

- **La tarjeta no es una propuesta de acción.** Se arma con la pieza cada vez que se lee el hilo. Así aparece sola cuando la preproducción termina, cuenta lo mismo en todos los hilos, sobrevive a un reinicio y sigue bien si la pieza se aprobó desde su ventana. Lo único que se guarda es que la persona pidió verla en otro hilo.
- **Se aprueba lo que se leyó.** La tarjeta lleva la huella de lo que muestra y la aprobación la devuelve. Si el guion cambió entretanto, no se aprueba y se muestra el nuevo. Repetir la aprobación devuelve en qué va.
- **La voz en off es lo único que se espera.** Se sube en la misma tarjeta, antes o después de aprobar. Un audio adjunto al chat solo se usa si la persona confirma que es la voz: el coordinador lo prepara con `proponer_voz`. El dictado llega como texto y no pasa por ahí.
- **Llevar voz o no cambia lo que se aprueba.** Mientras no se produzca se puede cambiar, y la propuesta se escribe y se aprueba de nuevo.
- **Un cambio pedido antes de aprobar reescribe la propuesta.** Antes se guardaba en el mensaje de la pieza y llegaba a quien compone, sin que la persona lo viera escrito.
- **Las partes de la propuesta las decide la skill.** La respuesta es una lista de título y texto. Las piezas de antes guardan sus cuatro partes y se leen con el nombre que tenían.
- **El manifiesto dice qué skill usa cada paso.** Cuatro claves en la sección del productor. El servidor pide que exista la que el manifiesto nombra, y conserva la decisión del ADR 0005: sin ella no se produce por otra vía. Una línea vacía es una decisión de la persona y no detiene nada.

## Alternativas

- **Crear una propuesta de acción al terminar la preproducción.** Habría que rehacerla con cada edición, cerrarla cuando la pieza se aprueba en su ventana y repetirla si el servidor se detiene justo antes de guardarla.
- **Seguir sin la skill cuando falta.** Un video sin su guía de composición o de audio sale, pero no como lo pide la marca, y nadie se entera de por qué.
- **Reconocer una skill renombrada comparando su texto con el historial.** Acierta mientras nadie la edite. El nombre de su encabezado y el manifiesto dicen lo mismo sin adivinar.

## Consecuencias

- El copy por canal se escribe con la preproducción, pero la tarjeta no lo muestra: se lee con el video, antes de publicar.
- Un reel o una story de video también se aprueban en el hilo. Su grabación se entrega ahí mismo desde el [ADR 0017](0017-grabacion-entregada-en-el-hilo.md).
- Una skill a la que se le cambian a la vez la carpeta y el encabezado necesita también su línea en el manifiesto. El aviso lo dice.
- La actualización 223 del workspace saca los nombres de las skills de las líneas por formato y los pone en las de cada paso. La skill de la propuesta se reemplaza solo si está como se entregó: una que alguien cambió sigue sirviendo.
- Volver a una versión anterior de la app deja sin leer las propuestas escritas con esta forma: hay que preproducir otra vez las que no se hayan aprobado.
