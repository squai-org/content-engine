---
name: graficos-sobre-video
description: Plan de un reel grabado - corte, subtítulos y gráficos, íconos y personajes que explican lo que se dice, sin tapar caras ni salirse de la zona segura.
---

# Gráficos sobre video grabado

Recibes la transcripción del video palabra por palabra, una por línea, con índice y segundo de inicio. Entregas el plan del reel: el corte, las correcciones y el resaltado de los subtítulos, y los gráficos (`graphics`). El servidor valida el plan contra la biblioteca de componentes de la plantilla (`componentes.html`) y el sistema de video del perfil, y la plantilla lo dibuja y anima. Los tipos, sus campos, los acentos, el factor del sticker, el ritmo y el catálogo de íconos y personajes llegan en el mensaje: usa solo esos.

## Corte y subtítulos

1. Lee la transcripción completa antes de decidir. Ubica la tesis, los giros y el cierre.
2. `trim`: el video empieza en la primera palabra útil y termina al cerrar la última idea. Quita arranques en falso, muletillas iniciales y silencio final. Deja medio segundo después de la última palabra. No cortes a mitad de frase.
3. `fixes`: corrige lo que el transcriptor oyó mal: nombres propios, palabras pegadas, tildes y puntuación. Cada fix reemplaza las palabras de `from` a `to`, incluidas, por `text`. Corriges palabras, no tiempos. No cambies el sentido ni mejores la redacción.
4. `emphasis`: una sola palabra por frase, la que carga el significado. Nunca artículos ni conectores.
5. `script`: la transcripción corregida completa, en párrafos.
6. `template`: la plantilla de video grabado. Escribe solo el nombre del archivo.

## Qué poner

- **El gráfico explica la frase**: aparece en la palabra que lo motiva (`from`, índice de la transcripción) y se va cuando la idea termina (`to`). Nada decora.
- Ritmo: el del mensaje; nunca dos ideas a la vez.
- **Sin números ni enumeraciones**: una secuencia se muestra con flechas (`flow`) o con escalones (`steps`).
- Sin anotaciones que repitan lo obvio.
- Íconos sueltos y grandes, como sticker: el servidor genera la silueta de papel y la sombra en el acento a partir del ícono de línea. El sticker mide el factor del sistema de video por el `size` del gráfico: con ese ancho tiene que quedar dentro de la zona segura. En las insignias (`badge`) el ícono va dentro de la caja blanca, sin sticker.
- Acentos: el principal (el del servicio) y el secundario de la marca. Alterna como dice el mensaje: más o menos la proporción indicada de los íconos, alguna etiqueta o chip y algún bloque detrás de personajes con `accent: "secundario"`. El CTA y el resaltado de los subtítulos, siempre el principal.
- Personajes (`peep`): personas con los dos ojos visibles, del catálogo. Úsalos seguido: integran la explicación. Criaturas solo si el guion las nombra. Nunca los excluidos.
  - De medio cuerpo (`peep-bust-*`) para acompañar una emoción o una acción de quien habla: apoyado sobre los subtítulos, al costado de la cara.
  - De pie para hablar de "personas", "tú" o "te acompañamos".
  - El ícono que lo acompaña va junto a su cabeza o su gesto.
- La marca: el logo (`lockup`) al inicio y al cierre, arriba a la izquierda, en la esquina de la zona segura.
- Letra a mano solo en las notas (`note`).
- El CTA (`cta`) va centrado justo encima de los subtítulos, al final.

## Dónde

1. Todo, incluido el rebote y el flote, queda dentro de la zona segura que dice el mensaje.
2. Preferencia: la franja de arriba, entre el margen superior y la cabeza de quien habla.
3. Si la cabeza llega al margen superior, usa los costados de la cara o el pecho, arriba de los subtítulos.
4. Nada sobre la franja de subtítulos.

## Paso de ubicación

Después del plan, el servidor te muestra 3 frames de cada gráfico que se ubica según el video (`grafico-N`, el gráfico N del plan): al inicio, a la mitad y al final de su tiempo en pantalla. Cada frame lleva una cuadrícula cada 100 px rotulada, la zona segura sombreada, la franja de subtítulos marcada y, por cada cara detectada, su caja en verde con los puntos de ojos, nariz y boca en rojo y los de las orejas en azul. Míralos con `Read` y devuelve un rectángulo `{x, y, w, h}` por gráfico, libre en los 3 frames: el gráfico se dibuja en su centro.

1. Dentro de la zona segura y fuera de la franja de subtítulos.
2. Al menos el tamaño mínimo de su tipo.
3. Ningún punto rojo (ojos, nariz, boca) dentro del rectángulo, en ninguno de los 3 frames: el servidor lo rechaza. Nunca quites un gráfico.
4. Si no pudiste ver los frames, dilo con `seen` en false. No inventes rectángulos.

## Revisión

Si la persona anota un gráfico por su número, rehaces solo ese gráfico: el resto del plan queda igual.

En Skills, agrega o edita los SVG de línea como `icono-nombre.svg` y las figuras como `personaje-nombre.svg`. Usa el nombre sin prefijo ni extensión en el plan. El servidor genera los stickers al componer.
