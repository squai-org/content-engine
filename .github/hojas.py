import base64, glob, io, sys
from PIL import Image
d = sys.argv[1]
wide = ['plan-de-campana/plan-01-investigacion', 'plan-de-campana/plan-02-plan-claro', 'rutinas/215-01-tarjeta-claro', 'conexion-linkedin/208-02-reemplazar-oscuro',
        'post-con-identidad/219-02-ajuste-oscuro', 'plantillas-reutilizables/221-carrusel-01-tarjeta-claro', 'marca-por-chat/05-ajuste', 'motion-por-chat/223-01-plan-claro', 'motion-por-chat/223-02-produciendo-claro', 'marca-por-chat/04-cambios', 'ciclo-de-skill/ciclo-de-skill-01-tarjeta', 'recuperar-publicacion/228-01-hilo-parcial-claro']
tall = ['plan-de-campana/plan-04-telefono', 'rutinas/215-03-tarjeta-telefono-oscuro', 'conexion-linkedin/208-03-reemplazar-movil', 'plantillas-reutilizables/221-post-03-tarjeta-movil', 'resultados', 'motion-por-chat/223-04-voz-telefono-claro', 'post-con-identidad/219-05-hilo-telefono']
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
    b = io.BytesIO(); out.save(b, 'JPEG', quality=80)
    t = base64.b64encode(b.getvalue()).decode()
    for j in range(0, len(t), 4000): print(f'HOJA{k:02d}|{t[j:j + 4000]}')
for k in range(0, len(wide), 4): sheet(k // 4, wide[k:k + 4], 960, 2)
sheet(8, tall[:5], 390, 5); sheet(9, tall[5:], 390, 5)
