"""Alarga una pista de música hasta la duración del video repitiendo compases enteros.

Repite N compases antes de `--at` y los une con un fundido cruzado corto, para que el corte caiga
en el tiempo y no se note. El compás sale del BPM (4/4). La pista termina con su final original.
En este video: 130 BPM (compás 1,8474 s), 5 compases repetidos en el segundo 44 y 0,46 s de fundido.

uso: python scripts/musica.py PISTA.mp3 composicion/musica.wav --duration 81.56 --bpm 130 --at 44
"""
import argparse
import math
import subprocess

ap = argparse.ArgumentParser()
ap.add_argument("track")
ap.add_argument("out")
ap.add_argument("--duration", type=float, required=True)
ap.add_argument("--bpm", type=float, required=True)
ap.add_argument("--at", type=float, required=True, help="segundo, en un inicio de compás, donde empieza la repetición")
ap.add_argument("--fade", type=float, default=0.46)
a = ap.parse_args()

length = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", a.track],
                              capture_output=True, text=True, check=True).stdout)
bar = 4 * 60 / a.bpm
bars = max(0, math.ceil((a.duration - length + a.fade) / bar))
back = a.at - bars * bar
print(f"pista {length:.2f} s, compás {bar:.4f} s, repite {bars} compases desde {back:.2f} s")
subprocess.run([
    "ffmpeg", "-y", "-v", "error", "-i", a.track, "-i", a.track, "-filter_complex",
    f"[0:a]atrim=0:{a.at + a.fade / 2:.3f}[x];[1:a]atrim={back - a.fade / 2:.3f},asetpts=PTS-STARTPTS[y];"
    f"[x][y]acrossfade=d={a.fade}:c1=tri:c2=tri,aresample=48000[m]",
    "-map", "[m]", "-c:a", "pcm_s16le", a.out], check=True)
