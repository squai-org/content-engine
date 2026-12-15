---
name: subtitulos-animados
description: Subtítulos palabra por palabra del reel grabado - corregir lo que el transcriptor oyó mal sin tocar los tiempos; el servidor corta las líneas y la plantilla los anima.
---

# Subtítulos animados

Los subtítulos salen de la transcripción palabra por palabra, con el tiempo de cada palabra. Tú corriges las palabras y no tocas los tiempos: el servidor corta las líneas con las reglas del sistema de video y la plantilla de componentes (`componentes.html`) los dibuja y anima.

## Corrección (`fixes`)

- Corrige lo que el transcriptor oyó mal, comparando con el guion aprobado: nombres propios, términos y tildes ("sólo" → "solo"). Cuando una palabra no tiene sentido en la frase, fue un error: escribe lo que se dijo ("aplicaría" → "aplicar IA").
- Cada fix reemplaza las palabras de `from` a `to`, incluidas, por `text`: cambia lo menos posible. No cambies el sentido ni mejores la redacción.
- Respeta la puntuación del guion: las líneas se cortan en la puntuación.

## Líneas

Las reglas son valores del bloque de `sistema-de-video.md` y el servidor las aplica; no las calcules tú:

- Una sola línea por bloque: hasta `subtitulos.palabras` palabras o `subtitulos.caracteres` caracteres, y nunca más de `subtitulos.caracteres_maximos`.
- Se corta en la puntuación y en las pausas de más de `subtitulos.pausa_segundos`.
- Un bloque no termina en un conector de `subtitulos.conectores` mientras tenga menos de `subtitulos.conector_hasta_caracteres` caracteres.
- Si el siguiente bloque empieza en menos de `subtitulos.cambio_directo_segundos`, el cambio es directo, sin desvanecer.

## Estilo y ubicación

- Sin caja ni fondo: texto en el papel del perfil con contorno de tinta, en la letra de la plantilla. La palabra que se dice se enciende en el acento principal del servicio (karaoke): no hay palabras clave resaltadas.
- Centrados, con la base en el borde de abajo de `subtitulos.franja` y entre los márgenes de la zona segura (`zona_segura.*`), la de Reels y Stories.
- Ningún gráfico toca la franja de subtítulos.
