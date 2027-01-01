import base64, glob, io, os, sys
from PIL import Image
d = sys.argv[1]
names = sorted(os.path.basename(p)[:-4] for p in glob.glob(f'{d}/*.png'))
def sheet(k, group, w, cols):
    ims = [Image.open(f'{d}/{n}.png').convert('RGB') for n in group]
    ims = [im.resize((w, round(im.height * w / im.width))) for im in ims]
    if not ims: return
    h = max(i.height for i in ims); rows = -(-len(ims) // cols)
    out = Image.new('RGB', (cols * (w + 8), rows * (h + 8)), 'red')
    for i, im in enumerate(ims): out.paste(im, (i % cols * (w + 8), i // cols * (h + 8)))
    b = io.BytesIO(); out.save(b, 'JPEG', quality=90)
    print('ORDEN', k, group)
    t = base64.b64encode(b.getvalue()).decode()
    for j in range(0, len(t), 4000): print(f'HOJA{k:02d}|{t[j:j + 4000]}')
for k, (size, w, cols, n) in enumerate([('amplia', 960, 2, 2), ('mediana', 700, 3, 3), ('teléfono', 390, 4, 8)]):
    own = [x for x in names if f'-{size}-' in x]
    for j in range(0, len(own), n): sheet(k * 10 + j // n, own[j:j + n], w, cols)
own = [x for x in names if x.startswith(('trabajo-02', 'trabajo-03', 'trabajo-05'))]
sheet(30, own, 960, 2)
