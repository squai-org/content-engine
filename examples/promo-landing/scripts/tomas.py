"""Lista las tomas de una carpeta en el orden en que se grabaron (creation_time de la metadata).

Cuando una línea del guion se grabó varias veces, se usa la última toma: la más reciente de esta lista.

uso: python scripts/tomas.py CARPETA
"""
import json
import pathlib
import subprocess
import sys

folder = pathlib.Path(sys.argv[1])
rows = []
for clip in sorted(folder.iterdir()):
    if clip.suffix.lower() not in {".mov", ".mp4", ".m4v"}:
        continue
    probe = json.loads(subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration:format_tags=creation_time,com.apple.quicktime.creationdate",
         "-of", "json", str(clip)], capture_output=True, text=True, check=True).stdout)["format"]
    tags = probe.get("tags", {})
    when = tags.get("com.apple.quicktime.creationdate") or tags.get("creation_time", "?")
    rows.append((when, clip.stem, float(probe["duration"])))
for when, name, seconds in sorted(rows):
    print(f"{when}  {name}  {seconds:6.1f} s")
