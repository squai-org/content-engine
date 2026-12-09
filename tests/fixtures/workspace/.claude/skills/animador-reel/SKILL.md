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

## Personajes

Los personajes son de Open Peeps: línea en `--mid`, relleno blanco, sobre una forma redondeada con el color del servicio (`.peep-shape`). El mensaje trae el catálogo: personajes de marca (`sofi`, `tomas`, `nico`), caras, poses y accesorios. Usa el personaje y la expresión que pide el guion en `characters`.

- **Declara, no dibujes.** `<peep id="sofi" character="sofi" poses="pie-senala-1 pie-brazos-cruzados-1" faces="sorpresa alegria"></peep>`. El servidor lo cambia por un SVG en línea. Puedes agregar `class`, `style` (posición y tamaño) y `accessory` (o `accessory="ninguno"`).
- **Poses del mismo tipo.** Todas las poses de un `<peep>` son de pie, sentado o busto. Para pasar de pie a sentado usa otro `<peep>` y una transición.
- **Lo visible al empezar** es la primera pose y la primera cara de la lista; el resto queda oculto hasta que lo muestras.
- **Tamaño.** De pie, unos 600 px de ancho (≈0,55 de su lienzo); busto, unos 700 px. Deja libre la zona del texto.
- **Grupos**: `.peep-shape`, `.peep-body` con cada `.peep-pose[data-pose]`, `.peep-head` (gira en el cuello) con `.peep-hair`, cada `.peep-face[data-face]`, `.peep-beard` y `.peep-accessory`.

Recetas, siempre sobre `MARCO.timeline` con `MARCO.peep`:

- **Entrar con rebote**: `MARCO.peep.enter("#sofi", beat.start + 0.2)`. **Con máscara** (se descubre de abajo hacia arriba): `MARCO.peep.enter("#sofi", t, "mask")`. En el gancho, el texto ya está; el personaje puede entrar después.
- **Inclinar la cabeza**: `MARCO.peep.tilt("#sofi", -6, t)` y de vuelta `tilt("#sofi", 0, t + 1.2)`. Máximo ±8°: duda en la tensión, asentimiento en la definición.
- **Cambiar de cara**: `MARCO.peep.face("#sofi", "preocupacion", beat.start)` en el corte del beat; la expresión acompaña el mensaje (preocupación en la tensión, sorpresa en la definición, alegría en el remate).
- **Cambiar de pose**: `MARCO.peep.pose("#sofi", "pie-brazos-cruzados-1", t)` con corte, o `{ fade: 0.3 }` con fundido. Combínalo con un pequeño rebote del cuerpo: `MARCO.timeline.fromTo("#sofi", { y: 0 }, { y: -24, yoyo: true, repeat: 1, duration: 0.18 }, t)`.
- **Deslizar o rebotar** el personaje entero con `x`, `y` o `scale` sobre su `<svg>`; mostrar u ocultar el accesorio con `autoAlpha` sobre `.peep-accessory`.
- **Las extremidades no se animan**: vienen dibujadas en cada pose. Para un gesto distinto, cambia de pose.
- **Logos de herramientas**: `<tool-logo name="claude"></tool-logo>` (también `gemini`, `openai`, `claude-texto`, `gemini-texto`). Solo cuando el beat nombra la herramienta, sin alterarlo ni hacerlo protagonista.
