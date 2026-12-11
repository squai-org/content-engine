---
name: armado-desde-tomas
description: Arma un video completo desde varias tomas grabadas y un guion - elige la última toma de cada línea y corta sin cortar palabras.
---

# Armado desde tomas

Recibes una carpeta de tomas (cada una puede traer varias líneas del guion, repeticiones y errores) y el guion. Entregas `segmentos.txt`: una línea `TOMA INICIO FIN` por segmento, en el orden del guion. `scripts/cortar.py` los une.

1. Lista las tomas con `scripts/tomas.py`: quedan en el orden en que se grabaron, según la metadata (`com.apple.quicktime.creationdate` o `creation_time`), no según el nombre del archivo.
2. Transcribe cada toma palabra por palabra (`hyperframes transcribe` o faster-whisper con `word_timestamps`). Con la transcripción ubicas cada línea del guion dentro de las tomas.
3. Cada línea del guion se dice en el video. Puede decirla otra persona que la que indica el guion: vale lo que se dice, no quién lo dice.
4. Si una línea se grabó varias veces, usa la **última toma** completa y bien dicha. Dentro de una toma, la última repetición.
5. Corta en el silencio entre palabras, nunca dentro de una:
   - Whisper corre los bordes de las palabras: confírmalos con la energía del audio (ventanas de 10 ms, umbral 12 dB sobre el piso de ruido).
   - El inicio va 0,05 a 0,15 s antes del ataque de la primera palabra; el fin, 0,1 a 0,25 s después de la caída de la última.
   - Ajusta cada punto al frame (25 fps: múltiplos de 0,04 s).
6. Quita arranques en falso, muletillas, "¿grabando?", risas y miradas a cámara antes de hablar.
7. Mantén la calidad del material: mismo tamaño, fps y espacio de color; HEVC CRF 14 en el máster. Nunca reescales para armar.
8. La voz de cada toma se normaliza a -20 LUFS antes de unir; cada corte lleva fundidos de audio de 20 a 30 ms para que no suene el clic.
9. Revisa el resultado transcribiéndolo completo: cada línea del guion aparece una vez, en orden, sin palabras cortadas.

Ejemplo: `scripts/segmentos.txt` (11 segmentos, 81,56 s).
