"""Une los segmentos elegidos en un solo video, con la misma calidad que el material.

segmentos.txt: una línea por segmento, `TOMA INICIO FIN` (segundos), en el orden del guion.
Cada segmento se ajusta al frame (25 fps), su voz se normaliza a -20 LUFS (cada toma suena
distinto) y lleva fundidos de 20 a 30 ms para que el corte no suene. Los puntos de corte van en
silencios entre palabras: nunca a mitad de palabra (ver skills/armado-desde-tomas).

uso: python scripts/cortar.py CARPETA_DE_TOMAS scripts/segmentos.txt SALIDA.mp4 [--ext .MOV]
"""
import argparse
import json
import re
import subprocess

FPS = 25
VOICE_LUFS = -20

ap = argparse.ArgumentParser()
ap.add_argument("folder")
ap.add_argument("segments")
ap.add_argument("out")
ap.add_argument("--ext", default=".MOV")
a = ap.parse_args()

segments = [line.split() for line in open(a.segments, encoding="utf-8") if line.strip() and not line.startswith("#")]


def loudness(path, start, length):
    out = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-ss", str(start), "-t", str(length), "-i", path,
                          "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True).stderr
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", out)[-1])


args = ["ffmpeg", "-y", "-hide_banner"]
graph, joined = [], ""
for i, (name, start, end) in enumerate(segments):
    start = round(float(start) * FPS) / FPS
    end = round(float(end) * FPS) / FPS
    length = round(end - start, 2)
    path = f"{a.folder}/{name}{a.ext}"
    gain = VOICE_LUFS - loudness(path, start, length)
    args += ["-ss", f"{start:.2f}", "-t", f"{length:.2f}", "-i", path]
    graph.append(f"[{i}:v]setpts=PTS-STARTPTS,fps={FPS},format=yuv420p,setsar=1[v{i}]")
    graph.append(f"[{i}:a]asetpts=PTS-STARTPTS,aresample=48000,atrim=0:{length:.2f},volume={gain:.1f}dB,"
                 f"afade=t=in:d=0.02,afade=t=out:st={length - 0.03:.2f}:d=0.03[a{i}]")
    joined += f"[v{i}][a{i}]"
graph.append(f"{joined}concat=n={len(segments)}:v=1:a=1[v][ac]")
graph.append("[ac]alimiter=limit=0.89:level=false[a]")
args += ["-filter_complex", ";".join(graph), "-map", "[v]", "-map", "[a]",
         # Calidad de máster: HEVC CRF 14, BT.709, como el material del iPhone.
         "-c:v", "libx265", "-preset", "medium", "-crf", "14", "-tag:v", "hvc1", "-pix_fmt", "yuv420p",
         "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv",
         "-x265-params", "log-level=error",
         "-c:a", "aac", "-b:a", "192k", "-ac", "1", "-ar", "48000", "-movflags", "+faststart", a.out]
subprocess.run(args, check=True)
print(json.dumps({"segmentos": len(segments), "salida": a.out}))
