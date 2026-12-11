"""Arma composicion/index.html desde la plantilla, los datos y el audio.

Lee composicion/datos/graficos.json (los gráficos, con su sfx) y composicion/datos/palabras.json
(las palabras con su tiempo, ya corregidas), y escribe en la plantilla:
  - los datos que anima el script,
  - un <audio> por efecto de sonido, en el segundo de su gráfico,
  - la música con su envolvente: baja mientras alguien habla y sube en las pausas.

uso: python scripts/armar.py
"""
import html
import json
import os
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
COMP = os.path.join(os.path.dirname(HERE), "composicion")

graphics = json.load(open(os.path.join(COMP, "datos", "graficos.json"), encoding="utf-8"))
words = json.load(open(os.path.join(COMP, "datos", "palabras.json"), encoding="utf-8"))
duration = graphics["duration"]

# --- Efectos: uno por gráfico, con el patrón de cada tipo. Ganancia en dB sobre el nivel base. ---
SFX_BASE_DB = -9.5
cues = []  # (segundo, efecto, dB)
for el in graphics["elements"]:
    kind, sfx = el["kind"], el.get("sfx")
    if kind == "jargon":
        cues += [(el["from"] + i * 0.12, "pop", -6) for i, _ in enumerate(el["items"])]
        cues.append((el["fall"], "whoosh", -4))
    elif kind == "steps":
        cues += [(t, "step", -4 + i) for i, t in enumerate(el["times"])]
    elif kind == "flow":
        cues += [(item["t"], "pop", -3) for item in el["items"]]
    elif kind == "cta":
        cues += [(el["from"], "pop", 0), (el["from"] + 0.45, "tap", -3)]
    elif sfx:
        cues.append((el["from"], sfx, -3 if sfx == "whoosh" else 0))
cues.sort()


def seconds(path):
    with wave.open(path) as w:
        return w.getnframes() / w.getframerate()


def gain(db):
    return round(10 ** (db / 20), 3)


audio = []
lanes = []  # dónde termina el último efecto de cada pista: dos efectos que se pisan van en pistas distintas
for i, (at, name, db) in enumerate(cues):
    length = seconds(os.path.join(COMP, "assets", "sfx", f"{name}.wav"))
    length = min(length, duration - at)
    lane = next((k for k, busy in enumerate(lanes) if busy <= at), len(lanes))
    if lane == len(lanes):
        lanes.append(0)
    lanes[lane] = at + length
    audio.append(
        f'<audio id="sfx-{i}" class="clip" src="assets/sfx/{name}.wav" data-start="{at:.2f}" '
        f'data-duration="{length:.2f}" data-track-index="{2 + lane}" data-volume="{gain(db + SFX_BASE_DB)}"></audio>'
    )

# --- Música: nivel base y envolvente que la baja mientras hay voz (las palabras dicen cuándo). ---
MUSIC_DB = -16.5  # la cama, con la voz a +3,5 dB
DUCK = 0.45      # bajo la voz, ~ -7 dB
speech = []
for start, end, _ in words:
    if speech and start - speech[-1][1] < 0.5:
        speech[-1][1] = end
    else:
        speech.append([start, end])
# Baja 0,12 s antes de que empiece a hablar; sube en 0,45 s cuando la pausa da para subir y volver a bajar.
points = [{"t": 0, "v": 1}]
ducked = False
for i, (start, end) in enumerate(speech):
    down = max(0.0, start - 0.15)
    if not ducked:
        if down > points[-1]["t"]:
            points.append({"t": round(down, 2), "v": 1})
        points.append({"t": round(down + 0.12, 2), "v": DUCK})
        ducked = True
    after = end + 0.3
    following = speech[i + 1][0] - 0.15 if i + 1 < len(speech) else duration
    if following - after > 0.6:
        points.append({"t": round(after, 2), "v": DUCK})
        points.append({"t": round(min(duration, after + 0.45), 2), "v": 1})
        ducked = False
lane = {"version": 1, "lanes": [{"target": "volume", "points": points[:512]}]}
audio.insert(
    0,
    f'<audio id="music" class="clip" src="musica.wav" data-start="0" data-duration="{duration}" data-track-index="1" '
    f'data-volume="{gain(MUSIC_DB)}" data-fade-in="0.6" data-fade-out="1.2" '
    f'data-automation="{html.escape(json.dumps(lane), quote=True)}"></audio>',
)

# Voz: +3,5 dB (la voz mono sale en estéreo, +3 dB más) para llegar a ~-14 LUFS y un limitador que deja los picos en -1,5 dB.
voice_fx = {"version": 1, "nodes": [
    {"type": "highpass", "id": "hp", "label": "Sin retumbe", "params": {"frequency": 80}},
    {"type": "limiter", "id": "lim", "label": "Picos", "params": {"limit": -1.5}},
]}

page = open(os.path.join(os.path.dirname(HERE), "plantilla.html"), encoding="utf-8").read()
page = page.replace("<!-- Plantilla de la composición. `scripts/armar.py` la llena con los datos y el audio y escribe index.html: edita esta, no index.html. -->\n", "<!-- Generado por scripts/armar.py desde plantilla.html y datos/: no lo edites a mano. -->\n")
page = (
    page.replace("{{duration}}", str(duration))
    .replace("{{voice_fx}}", html.escape(json.dumps(voice_fx), quote=True))
    .replace("{{audio}}", "\n".join(audio))
    .replace("{{data}}", json.dumps(graphics, ensure_ascii=False))
    .replace("{{words}}", json.dumps(words, ensure_ascii=False))
)
open(os.path.join(COMP, "index.html"), "w", encoding="utf-8").write(page)
print(f"index.html: {len(graphics['elements'])} gráficos, {len(words)} palabras, {len(cues)} efectos, {len(points)} puntos de música")
