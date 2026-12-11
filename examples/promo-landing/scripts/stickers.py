"""Convierte cada ícono en un sticker: silueta rellena de Canvas, sombra de acento desplazada y el dibujo en Midnight encima.

Los íconos van sueltos sobre el video, sin círculo. Para que contrasten en cualquier fondo, el sticker
rellena toda la forma del ícono (también los huecos interiores, así el video no se ve a través), le
suma un margen alrededor del trazo y pone debajo la sombra desplazada en un color de acento, sin borde.

El acento depende de la marca o del servicio: se pasan con --accent nombre=#hex (uno o varios) y cada
uno sale en su carpeta. Por defecto, los de Squai One: periwinkle y gold.

Cada subtrazado de cada <path> se rellena por separado con un trazo grueso de puntas redondas: así la
silueta cubre el contorno exterior y lo que hay dentro, sin depender del sentido de los trazados.

Lee assets/icons/*.svg (línea Midnight #0A0C1A) y escribe assets/icons/sticker/<acento>/*.svg.

uso: python scripts/stickers.py [--icons composicion/assets/icons] [--accent periwinkle=#8A8EF9 --accent gold=#F9C24D]
"""
import argparse
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
CANVAS = "#F4F6FF"
DEFAULT_ACCENTS = ["periwinkle=#8A8EF9", "gold=#F9C24D"]
PAD = 0.075     # margen Canvas alrededor del dibujo, como fracción del lado mayor del ícono
OFFSET = 0.05   # desplazamiento de la sombra, como fracción del lado mayor

ap = argparse.ArgumentParser()
ap.add_argument("--icons", default=os.path.join(os.path.dirname(HERE), "composicion", "assets", "icons"))
ap.add_argument("--accent", action="append", help="nombre=#hex; se puede repetir")
a = ap.parse_args()
accents = dict(item.split("=", 1) for item in (a.accent or DEFAULT_ACCENTS))
for accent in accents:
    os.makedirs(os.path.join(a.icons, "sticker", accent), exist_ok=True)

for name in sorted(os.listdir(a.icons)):
    if not name.endswith(".svg"):
        continue
    svg = open(os.path.join(a.icons, name), encoding="utf-8").read()
    _, _, w, h = map(float, re.search(r'viewBox="([^"]+)"', svg).group(1).split())
    body = re.sub(r"<defs>.*?</defs>", "", svg, flags=re.S)
    paths = re.findall(r"<path\b[^>]*/>", body)
    side = max(w, h)
    pad, off = side * PAD, side * OFFSET
    margin = pad + off + 2

    def silhouette(color):
        shapes = []
        for path in paths:
            d = re.search(r'\bd="([^"]+)"', path).group(1)
            for sub in re.findall(r"[Mm][^Mm]*", d):
                shapes.append(f'<path d="{sub}" fill="{color}" stroke="{color}" stroke-width="{pad * 2:.2f}" stroke-linejoin="round" stroke-linecap="round"/>')
        return "".join(shapes)

    drawing = "".join(paths)
    vb = f"{-margin:.2f} {-margin:.2f} {w + 2 * margin:.2f} {h + 2 * margin:.2f}"
    base = f"{silhouette(CANVAS)}{drawing}</svg>\n"
    for accent, color in accents.items():
        sticker = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" fill="none">'
                   f'<g transform="translate({off:.2f} {off:.2f})">{silhouette(color)}</g>{base}')
        open(os.path.join(a.icons, "sticker", accent, name), "w", encoding="utf-8").write(sticker)
    print(f"{name}: {len(paths)} trazados, acentos {', '.join(accents)}")
