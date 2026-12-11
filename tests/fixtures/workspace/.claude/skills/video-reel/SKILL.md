---
name: video-reel
description: Guion de un reel animado de Instagram, en beats con rol narrativo, que el servidor valida, cronometra y anima.
---

# Guion del reel

Si la pieza trae un video grabado y su transcripción, no uses esta skill: aplica edicion-video.

El reel animado explica un tema en 30 a 45 segundos, sin voz en off: el texto en pantalla cuenta la historia completa. Lo entregas como **guion** en `guion`: la variante y la lista de beats, en orden. Sigue `bases/sistema-de-video.md`.

## Variante

Elige una en `variant` según el tema. Los roles van en este orden; los marcados (opcional) pueden faltar y los marcados (uno o más) pueden repetirse en beats seguidos, para que algo cambie en pantalla cada 2 a 4 segundos.

| Variante | Cuándo | Orden de roles |
| --- | --- | --- |
| `concepto` | Explicar qué es algo y cómo funciona | gancho → tension (opcional, uno o más) → definicion (uno o más) → mecanismo (uno o más) → ejemplo (opcional, uno o más) → remate → cierre |
| `mito-verdad` | Corregir una creencia (pilar anti-humo) | gancho → mito (uno o más) → verdad (uno o más) → mecanismo (opcional, uno o más) → ejemplo (opcional, uno o más) → remate → cierre |
| `antes-despues` | Un cambio de hábito o de instrucción, como contraste | gancho → tension (opcional, uno o más) → antes (uno o más) → despues (uno o más) → ejemplo (opcional, uno o más) → remate → cierre |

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
- `text`: lo que se lee en pantalla, no lo que se narra. El gancho, máximo 6 palabras y nunca una pregunta retórica: afírmalo. Los demás beats, máximo 10 palabras. Una idea por beat: si no cabe, divídelo en dos beats del mismo rol.
- Resalta con `[[ ]]` la palabra o frase corta que debe quedar si solo se lee eso. Máximo un resaltado por beat.
- `visual`: la intención visual en una frase: qué se ve y qué se mueve para explicar el mensaje.
- `characters`: los personajes que aparecen y su expresión o pose, según el mensaje (confundido en la tensión, sorprendido en la definición, feliz en el remate). Cada uno es un personaje de marca del catálogo, solo o con una cara o pose del catálogo: `sofi`, `sofi: preocupacion`, `nico: busto-laptop`. El servidor rechaza los que no existen. Vacío si no aparece ninguno.
- `cta`: solo en el cierre, la llamada a la acción corta (por ejemplo "Escribe AGENTE por mensaje"); vacío en los demás. La palabra de CTA va en `cta_word`.
- Sin emojis.

## Duración

El servidor calcula los segundos de cada beat; no los escribas:

- 1 s de entrada más el texto a 1,5 palabras por segundo, con un mínimo de 3,5 s;
- +1 s si el beat es un mecanismo o lleva personaje;
- el cierre dura al menos 5 s.

La suma tiene que quedar entre 30 y 45 segundos. Si te quedas corto, agrega un beat de mecanismo o de ejemplo; si te pasas, recorta texto o junta beats.

En `template` escribe el nombre del marco del reel (`reel-marco.html`). El `copy` del reel sigue la skill copy-instagram.
