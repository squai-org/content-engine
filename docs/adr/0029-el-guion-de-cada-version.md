# Cada versión de un video guarda su guion, y un ajuste parte de lo que está en pantalla

Estado: aceptado (2026-12-30)

Lleva a los videos lo que el [ADR 0013](0013-el-servidor-cumple-el-alcance-de-una-correccion.md) hizo con el carrusel.

## Contexto

Una persona pidió reemplazar el guion de un motion. El video cambió, y el campo del guion siguió con el aprobado en la preproducción: quien compone no devolvía el guion, así que nadie lo actualizaba. Una semana después pidió solo otras transiciones y salió un video con el guion viejo. El coordinador lo había leído de la pieza y lo copió en la indicación. La carpeta de trabajo ya no tenía la composición, y el productor la rehízo desde ese «guion aprobado». Al pedir la versión anterior, el coordinador solo podía abrir la actual.

## Decisión

- **Quien compone devuelve el guion como quedó**, y se guarda en la pieza y en la versión.
- **Un ajuste parte de la composición de la versión en pantalla.** Si la carpeta de trabajo no la tiene, el servidor la repone. El encargo lleva los datos: la versión, sus textos, el guion guardado, la propuesta y si la persona pidió conservar el guion. Si el guion guardado no coincide con la composición, vale la composición. Cómo se corrige el video lo dice la skill.
- **Al ajustar un video se dice si el guion cambia.** El coordinador lo declara y la tarjeta lo muestra antes de confirmar. Si queda igual, el servidor busca en la composición nueva los textos que se leían y, si falta alguno, el productor tiene otro turno para devolverlo.
- **Si aun así cambió, el video se entrega y el hilo lo avisa.** La versión anterior se conserva.
- **El coordinador lee cualquier versión de una pieza**, con los textos de su composición. Son también lo que corrige a un guion guardado antes de esta decisión.

## Alternativas

- **Sacar el guion del HTML y guardarlo.** Su orden no siempre es el de las escenas, y no trae lo que se dice en una grabación.
- **Reescribir los guiones viejos con una migración.** Por lo mismo, no se puede saber el orden sin mirar el video. Se corrigen solos en el siguiente ajuste.
- **Detener la entrega si el guion cambió.** Un texto partido de otra forma para animarlo dejaría la pieza en error.

## Consecuencias

- Hasta su siguiente ajuste, la ventana de una pieza de antes muestra el guion viejo. El coordinador y el productor reciben además lo que está en pantalla.
- Los textos que una composición escribe desde su código no se ven en el HTML: no se pueden comprobar ni mostrar.
