import base64, io, sys
from PIL import Image
for k, n in enumerate(['08-paleta-claro', '11-paleta-confirmada', '02-general-oscuro', '04-propuesta', '10-paleta-700']):
    b = io.BytesIO(); Image.open(f'{sys.argv[1]}/{n}.png').convert('RGB').save(b, 'JPEG', quality=92)
    t = base64.b64encode(b.getvalue()).decode()
    for j in range(0, len(t), 4000): print(f'HOJA{k:02d}|{t[j:j + 4000]}')
