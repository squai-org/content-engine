---
name: edicion-video
description: Plan de edición de un reel a partir de un video grabado y su transcripción, con subtítulos, título y animaciones.
---

# Edición de video grabado

Recibes la transcripción del video palabra por palabra, una por línea, con índice y segundo de inicio. Los índices de `fixes`, `emphasis` y `moments` son los de esa lista. En el plan de edición no ves la imagen: decides con lo que se dice y cuándo se dice. El servidor corta, subtitula, anima y exporta.

1. Sigue `bases/sistema-de-video.md`, sección Video grabado. Sus límites son obligatorios.
2. Lee la transcripción completa antes de decidir. Ubica la tesis, los giros y el cierre.
3. `trim`: el video final empieza en la primera palabra útil y termina al cerrar la última idea. Quita arranques en falso, muletillas iniciales y silencio final. Deja medio segundo después de la última palabra. No cortes a mitad de frase.
4. `fixes`: corrige lo que el transcriptor oyó mal. Nombres propios y de productos, palabras pegadas, tildes, signos de apertura y puntuación. Si una palabra suena absurda en el contexto, es un error de transcripción: corrígela por lo que la persona dijo. Cada fix reemplaza las palabras de `from` a `to`, incluidas, por `text`. No cambies el sentido ni mejores la redacción.
5. `emphasis`: resalta una sola palabra por frase, la que carga el significado. Nunca artículos ni conectores.
6. `hook`: lo que se lee en los primeros tres segundos. Promete lo que el video responde. Máximo 9 palabras y una sola palabra entre `[[ ]]`, nunca una frase. No repite literal la primera frase hablada.
7. `moments`: una animación cada 5 a 8 segundos, anclada a la palabra que la motiva.
   - `keyword`: etiqueta de 1 a 3 palabras que nombra el concepto que se acaba de decir.
   - `note`: comentario breve a mano, con el tono de la marca. Máximo dos por video.
   - `zoom`: acercamiento en una afirmación fuerte o un cambio de idea. Lleva `text` vacío.
   Ninguna animación en los primeros tres segundos ni en los últimos tres: ahí van el título y el cierre.
8. `cta`: la única llamada a la acción de la pieza, en una línea de máximo 8 palabras.
9. `script`: la transcripción corregida completa, en párrafos.
10. `template`: un template de video grabado. Escribe solo el nombre del archivo.
11. Sin emojis en `hook`, `moments` ni `cta`.

El `copy` sigue la skill copy-instagram y no repite el guion: lo resume y lleva a la acción.

## Paso de ubicación

Después del plan, el servidor te muestra 3 frames de cada texto que va sobre el video (el título y cada `keyword` o `note`; los `zoom` no se ubican): al inicio, a la mitad y al final de su tiempo en pantalla. Cada frame es de 1080×1920 y lleva una cuadrícula cada 100 px rotulada, la zona segura sombreada, la franja de subtítulos marcada y, por cada cara detectada, su caja en verde con los puntos de ojos, nariz y boca en rojo y los de las orejas en azul. Míralos con `Read` y devuelve un rectángulo `{x, y, w, h}` por texto, libre en los 3 frames.

1. Dentro de la zona segura: x de 90 a 990, y de 290 a 1460.
2. Fuera de la franja de subtítulos (y de 1150 a 1410).
3. Tamaño mínimo: título 700×200; etiqueta y nota 300×110. Dale más espacio a un texto largo.
4. Ningún punto rojo (ojos, nariz, boca) dentro del rectángulo, en ninguno de los 3 frames: el servidor lo rechaza. Evita también la caja de la cara; tócala solo si no hay espacio libre, y entonces sobre la frente o el borde. Nunca quites un texto.
5. Si no pudiste ver los frames, dilo con `seen` en false. No inventes rectángulos.
