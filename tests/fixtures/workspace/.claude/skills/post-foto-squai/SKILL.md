---
name: post-foto-squai
description: Produce un post vertical de Squai (1080×1350, @heysquai) con una foto de fondo de Pexels. Busca la foto según la intención del mensaje, elige la alineación del texto (izquierda, derecha o centro) y qué parte de la foto se ve, según dónde esté el sujeto. Úsala siempre que el post use el template post-foto-squai.html o la pieza pida un post con foto de fondo.
---

# Post de Squai con foto de fondo

Convierte la idea de un post en una sola lámina con foto de fondo: elige la foto por lo que el mensaje debe provocar, y coloca el texto donde la foto lo permite. El servidor aplica el template `post-foto-squai.html`, descarga la foto y la incrusta; tú entregas el JSON de la propuesta.

## Referencias
Lee antes de decidir, con `Read` y rutas relativas al workspace:
- `.claude/skills/post-foto-squai/references/template-rules.md`: lo fijo del template (medidas, colores, scrim, copy). **Léela antes de escribir el copy.**
- `.claude/skills/post-foto-squai/references/image-search.md`: de la intención a una escena, buscar en Pexels y elegir.
- `.claude/skills/post-foto-squai/references/composition-and-alignment.md`: cómo decidir `align` y `position`.

## Flujo

### 1. Entiende la intención
Saca del mensaje de la pieza qué debe sentir o hacer quien lo ve (dolor, urgencia, claridad, curiosidad). El servicio y su color de resaltado salen de la pieza: no los elijas ni los nombres en el diseño.

### 2. Elige el template
Solo un post puede usar `post-foto-squai.html`. Úsalo cuando una foto concreta refuerza la idea; si el mensaje es una afirmación o un dato sin escena, elige otro template de la lista del mensaje. Si el mensaje dice que la pieza trae una foto de fondo subida por la persona, el template es `post-foto-squai.html` y no busques otra: usa esa.

### 3. Busca la foto
Si la pieza trae una foto subida, sáltate este paso: no uses `WebSearch` ni `WebFetch`; mira la foto con `Read` en la ruta que da el mensaje.

Sigue `references/image-search.md`: convierte la intención en una escena concreta, haz 2 o 3 búsquedas con `WebSearch` (`pexels <escena en inglés>`), abre con `WebFetch` la página `pexels.com/photo/<ID>` de las mejores y elige una con emoción legible, sujeto definido y una zona tranquila para el texto. **Usa solo IDs que aparecieron literalmente en los resultados. Nunca inventes un ID ni recuerdes una URL de memoria.**

### 4. Lee la composición
Sigue `references/composition-and-alignment.md`: decide `align` (`left`, `right` o `center`) y `position` según dónde esté el sujeto. Texto del lado tranquilo, sujeto del lado opuesto. Si no puedes saber dónde está el sujeto, parte de `left` + `center`.

### 5. Escribe la lámina
Una sola lámina. El JSON lleva:
- `template`: `post-foto-squai.html`.
- `slides[0].title`: corto (unos 60 caracteres o menos) con el resaltado que dice el bloque de valores de `sistema-de-diseno.md` (llega en el mensaje), escrito `[[así]]`.
- `slides[0].body` y `slides[0].note`: opcionales (una o dos líneas; una frase corta). Vacíos se ocultan. `source` solo si hay un dato.
- `slides[0].photo`: con foto subida, vacío (la foto es la subida). Si no, `https://images.pexels.com/photos/ID/pexels-photo-ID.jpeg?auto=compress&cs=tinysrgb&w=1600`.
- `slides[0].align`: `left`, `right` o `center`.
- `slides[0].position`: `center` o `N% center` con N de 0 a 100 (ej. `59% center`).

No tocas el scrim, el logo, el handle ni los márgenes: son reglas fijas del template.

### 6. Revisa
Antes de responder, repasa con el checklist de `composition-and-alignment.md`. Todavía no hay render: no digas que se ve bien. Después del primer render el servidor te pide un pase visual: miras el JPG con `Read`, repasas el mismo checklist y devuelves la `align` y la `position` con las que debe quedar; si cambian, se renderiza una sola vez más. Si no pudiste ver la imagen, dilo (`seen` en false): la revisión visual queda pendiente.

### 7. Resume la elección
Añade a `rules` una entrada con `base` `.claude/skills/post-foto-squai/SKILL.md` y `rule` en una frase que nombre: la foto elegida (autor de Pexels e ID; con foto subida, di que es la de la persona) y por qué conecta con la intención, y la alineación y la posición usadas y por qué. Ejemplo: `Foto de Ana Pérez (Pexels 3184465): persona abrumada entre papeles, encarna el dolor del proceso manual; texto a la izquierda porque el sujeto está a la derecha, posición 59% center.` Si no pudiste verificar algo (no viste la foto, solo su descripción), dilo ahí.

## Innegociable
- `@heysquai` siempre centrado arriba; logo abajo a la izquierda y `squai.io` abajo a la derecha.
- Márgenes de 180 px, interlínea del título 1.05, un solo resaltado.
- El scrim oscurece el lado del texto: la foto se ve del lado del sujeto.
- El título es obligatorio; el cuerpo y la nota, no.
- Sin emojis en la lámina.
