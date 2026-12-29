# Un archivo terminado es una pieza sin producción

Estado: aceptado (2026-12-28)

Amplía el [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md).

La persona puede adjuntar una imagen o un video ya hecho y pedir que se publique. La aprobación, la agenda, los envíos por red, los reintentos y la limpieza ya existen para las piezas, así que el archivo se guarda como una pieza y no como una entidad nueva.

## Decisión

- `items.final_file` marca la pieza y guarda el adjunto, sus medidas y lo pedido que falta por confirmar. Con esa marca el servidor no la produce, no la edita y no le aplica automatizaciones.
- Los bytes se copian sin tocarlos a la primera versión de la pieza. Cambiar el archivo crea otra versión y retira la aprobación.
- `publications.format` permite que el mismo archivo salga en el feed de un destino y como story en otro. En el feed, un video usa el formato reel.
- `preparar_archivo` guarda los datos en las veces que haga falta. Cuando no falta nada deja la propuesta `publicar` de siempre: hay una sola confirmación. La misma lista de faltantes bloquea la tarjeta, la API de programación y el cambio de estado.
- Un texto ausente está pendiente. Una versión de texto vacía es una omisión que decidió la persona.
- Los límites que se comprueban son los técnicos que documenta cada red. Cómo se escribe un copy lo dicen las skills del perfil.

## Consecuencias

- El hilo muestra una sola tarjeta por publicación, corta, con su estado de ahora. Lo que se confirma se ve completo en el visor, y el botón de confirmar está solo ahí (decisión del 2026-12-29).
- Instagram documenta solo JPG para imágenes. Si un destino no recibe la imagen original, el servidor le prepara una copia en JPG sin preguntar, y el visor lo dice antes de confirmar (decisión del 2026-12-29; antes la persona tenía que aceptarla). La transparencia queda sobre blanco.
- La copia es solo para los destinos que la necesitan: los demás reciben el original, que se conserva. Por eso sumar o quitar Instagram no cambia el archivo ni la aprobación de otro destino. Se hace la primera vez que hace falta y se descarta al cambiar el archivo.
- La aprobación sigue siendo por destino, como en las demás piezas. Un destino confirmado sale a su hora aunque después se sume otro al que le falte algo; el coordinador lo avisa.
- Una pieza tiene una sola fecha. El mismo archivo en dos redes a distinta hora son dos piezas.
- Si una red no admite un video, el chat dice el motivo con el límite y lo que mide el archivo, y propone salidas en lugar de pedir otro (decisión del 2026-12-29). Si dura de más, se puede cortar un tramo; si es el formato, el códec, el peso o las medidas, se puede convertir. Lo elige la persona.
- El corte y la conversión tienen su propia tarjeta (`version-de-video`). Al confirmarla, la cola prepara el video y después aparece la tarjeta de publicar con el resultado. Son dos confirmaciones: una para tocar el video y otra para publicarlo.
- La versión es de los destinos elegidos (`final_file.versions`); los demás reciben el original, que se conserva. Se descarta al quitar el destino o cambiar el archivo.
- Qué tramo conviene lo dicen las instrucciones del coordinador. El servidor solo comprueba los límites de cada red.
