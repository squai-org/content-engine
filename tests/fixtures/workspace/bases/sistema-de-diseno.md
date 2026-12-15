---
copy.emojis_maximos: 1
visual.emojis_maximos: 0
laminas.carrusel: 4 a 8
laminas.post: 1 a 1
laminas.story: 1 a 1
titulo_con_foto.resaltados: 1
titulo_con_foto.palabras_por_resaltado: 1 a 3
cta.piezas_sin_repetir_palabra: 10
story_foto.texto_ancho_minimo: 400
story_foto.texto_alto_minimo: 160
story_foto.texto_alto_sin_ubicacion: 420
---

# Sistema de diseño

Los colores y la tipografía de los templates genéricos se definen en `templates/tokens.css`. Los templates Squai traen sus propios tokens.

Uso de cada template:

- `carrusel-squai.html`: carruseles de marca. El color cambia con el servicio de la pieza (Grow teal, Learn gold, One periwinkle). Usa `title` con una sola palabra entre `[[ ]]`, `body` como apoyo, `note` como anotación a mano y `source` como fuente.
- `reel-marco.html`: el marco de los reels animados; el animador escribe la composición desde el guion. Las reglas de video están en `bases/sistema-de-video.md`.
- `video-hyperframes.html`: reels sobre video grabado, con subtítulos y animaciones.
- `editorial.html`: carruseles y posts con desarrollo.
- `afirmacion.html`: post de una sola frase de choque.
- `post-foto-squai.html`: post de una lámina con foto de fondo de Pexels; aplica la skill post-foto-squai.
- `story.html`: stories.

Medidas de `carrusel-squai.html`: 1080×1350, márgenes de 80 px arriba y abajo y 180 px a los lados, contenido en 720 px de ancho. El título se ajusta solo para caber.
