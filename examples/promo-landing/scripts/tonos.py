"""Elige el color de cada ícono según el fondo que tiene detrás: blanco o gold.

Los íconos van sueltos, sin círculo, así que su color tiene que contrastar con el video. Por cada
gráfico con ícono (sticker, card, el tick de los escalones y la mano del CTA) saca el frame de la
mitad de su tiempo, mide la luminancia media de la zona que ocupa y escribe `tone`:
  - "white" sobre fondos oscuros o con mucha textura (luminancia < UMBRAL),
  - "gold" sobre fondos claros (paredes, techos), donde el blanco se pierde.

También genera las variantes de color de cada ícono en assets/icons/white y assets/icons/gold.

uso: python scripts/tonos.py [--graficos composicion/datos/graficos.json] [--footage composicion/footage.mp4] [--icons composicion/assets/icons]
"""
import argparse
import json
import os
import subprocess

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
COMP = os.path.join(os.path.dirname(HERE), "composicion")
COLORS = {"white": "#FFFFFF", "gold": "#F9C24D"}
UMBRAL = 0.55  # luminancia media (0..1) desde la que el fondo se considera claro

ap = argparse.ArgumentParser()
ap.add_argument("--graficos", default=os.path.join(COMP, "datos", "graficos.json"))
ap.add_argument("--footage", default=os.path.join(COMP, "footage.mp4"))
ap.add_argument("--icons", default=os.path.join(COMP, "assets", "icons"))
a = ap.parse_args()

# Variantes de color: los íconos fuente son de línea Midnight (#0A0C1A).
for tone, color in COLORS.items():
    os.makedirs(os.path.join(a.icons, tone), exist_ok=True)
    for name in os.listdir(a.icons):
        if name.endswith(".svg"):
            svg = open(os.path.join(a.icons, name), encoding="utf-8").read()
            open(os.path.join(a.icons, tone, name), "w", encoding="utf-8").write(svg.replace("#0A0C1A", color))


def frame(at):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{at:.2f}", "-i", a.footage, "-frames:v", "1",
                          "-vf", "scale=1080:1920", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(1920, 1080, 3) / 255


def luminance(img, x, y, size):
    half = int(size / 2)
    box = img[max(0, int(y) - half):int(y) + half, max(0, int(x) - half):int(x) + half]
    return float((box @ np.array([0.2126, 0.7152, 0.0722])).mean())


data = json.load(open(a.graficos, encoding="utf-8"))
for el in data["elements"]:
    if el["kind"] in ("sticker", "card"):
        spots = [(el["x"], el["y"], el.get("size", 180))]
        at = (el["from"] + el["to"]) / 2
    elif el["kind"] == "steps":
        width, unit, last = el.get("w", 200), el.get("unit", 110), len(el["times"])
        spots = [(el["x"], el["y"] - unit * last - width * 0.2, width)]
        at = (el["times"][0] + el["to"]) / 2
    elif el["kind"] == "cta":
        spots = [(el["x"] + 200, el["y"] + 60, 110)]
        at = el["from"] + 0.8
    else:
        continue
    img = frame(at)
    light = np.mean([luminance(img, *spot) for spot in spots])
    el["tone"] = "gold" if light >= UMBRAL else "white"
    print(f"{el['kind']:8} {el.get('icon', ''):15} {at:6.2f}s  luminancia {light:.2f} -> {el['tone']}")

open(a.graficos, "w", encoding="utf-8").write(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
