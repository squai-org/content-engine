# Reglas del template con foto de fondo

El template es `templates/post-foto-squai.html`. Todo lo de esta página es fijo: solo se ajustan `align`, `position` y, con criterio, las opacidades del scrim (ver `composition-and-alignment.md`).

## Formato
- 1080 × 1350 px (4:5), solo para `post`.
- Fondo: foto a sangre (`background-size: cover`) + capa `.scrim`.
- Cuadrícula sutil encima (líneas claras al 7 %), igual que el carrusel.

## Elementos fijos
| Elemento | Regla |
|---|---|
| `@heysquai` | Centrado horizontalmente, `top: 120px`, Familjen Grotesk 700, 50 px, color claro. Siempre centrado, sea cual sea la alineación del texto. |
| Logo | SVG abajo a la izquierda: 190 px de ancho × 53 px de alto, margen izquierdo de 180 px y 80 px abajo. |
| `squai.io` | Abajo a la derecha (margen de 180 px), en la misma fila que el logo, centrado verticalmente con él. |
| Márgenes | 180 px a cada lado. |
| Columna de texto | Centrada verticalmente en el área útil (arriba 220 px, alto 970 px). En `center` mide 720 px; en `left`/`right` se estrecha a 640 px (el margen del lado opuesto es de 260 px) para que se vea la foto. |

## Tipografía del texto
- **Título** `title`: Familjen Grotesk 700, interlínea 1.05, `letter-spacing: -0.03em`. Empieza en 132 px y el template lo reduce de 4 en 4 px hasta que cabe (mínimo 56 px).
- **Cuerpo** `body`: Atkinson Hyperlegible Next, 40 px, interlínea 1.36. El resaltado `[[ ]]` sale en negrita.
- **Nota** `note`: Gloria Hallelujah 42 px, en el color principal del servicio.
- Un `body` o `note` vacío se oculta.

## Resaltado `[[ ]]` del título
- Bloque redondeado anclado a la línea base, diseñado para no tocar la línea de arriba; funciona aunque el resaltado ocupe varias líneas.
- Texto oscuro (#0A0C1A) sobre el color del servicio; el servicio lo toma el template de la pieza:

| Servicio | Resaltado y nota |
|---|---|
| Grow | turquesa `#44d4c8` |
| Learn | dorado `#f9c24d` |
| One | pervinca `#8a8ef9` |

- **Resaltado del título**: lo que lleva la idea o el dolor. Cuántos y de cuántas palabras lo dice el bloque de valores de `sistema-de-diseno.md` (llega en el mensaje); el servidor rechaza el título que no lo cumple.

## Scrim (capa oscura)
Dos capas: una vertical fija y una horizontal que cambia con `align`.
- Vertical: oscuro arriba → transparente en 280 px (protege el handle); oscuro abajo → transparente en 360 px (protege logo y URL).
- Horizontal, oscura del lado del texto y casi transparente del lado del sujeto:
  - `left`: 90deg, .86 → .76 (55 %) → .50 (75 %) → .08
  - `right`: 270deg, los mismos valores en espejo
  - `center`: plano a .60
- La columna lleva un `text-shadow` suave para ayudar a la lectura.

## Copy
- Español neutro latinoamericano, directo, no corporativo. Voz y tono de `bases/voz-y-tono.md` mandan.
- Título corto (unos 60 caracteres o menos) con una sola palabra en `[[ ]]`, nunca una frase.
- Cuerpo: una o dos líneas. Nota manuscrita: una frase corta, opcional.
- No muestres etiquetas internas (por ejemplo la clave del servicio) dentro del diseño.

## Campos de la lámina
`title` · `body` · `note` · `photo` · `align` · `position`. El servidor completa el resto del template (idioma, servicio, foto incrustada).
