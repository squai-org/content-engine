"""Sintetiza los efectos de sonido (pop, whoosh, step, ding, sparkle, tap) en composicion/assets/sfx, 48 kHz mono.

Suaves y cortos, para que acompañen a los gráficos sin tapar la voz. uso: python scripts/sfx.py
"""
import os, wave
import numpy as np

SR = 48000
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "composicion", "assets", "sfx")
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)


def t(d):
    return np.arange(int(SR * d)) / SR


def env(n, a=0.004, r=0.1):
    x = np.arange(n) / SR
    e = np.minimum(1, x / a) * np.exp(-x / r)
    return e


def lowpass(x, cutoff):
    # one-pole low-pass, per-sample cutoff allowed
    c = np.broadcast_to(np.asarray(cutoff, float), x.shape)
    k = 1 - np.exp(-2 * np.pi * c / SR)
    y = np.zeros_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc += k[i] * (x[i] - acc)
        y[i] = acc
    return y


def save(name, x, peak=0.8):
    x = x / (np.max(np.abs(x)) + 1e-9) * peak
    fade = int(SR * 0.004)
    x[-fade:] *= np.linspace(1, 0, fade)
    with wave.open(os.path.join(OUT, name + ".wav"), "w") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((x * 32767).astype(np.int16).tobytes())


# pop: bubbly pitch drop sine + tiny click
tt = t(0.16)
f = 900 * np.exp(-tt * 28) + 380
pop = np.sin(2 * np.pi * np.cumsum(f) / SR) * env(len(tt), 0.002, 0.045)
pop += 0.15 * rng.standard_normal(len(tt)) * env(len(tt), 0.0005, 0.004)
save("pop", pop)

# whoosh: band-limited noise sweep
tt = t(0.55)
n = rng.standard_normal(len(tt))
sweep = 300 + 3500 * np.sin(np.pi * tt / tt[-1]) ** 2
w = lowpass(n, sweep) - lowpass(n, sweep * 0.35)
w *= np.sin(np.pi * tt / tt[-1]) ** 1.5
save("whoosh", w, 0.7)

# step: soft woody pluck rising
tt = t(0.22)
step = sum(np.sin(2 * np.pi * fr * tt) * env(len(tt), 0.002, 0.06) / (k + 1) for k, fr in enumerate([523, 1046, 1569]))
save("step", step, 0.7)

# ding: warm bell (C6 with inharmonic partials)
tt = t(1.4)
ding = sum(a * np.sin(2 * np.pi * fr * tt) * env(len(tt), 0.003, d) for fr, a, d in [(1046, 1, 0.5), (2093, 0.4, 0.3), (2820, 0.25, 0.18), (3950, 0.1, 0.1)])
save("ding", ding, 0.7)

# sparkle: quick ascending glockenspiel arpeggio
out = np.zeros(int(SR * 0.9))
for k, fr in enumerate([1318, 1568, 2093, 2637]):
    s = int(SR * 0.055 * k)
    tt = t(0.5)
    tone = (np.sin(2 * np.pi * fr * tt) + 0.3 * np.sin(2 * np.pi * fr * 2.76 * tt)) * env(len(tt), 0.002, 0.12)
    out[s:s + len(tone)] += tone * (1 - 0.12 * k)
save("sparkle", out, 0.65)

# tap: soft click + low thump
tt = t(0.12)
tap = 0.6 * np.sin(2 * np.pi * 160 * tt) * env(len(tt), 0.001, 0.03) + 0.4 * rng.standard_normal(len(tt)) * env(len(tt), 0.0005, 0.006)
save("tap", tap, 0.8)
print("ok", sorted(os.listdir(OUT)))
