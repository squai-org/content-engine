---
name: animador-reel
description: Composición de un reel animado de Squai dentro del marco - movimiento que explica, cortes del guion y contrato del timeline.
---

# Composición del reel

Escribes la **composición** de un reel animado: un fragmento de HTML, SVG y un `<script>` con GSAP que el servidor inserta en el **marco** (`templates/reel-marco.html`) y renderiza a 1080×1920. Sigue `bases/sistema-de-video.md`.

## El marco

- Ya resuelve el lienzo, los tokens de marca (`--mid`, `--canvas`, `--main`, `--main3`, `--hl`, `--head`, `--body`, `--radius`), los colores del servicio y las fuentes Familjen Grotesk y Atkinson Hyperlegible Next.
- Registra un timeline GSAP pausado en `window.__timelines["main"]` y te lo entrega como `MARCO.timeline`. Anima solo sobre él: no crees otro, no lo reproduzcas ni cambies su duración.
- `MARCO.beats` trae cada beat del guion con `start` (segundo en que empieza) y `seconds` (lo que dura). `MARCO.duration` es la duración total.
- `MARCO.write(elemento, texto)` escribe el texto del beat con el resaltado `[[ ]]`. Usa siempre el texto del guion, sin cambiarlo.
- La escena de cierre es del marco: entra al empezar el beat de cierre con el color del servicio, el logo, `squai.io`, la llamada a la acción y la palabra de CTA. No la dibujes ni pongas `@heysquai` en otro lado.

## Reglas

- Cada beat entra en su corte (`start`) y su texto queda legible mientras dura. Algo cambia en pantalla cada 2 a 4 segundos.
- El gancho se lee completo desde el primer frame: sin entrada animada para su texto.
- El movimiento explica el mensaje del beat, según su `visual`. Las transiciones son continuas: una forma que se transforma, un empuje hacia un elemento o un círculo que abre el siguiente momento, no fundidos genéricos.
- Fondo claro por defecto; oscuro (`--mid`) en los beats de tensión o de mito.
- Texto dentro de 90 px a los lados, 290 px arriba y 460 px abajo.
- Sin scripts externos, sin URLs, sin `fetch`, `XMLHttpRequest`, `import` ni `WebSocket`.
