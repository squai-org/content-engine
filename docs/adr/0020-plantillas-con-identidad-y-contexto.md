# Una plantilla tiene identidad, contexto y versiones, y se guarda desde una pieza

Estado: aceptado (2026-12-29)

Amplía el [ADR 0010](0010-la-plantilla-es-un-punto-de-partida.md) y el [ADR 0004](0004-skills-de-video-y-salidas-por-publicacion.md).

## Contexto

Quien compone recibía las plantillas del formato como una lista de nombres de archivo, sin saber para qué servía cada una ni cómo se veía. La persona no podía guardar un diseño que le gustó, y nombrar una plantilla en un pedido no fijaba cuál ni en qué versión ([#221](https://github.com/squai-org/content-engine/issues/221)).

## Decisión

- **Una plantilla sigue siendo un archivo** `templates/<id>.html`. Su nombre visible, su contexto y su procedencia van en etiquetas `meta` del mismo archivo, así que el historial, la restauración y los insumos aprobados ya la cubren entera.
- **Se cita como `plantilla:<id>-v<n>`**, con el número de su historial. El nombre es una etiqueta. Lo que cita una pieza se fija con sus insumos, y una plantilla retirada sigue sirviendo mientras su historial la conserve.
- **Un diseño guardado lleva todas sus láminas** y lo que ellas usan, dentro del mismo archivo. No se convierte en campos: conserva los textos de la pieza de la que salió y quien compone los cambia. La hoja de marca no se copia, para que siga la vigente. Una foto que no es de la Biblioteca se guarda como recurso oculto.
- **Guardar es una propuesta** del ADR 0006. El nombre repetido se rechaza: la persona elige otro nombre o una versión nueva. Antes de guardar se dibuja para comprobar que sirve.
- **Quien compone elige.** Recibe el contexto y una muestra dibujada de cada plantilla del formato, y trae otras con `abrir_plantilla`. El código no puntúa, ordena ni recomienda. Cómo se decide está en la skill de láminas y en el coordinador, que cambia la actualización 221.
- **Una plantilla citada que falta no se reemplaza.** Desde el hilo no se propone la producción hasta resolverlo. En una ejecución automática la pieza se compone sin ella y lo avisa.

## Alternativas

- **Una tabla o una ficha aparte para el contexto.** Restaurar el diseño y su contexto serían dos operaciones que se pueden separar.
- **Convertir el diseño en una plantilla con `{{campos}}`.** Exige adivinar qué es variable y pierde lo que no cabe en los campos.

## Consecuencias

- El dibujo de las muestras se guarda en `cache/plantillas` por contenido y marca; la primera vez cuesta un render por plantilla.
- Cada versión de una pieza dice en `spec.templates` de qué plantillas tomó algo, según quien la compuso.
