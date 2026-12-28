# El servidor cumple el alcance de una corrección del carrusel

Estado: aceptado (2026-12-27)

Amplía el [ADR 0010](0010-la-plantilla-es-un-punto-de-partida.md).

## Contexto

Las láminas de un carrusel comparten carpeta. Al pedir otra portada, el productor podía tocar las demás y la persona se enteraba por un aviso en el historial. Al pedir lo contrario, reorganizar todo el carrusel, la cantidad de láminas de la marca y los campos de la plantilla lo frenaban ([#220](https://github.com/squai-org/content-engine/issues/220)).

## Decisión

- **Un cambio es de unas láminas o del carrusel entero.** La persona lo dice con sus palabras, el coordinador lo propone como uno de los dos y la tarjeta dice qué no se toca antes de confirmar.
- **Si es de unas láminas, lo cumple el servidor.** Al recibir la carpeta devuelve las demás láminas y lo que comparten a como estaban, y conserva sus textos, su copy y la medida. Si lo que volvió atrás era compartido, el productor mira otra vez la suya, porque pudo cambiar.
- **Si es del carrusel entero, no hay más límite que el de la red.** Puede cambiar cuántas láminas son, su orden, su diseño y de qué referencias parte. El copy se conserva si no se pidió cambiarlo.
- **Quitar, sumar o mover una lámina es del carrusel entero,** aunque se pida señalando una. Lo que la persona confirmó en la tarjeta para unas láminas no se amplía con la respuesta del productor.
- **Cada versión guarda sus imágenes** hasta que la pieza termina, para comparar y volver.

## Alternativas

- **Confiar en la indicación.** Es lo que había: el aviso llegaba después del cambio.
- **Una carpeta por lámina.** Un estilo común habría que repetirlo en cada una, y rehacer el conjunto sería editar diez veces lo mismo.
- **Avisar de lo que cambió de más y dejar que la persona decida.** Le devuelve el trabajo de revisar láminas que no pidió tocar.

## Consecuencias

- Un cambio de estilo que afecta a todas (otra fuente, otro fondo común) se pide para el carrusel entero.
- Las piezas de antes muestran su versión de ahora. Las anteriores no tenían guardadas sus imágenes: se vuelve a ellas desde el hilo, sin verlas antes.
- La cantidad de láminas del sistema de diseño sigue valiendo al producir por primera vez, hasta [#247](https://github.com/squai-org/content-engine/issues/247).
