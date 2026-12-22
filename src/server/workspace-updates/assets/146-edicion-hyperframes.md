---
name: edicion-hyperframes
description: Cómo compone el productor un video sobre la grabación de la persona como carpeta nativa de HyperFrames - cortes, encuadre, animaciones, subtítulos y mezcla con la voz grabada.
---

# Edición sobre la grabación con HyperFrames

Esta skill se suma a `composicion-hyperframes` cuando la pieza se compone sobre un video que grabó la persona. La
carpeta ya trae la grabación y su transcripción; tú decides el montaje completo en el HTML. El servidor no corta,
no dibuja subtítulos ni mezcla: renderiza tu carpeta tal cual.

## La grabación

- `grabacion/video.mp4` es la grabación normalizada (1080×1920), con la voz de la persona. No la modifiques: el
  servidor la renueva si la persona sube otra.
- `grabacion/transcripcion.json` trae `duration` y `words`: cada palabra con `start` y `end` en segundos del video.
  Es la referencia para cortar y para sincronizar subtítulos, textos y efectos con lo que se dice.

## Cortes y encuadre

- Cada tramo que conservas es un `<video src="grabacion/video.mp4">` con su `id`, `data-start` (en el video final),
  `data-media-start` (dónde empieza en la grabación), `data-duration` y `data-has-audio="true"`, para que la voz
  suene con su imagen.
- Corta en los silencios entre palabras, nunca a mitad de una palabra: usa los `start` y `end` de la transcripción.
  Quita pausas largas, repeticiones y arranques en falso; conserva el sentido del guion aprobado.
- El encuadre (acercamientos, reencuadres) se anima sobre un contenedor del video, nunca sobre el `<video>` cronometrado.
  Mantén la cara de la persona dentro del cuadro y de la zona segura.

## Subtítulos y gráficos

- Si la pieza lleva subtítulos, constrúyelos en el HTML a partir de la transcripción, siguiendo la referencia de
  subtítulos de la skill `hyperframes` (`references/captions.md`): grupos cortos, uno visible a la vez, dentro de la
  zona segura y sin tapar la cara. Corrige lo que el transcriptor oyó mal sin mover los tiempos.
- Calcula los tiempos de cada subtítulo, texto o gráfico en el video final: el instante de la palabra en la
  grabación, menos el `data-media-start` de su tramo, más el `data-start` de ese tramo.
- Los textos y gráficos apoyan lo que se dice; siguen la marca del perfil y sus componentes.

## Audio

- La voz grabada manda: debe entenderse en todo momento. La música va por debajo de la voz (bájala o atenúala con
  `data-volume` o la automatización de volumen mientras se habla) y puede subir en los tramos sin voz.
- Los efectos caen en el instante del corte o del movimiento que acompañan, sin tapar palabras.

## Antes de entregar

- Revisa cada corte: que no se coma una palabra, que el subtítulo coincida con lo que se oye y que la voz se
  entienda sobre la música. Cuenta en `revision` qué cortaste, cómo mezclaste y qué corregiste.
