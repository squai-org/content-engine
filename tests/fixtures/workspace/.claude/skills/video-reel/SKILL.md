---
name: video-reel
description: Guion de un reel animado de Instagram, en beats con rol narrativo, que el servidor valida, cronometra y anima.
---

# Guion del reel

Si la pieza trae un video grabado y su transcripción, no uses esta skill: aplica edicion-video.

El reel animado explica un tema en la duración del bloque de valores de `sistema-de-video.md`, sin voz en off: el texto en pantalla cuenta la historia completa. Lo entregas como **guion** en `guion`: la variante y la lista de beats, en orden. Sigue `bases/sistema-de-video.md`.

## Variante

Elige una en `variant` según el tema. Las variantes y el orden de roles de cada una están en el bloque de valores de `sistema-de-video.md` y llegan en el mensaje; los roles opcionales pueden faltar y los que se repiten pueden ir en beats seguidos, para que algo cambie en pantalla cada pocos segundos.

| Variante | Cuándo |
| --- | --- |
| `concepto` | Explicar qué es algo y cómo funciona |
| `mito-verdad` | Corregir una creencia (pilar anti-humo) |
| `antes-despues` | Un cambio de hábito o de instrucción, como contraste |

Qué hace cada rol:

- `gancho`: la tesis o la situación del lector, completa y legible desde el primer frame. Es donde se realiza el Gancho de la pieza (su forma de abrir en la taxonomía).
- `tension`: el problema o la confusión que el lector reconoce.
- `definicion`: qué es, en una frase.
- `mecanismo`: cómo funciona, paso a paso.
- `ejemplo`: un caso concreto de su día a día.
- `mito` y `verdad`: la creencia y su corrección.
- `antes` y `despues`: la forma vieja y la nueva, con la misma situación.
- `remate`: la idea que queda; repite la composición del gancho para cerrar el círculo.
- `cierre`: siempre el último. La invitación a la oferta vigente del servicio de la pieza (según su ficha y la estrategia); es el único beat que habla de la oferta.

## Cada beat

- `role`: uno de los roles de arriba.
- `text`: lo que se lee en pantalla, no lo que se narra. El gancho y los demás beats tienen el máximo de palabras que llega en el mensaje; el gancho se afirma, sin pregunta retórica salvo que el sistema de video lo permita. Una idea por beat: si no cabe, divídelo en dos beats del mismo rol.
- Resalta con `[[ ]]` la palabra o frase corta que debe quedar si solo se lee eso. Máximo un resaltado por beat.
- `visual`: la intención visual en una frase: qué se ve y qué se mueve para explicar el mensaje.
- `characters`: los personajes que aparecen y su expresión o pose, según el mensaje (confundido en la tensión, sorprendido en la definición, feliz en el remate). Cada uno es un personaje de marca del catálogo, solo o con una cara o pose del catálogo: `sofi`, `sofi: preocupacion`, `nico: busto-laptop`. El servidor rechaza los que no existen. Vacío si no aparece ninguno.
- `cta`: solo en el cierre, la llamada a la acción corta (por ejemplo "Escribe AGENTE por mensaje"); vacío en los demás. La palabra de CTA va en `cta_word`.
- Sin emojis.

## Duración

El servidor calcula los segundos de cada beat con el ritmo del bloque de valores de `sistema-de-video.md`, que llega en el mensaje; no los escribas: unos segundos de entrada más el texto al ritmo de lectura, con un mínimo por beat; más tiempo si el beat es un mecanismo o lleva personaje; el cierre tiene su propio mínimo.

La suma tiene que quedar dentro de la duración del reel animado. Si te quedas corto, agrega un beat de mecanismo o de ejemplo; si te pasas, recorta texto o junta beats.

En `template` escribe el nombre del marco del reel (`reel-marco.html`). El `copy` del reel sigue la skill copy-instagram.
