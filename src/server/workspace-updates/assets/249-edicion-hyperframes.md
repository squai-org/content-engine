---
name: edicion-hyperframes
description: Cómo compone el productor un video sobre la grabación de la persona como carpeta nativa de HyperFrames - cortes, encuadre, animaciones, subtítulos y mezcla con la voz grabada.
---

# Edición sobre la grabación con HyperFrames

Se suma a `composicion-hyperframes` cuando la persona grabó el video. Ella es la protagonista: el montaje existe para que se le entienda y se le quiera seguir oyendo. Todo el montaje es tuyo, en el HTML; el servidor no corta, no dibuja subtítulos ni mezcla.

## La grabación

- `grabacion/video.mp4` es la grabación normalizada (1080×1920) con su voz. No la modifiques: el servidor la renueva si la persona sube otra.
- `grabacion/transcripcion.json` trae `duration` y `words`, cada palabra con su `start` y `end` en segundos del video. Es la referencia para cortar y sincronizar.

## Cortar

Quita lo que hace perder el hilo (pausas largas, repeticiones, arranques en falso) y conserva el sentido del guion aprobado. Una pausa también puede ser lo mejor de la toma: antes de una confesión o después de una cifra, déjala.

- Cada tramo es un `<video src="grabacion/video.mp4">` con su `id`, `data-start` (en el video final), `data-media-start` (en la grabación), `data-duration` y `data-has-audio="true"`, para que la voz suene con su imagen.
- Los cortes caen en el silencio entre dos palabras: a mitad de una, se oye el error.
- El encuadre se anima sobre un contenedor, nunca sobre el `<video>` cronometrado. La cara se queda dentro del cuadro y de la zona segura.

## Subtítulos y gráficos

Muchos lo verán sin sonido. Si la pieza lleva subtítulos, constrúyelos desde la transcripción con la referencia de la skill `hyperframes` (`references/captions.md`), en grupos cortos, dentro de la zona segura y sin tapar la cara. Corrige lo que el transcriptor oyó mal sin mover sus tiempos.

El instante de una palabra en el video final es el de la grabación, menos el `data-media-start` de su tramo, más el `data-start` de ese tramo.

Un gráfico se gana su lugar cuando muestra lo que la voz no puede: una cuenta que se hace en pantalla, el nombre que cuesta recordar, la comparación de la que habla.

## Mezclar

La voz se entiende siempre. La música va por debajo mientras se habla y puede subir en los tramos sin voz; los efectos no pisan palabras.

Antes de entregar, repasa cada corte: que no se coma una palabra y que el subtítulo diga lo que se oye. En `revision`, qué cortaste, cómo mezclaste y qué corregiste.
