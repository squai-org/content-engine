---
name: diseno-sonoro
description: Música de fondo, ducking bajo la voz y efectos de sonido para un video promocional grabado, mezclados en HyperFrames.
---

# Diseño sonoro

`scripts/armar.py` escribe el audio en la composición desde los gráficos y las palabras: tú eliges la música y el efecto de cada gráfico.

## Música

- Una pista instrumental con energía de startup y optimista (en este video: "Acoustic Corporate Startup Promo", Pixabay, 130 BPM). Sin voces que compitan con quien habla.
- Respeta su licencia: no la subas al repositorio; guárdala como `composicion/musica.wav`.
- Si es más corta que el video, alárgala con `scripts/musica.py`: repite compases enteros en un punto del medio, con un fundido cruzado de ~0,5 s en el tiempo. Nunca un loop que se note.
- Nivel: la cama a -16,5 dB con la voz a +3,5 dB; baja a 0,45 (~ -7 dB) mientras alguien habla y sube en pausas de más de 1 s. Fundido de entrada de 0,6 s y de salida de 1,2 s.

## Voz

- Cada toma normalizada a -20 LUFS al armar. En la composición, +3,5 dB (al pasar de mono a estéreo suma 3 dB), filtro pasa-altos a 80 Hz y limitador a -1,5 dB: el resultado queda cerca de -14 LUFS, el nivel de Instagram.
- Mide el render: `ffmpeg -i video.mp4 -af ebur128 -f null -` (objetivo -14 LUFS integrado, pico ≤ -1,5 dBFS).

## Efectos

- Sintetizados y suaves (`scripts/sfx.py`): `pop` (aparece algo), `whoosh` (entra un personaje o algo vuela), `step` (cada escalón, subiendo de tono), `ding` (logro), `sparkle` (magia, el logo), `tap` (el toque del CTA).
- Uno por gráfico, en su `from`. En grupos: un `pop` por palabra técnica cada 0,12 s y un `whoosh` cuando caen; un `pop` por paso del flujo; `pop` y `tap` en el CTA.
- Por debajo de la voz: -9,5 dB de base. Dos efectos que se pisan van en pistas distintas.
