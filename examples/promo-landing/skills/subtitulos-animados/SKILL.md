---
name: subtitulos-animados
description: Subtítulos palabra por palabra sobre un video vertical, en el estilo Squai - sin caja, contorno Midnight y la palabra que se dice en Periwinkle.
---

# Subtítulos animados

Los subtítulos salen de `datos/palabras.json` (`[inicio, fin, "palabra"]`); la plantilla los divide y anima. Tú corriges las palabras y no tocas los tiempos.

## Corrección

- Corrige lo que el transcriptor oyó mal, comparando con el guion: nombres propios, términos y tildes ("sólo" → "solo"). Cuando una palabra no tiene sentido en la frase, fue un error: escribe lo que se dijo ("aplicaría" → "aplicar IA").
- Respeta la puntuación del guion: la plantilla corta las líneas en la puntuación.

## Líneas

- Hasta 3 palabras o 20 caracteres por línea.
- Se corta en la puntuación y en pausas de más de 0,35 s.
- Una línea nunca termina en un conector (y, de, que, la, en, para…) mientras tenga menos de 24 caracteres.
- Si la siguiente línea empieza en menos de 0,5 s, el cambio es directo, sin desvanecer.

## Estilo

- Sin caja ni fondo. Texto Canvas `#F4F6FF` con contorno Midnight `#0A0C1A` de 14 px (`paint-order: stroke fill`) y una sombra suave.
- Atkinson Hyperlegible Next 700, 64 px, 26 px entre palabras: el contorno grueso pega las palabras si el espacio es menor.
- La palabra que se dice se enciende en Periwinkle `#8A8EF9`, sube 3 px y crece 5 %. Más escala la pega a las vecinas.
- La línea entra desde abajo con un rebote corto (`back.out(1.7)`, 0,36 s).

## Ubicación

- Centrada, con la base en `safe.caption` (en 1080×1920: y = 1500), 80 px sobre el límite inferior de la zona segura de Reels (y = 1580): queda bajo la cara y sobre el texto del post.
- Si el video también se pauta como anuncio, la zona de Ads es más chica (35 % abajo): la base sube a y = 1240.
- Ancho entre los márgenes laterales de la zona segura. Si una línea pasa a dos renglones, revisa que no tape un gráfico.
