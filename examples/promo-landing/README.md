# Promo landing: de tomas grabadas a video con subtítulos, gráficos y música

Ejemplo completo de un video promocional vertical (81,56 s, 1080×1920) hecho desde 17 tomas de iPhone y un guion: armado, subtítulos animados, gráficos que explican lo que se dice, efectos de sonido y música con ducking. La composición está en HyperFrames (HTML + GSAP + audio), el mismo motor que usa la app para los reels.

El objetivo es que el content engine pueda producir videos así: las skills de `skills/` son las reglas que se aplicaron, listas para llevar al workspace (`.claude/skills/`), y `composicion/` es el resultado de referencia.

## Contenido

| Ruta | Qué es |
| --- | --- |
| `plantilla.html` | La composición HyperFrames: estilos de marca, un tipo de gráfico por función (`KINDS`), subtítulos y el timeline GSAP. Se edita esta |
| `composicion/index.html` | La plantilla armada con los datos y el audio (`scripts/armar.py`). Es lo que se renderiza |
| `composicion/datos/graficos.json` | Zona segura y los gráficos con su tiempo, posición y efecto |
| `composicion/datos/palabras.json` | Las 248 palabras con su tiempo, ya corregidas |
| `composicion/assets/` | Íconos (Doodle Icons), personajes (Open Peeps), logos y efectos de sonido |
| `scripts/` | El proceso: `tomas.py`, `cortar.py`, `transcribir.py`, `musica.py`, `sfx.py`, `armar.py` |
| `skills/` | `armado-desde-tomas`, `subtitulos-animados`, `graficos-sobre-video`, `diseno-sonoro` |

No están en el repositorio (`.gitignore`): `composicion/footage.mp4` (el video armado, con personas reales y pesado) y `composicion/musica.wav` (licencia de Pixabay: no se redistribuye).

## Pasos que se siguieron

1. **Leer el guion y las tomas.** `python scripts/tomas.py CARPETA` lista las tomas en el orden de grabación (metadata). Cada toma se transcribe palabra por palabra para ubicar las líneas del guion. Skill: `armado-desde-tomas`.
2. **Elegir segmentos.** Por cada línea, la última toma bien dicha; los puntos de corte en silencios, confirmados con la energía del audio y ajustados al frame. Resultado: `scripts/segmentos.txt`.
3. **Armar el video.** `python scripts/cortar.py CARPETA scripts/segmentos.txt video_final_landing.mp4`: misma calidad que el material (HEVC CRF 14, BT.709), voz a -20 LUFS por toma, fundidos de 20–30 ms.
4. **Transcribir el video armado.** `python scripts/transcribir.py video_final_landing.mp4` → `datos/palabras.json`, y se corrigen a mano los errores del transcriptor. Skill: `subtitulos-animados`.
5. **Diseñar los gráficos.** Con el guion y frames de cada toma, cada idea se ancla a la palabra que la motiva y se ubica en la zona segura sin tapar caras. Resultado: `datos/graficos.json`. Skill: `graficos-sobre-video`.
6. **Sonido.** `python scripts/sfx.py` sintetiza los efectos; `python scripts/musica.py PISTA.mp3 composicion/musica.wav --duration 81.56 --bpm 130 --at 44` alarga la música por compases. Skill: `diseno-sonoro`.
7. **Componer.** `ffmpeg -i video_final_landing.mp4 -vf scale=1080:1920 -c:v libx264 -crf 18 -c:a aac composicion/footage.mp4`, luego `python scripts/stickers.py   # íconos como sticker en assets/icons/sticker/<acento>
python scripts/armar.py` escribe `composicion/index.html`.
8. **Revisar.** `npx hyperframes lint composicion` y `npx hyperframes snapshot composicion --at 1.5,7.6,20.5,…`: cada gráfico dentro de la zona segura (y 250–1580), sin tapar caras, subtítulos legibles.
9. **Renderizar.** `npx hyperframes render composicion -o video.mp4 --fps 25`. Medir el audio: -14 LUFS integrado, pico ≤ -1,5 dBFS.

Iteraciones con la persona que revisó, ya incorporadas en las skills:

- Íconos con el mismo trazo de Open Peeps: se mostraron opciones y se eligió Doodle Icons.
- Subtítulos sin caja, lo más abajo que permite la zona segura.
- Gráficos arriba cuando las caras dejan espacio (al principio, con dos personas en plano, van sobre el pecho).
- Sin numerar pasos, sin la nota "Para todos" y sin marca de agua en el margen superior.
- Más personajes y de medio cuerpo, junto a quien habla, para que se integren a la explicación.
- El CTA justo encima de los subtítulos y el logo completo arriba a la izquierda, en la esquina de la zona segura, a tamaño de logo de Reels, en una píldora Canvas sin borde ni sombra.
- Píldoras sin bordes, con sombra suave; íconos sueltos y más grandes, sin círculo, como sticker: silueta Canvas rellena y sombra de acento, sin borde (`scripts/stickers.py`, acentos configurables por marca). Más grandes (1,5 × `size`).
- Se quitaron dos bustos de la librería: el de perfil con un ojo (`peep-60`) y el que sostiene un cuchillo (`peep-16`). El resto de personajes humanos sirve.
- Gold como acento secundario: la mitad de los íconos, la etiqueta de Sebas, el chip "Tu proyecto" y algunos bloques de personajes.
- Subtítulos siempre en una línea (máximo 26 caracteres por bloque); el CTA sube a y=1290 para no tocarlos.
- Todo dentro de la zona segura de Reels y Stories 9:16 (250 px arriba, 340 abajo, 65 a los lados), con los subtítulos en y = 1500. Una versión intermedia usaba la zona de Ads (35 % abajo) y desperdiciaba espacio.

## Diferencias con la app hoy

Para iterar sobre `bases/sistema-de-video.md`, `edicion-video` y `templates/video-hyperframes.html`:

- **Zona segura.** Este video usa la de Reels y Stories 9:16: x 65–1015, y 250–1580, subtítulos con base en y 1500. La app usa 90 px a los lados, 290 arriba y 460 abajo, con la franja de subtítulos en y 1150–1410. Para anuncios, la zona de Ads deja 35 % abajo (y ≤ 1248).
- **Fps.** 25 fps (el material); la app normaliza a 30.
- **Calidad.** La app reescala el material a 1080×1920. Este video se entregó en 4K (2160×3840) para conservar la calidad del iPhone; con HyperFrames se puede renderizar la composición a 2160×3840 escalando `data-width`/`data-height` o con un `transform: scale(2)` en `#root`.
- **Letra a mano.** `sistema-de-video` dice "Sin letra manuscrita"; aquí las notas usan Gloria Hallelujah, la tipografía de anotaciones humanas del brand guideline. Hay que decidir cuál regla manda.
- **Íconos.** La base permite un ícono por reel animado; este video grabado usa muchos, uno por idea, porque explica sobre la persona que habla.
- **Varias tomas.** La app recibe un solo video grabado. Para armar desde varias tomas falta un paso antes del plan de edición (skill `armado-desde-tomas`).
- **Música y efectos.** El plan de edición de la app conserva solo la voz; aquí hay música con ducking y efectos por gráfico, que HyperFrames mezcla con `data-automation` y una pista por efecto.
- **Gráficos.** La app tiene `keyword`, `note` y `zoom`. Aquí hay 12 tipos (`graficos-sobre-video`), ubicados mirando los frames como en el paso de ubicación.

## Créditos

- Open Peeps, de Pablo Stanley: CC0.
- Doodle Icons, de Khushmeen Sidhu (khushmeen.com/icons): verificar la licencia antes de publicar fuera de Squai.
- Música: "Acoustic Corporate Startup Promo", Pixabay (Pixabay Content License). No incluida.
- Efectos de sonido: sintetizados con `scripts/sfx.py`.
