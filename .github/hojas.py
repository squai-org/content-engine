import base64, glob, io, sys
from PIL import Image
names = sorted(glob.glob(sys.argv[1] + '/*.png'))
print('LISTA', [n.split('/')[-1] for n in names])
W = 800
for k in range(0, len(names), 6):
    ims = [Image.open(n).convert('RGB') for n in names[k:k + 6]]
    ims = [i.resize((W if i.width > 500 else 390, round(i.height * (W if i.width > 500 else 390) / i.width))) for i in ims]
    ims = [i.crop((0, 0, i.width, min(i.height, 900))) for i in ims]
    rows = [ims[j:j + 2] for j in range(0, len(ims), 2)]
    out = Image.new('RGB', (2 * W + 8, sum(max(i.height for i in r) + 8 for r in rows)), 'red')
    y = 0
    for r in rows:
        x = 0
        for i in r:
            out.paste(i, (x, y)); x += i.width + 8
        y += max(i.height for i in r) + 8
    b = io.BytesIO(); out.save(b, 'JPEG', quality=62)
    t = base64.b64encode(b.getvalue()).decode()
    for j in range(0, len(t), 4000): print(f'HOJA{k // 6:02d}|{t[j:j + 4000]}')
