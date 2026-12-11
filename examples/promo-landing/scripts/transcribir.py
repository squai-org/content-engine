"""Transcribe palabra por palabra con faster-whisper y escribe composicion/datos/palabras.json.

Formato: [[inicio, fin, "palabra"], ...] en segundos del video armado. Después corrige a mano lo
que Whisper oyó mal (nombres, términos), sin cambiar los tiempos: ver skills/subtitulos-animados.

Requiere: pip install faster-whisper numpy. El audio se pasa como arreglo (no como ruta) porque
algunas versiones de PyAV fallan al abrir el archivo.

uso: python scripts/transcribir.py VIDEO.mp4 [--prompt "Nombres. Términos."]
"""
import argparse
import json
import os
import subprocess

import numpy as np
from faster_whisper import WhisperModel

ap = argparse.ArgumentParser()
ap.add_argument("video")
ap.add_argument("--model", default="large-v3-turbo")
ap.add_argument("--prompt", default="Hola, somos Laura y Sebastián. Inteligencia Artificial, IA, Squai One.")
a = ap.parse_args()

pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", a.video, "-ac", "1", "-ar", "16000", "-f", "s16le", "-"],
                     capture_output=True, check=True).stdout
audio = np.frombuffer(pcm, np.int16).astype(np.float32) / 32768
model = WhisperModel(a.model, device="cpu", compute_type="int8")
segments, _ = model.transcribe(audio, language="es", word_timestamps=True, beam_size=5, vad_filter=False,
                               initial_prompt=a.prompt)
words = [[round(w.start, 2), round(w.end, 2), w.word.strip()] for s in segments for w in s.words]
out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "composicion", "datos", "palabras.json")
with open(out, "w", encoding="utf-8") as f:
    f.write("[\n" + ",\n".join(json.dumps(w, ensure_ascii=False) for w in words) + "\n]\n")
print(f"{len(words)} palabras → {out}")
