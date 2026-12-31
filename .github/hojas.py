import base64, glob, io, sys
from PIL import Image
d = sys.argv[1]
wide = ['post-con-identidad/abierta', 'plan-de-campana/plan-02-plan-claro']
tall = ['post-con-identidad/sola-claro', 'post-con-identidad/sola-oscuro']
def sheet(k, names, w, cols):
    ims = []
    for n in names:
        try: im = Image.open(f'{d}/{n}.png').convert('RGB')
        except FileNotFoundError: print('FALTA', n); continue
        im = im.resize((w, round(im.height * w / im.width)))
        ims.append(im.crop((0, 0, w, min(im.height, 1000))))
    if not ims: return
    h = max(i.height for i in ims); rows = -(-len(ims) // cols)
    out = Image.new('RGB', (cols * (w + 8), rows * (h + 8)), 'red')
    for i, im in enumerate(ims): out.paste(im, (i % cols * (w + 8), i // cols * (h + 8)))
    b = io.BytesIO(); out.save(b, 'JPEG', quality=93)
    t = base64.b64encode(b.getvalue()).decode()
    for j in range(0, len(t), 4000): print(f'HOJA{k:02d}|{t[j:j + 4000]}')
for k in range(0, len(wide), 4): sheet(k // 4, wide[k:k + 4], 960, 2)
sheet(8, tall, 520, 2)
