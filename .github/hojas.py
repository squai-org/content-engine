import base64, glob, io, sys
from PIL import Image
d = sys.argv[1]
wide = ['archivo-terminado/231-01-tarjeta-claro', 'motion-por-chat/223-01-plan-claro', 'encargos/02-idea-claro', 'encargos/05-propuesta', 'plan-de-campana/01-investigacion', 'plan-de-campana/02-plan-claro',
        'post-con-identidad/219-02-ajuste-oscuro', 'plantillas-reutilizables/221-post-01-tarjeta-claro', 'rutinas/01-tarjeta-claro', 'trabajo/trabajo-01-lista-claro', 'recuperar-publicacion/228-01-hilo-parcial-claro',
        'instalar-skill/instalar-skill-01-tarjeta', 'especialistas/01-alta-escritorio-light', 'especialistas/02-resumen-escritorio-dark', 'memoria-en-el-hilo/01-propuesta-claro', 'marca-por-chat/08-paleta-claro', 'marca-por-chat/04-cambios', 'encargos/06-desactualizada']
tall = ['archivo-terminado/231-04-programada-telefono-oscuro', 'motion-por-chat/223-04-voz-telefono-claro', 'plan-de-campana/04-telefono', 'rutinas/03-tarjeta-telefono-oscuro', 'recuperar-publicacion/228-03-hilo-por-comprobar-telefono-oscuro', 'marca-por-chat/07-telefono', 'plantillas-reutilizables/221-post-03-tarjeta-movil', 'especialistas/02-resumen-movil-light', 'encargos/07-telefono', 'resultados']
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
