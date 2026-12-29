# Un archivo terminado es una pieza sin producción

Amplía el [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md).

La persona puede adjuntar una imagen o un video ya hecho y pedir que se publique. La aprobación, la agenda, los envíos por red, los reintentos y la limpieza ya existen para las piezas, así que el archivo se guarda como una pieza y no como una entidad nueva.

## Decisión

- `items.final_file` marca la pieza y guarda el adjunto, sus medidas y lo pedido que falta por confirmar. Con esa marca el servidor no la produce, no la edita y no le aplica automatizaciones.
- Los bytes se copian sin tocarlos a la primera versión de la pieza. Cambiar el archivo crea otra versión y retira la aprobación.
- `publications.format` permite que el mismo archivo salga como publicación en un destino y como story en otro.
- `preparar_archivo` guarda los datos en las veces que haga falta. Cuando no falta nada deja la propuesta `publicar` de siempre: hay una sola confirmación. La misma lista de faltantes bloquea la tarjeta, la API de programación y el cambio de estado.
- Un texto ausente está pendiente. Una versión de texto vacía es una omisión que decidió la persona.
- Los límites que se comprueban son los técnicos que documenta cada red. Cómo se escribe un copy lo dicen las skills del perfil.

## Consecuencias

- Instagram documenta solo JPG para imágenes. Un PNG no se convierte en silencio: el coordinador lo explica y la persona acepta la conversión o quita ese destino.
- Una pieza tiene una sola fecha. El mismo archivo en dos redes a distinta hora son dos piezas.
- Un video que la red no admite no se recodifica: se pide otro archivo.
