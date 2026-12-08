# Composición: dónde va el texto según la foto

Idea central: el texto va del lado donde la foto **no** tiene acción, el sujeto queda en el lado opuesto, y el scrim oscurece más el lado del texto y menos el del sujeto.

## Cómo saber dónde está el sujeto
Al proponer todavía no hay render. Usa la descripción y las etiquetas de la página de Pexels (`WebFetch`), su proporción y lo que el resultado de búsqueda dice de la escena. Si no bastan, parte de `left` + `center` y di en el resumen (`rules`) que la composición es una suposición, para que la persona la cambie con una palabra.

## Qué alineación elegir
| La foto tiene… | `align` | Resultado |
|---|---|---|
| Sujeto o acción hacia la **derecha** | `left` | Texto a la izquierda, sujeto visible a la derecha |
| Sujeto o acción hacia la **izquierda** | `right` | Texto a la derecha, sujeto visible a la izquierda |
| Sin sujeto claro (texturas, planos abiertos, fondos), o sujeto arriba o abajo con el centro libre | `center` | Texto centrado sobre un scrim uniforme |
| Sujeto grande y centrado | Primero muévelo con `position` para sacarlo del centro, luego elige `left` o `right`. `center` solo si no hay otra salida: el scrim a .60 tapa la foto. | |

Orden de preferencia cuando la foto no encaja: 1) desplázala con `position`, 2) alinea al lado opuesto al sujeto, 3) centra.

## `position` (qué parte de la foto se ve)
En una foto horizontal el recorte vertical 4:5 muestra solo una ventana. Con `background-position: P% center` eliges cuál. El campo se escribe `P% center` (por ejemplo `59% center`) o `center`:

- ancho escalado = `1350 × (ancho de la foto / alto de la foto)`; ventana visible = 1080 px
- un sujeto a la fracción `s` del ancho de la foto aparece en `x = s × ancho_escalado − (ancho_escalado − 1080) × P`
- para llevarlo al lado opuesto al texto (≈ 70 % del lienzo, `x ≈ 756`, si el texto va a la izquierda; ≈ 30 %, `x ≈ 324`, si va a la derecha):
  `P = (s × ancho_escalado − x_deseado) / (ancho_escalado − 1080)`, acotado entre 0 y 1; en el campo va en porcentaje.
- Ejemplo: foto 3:2 (ancho escalado 2025 px), sujeto en `s = 0.65`, texto a la izquierda (`x = 756`): `P = (1316 − 756) / 945 ≈ 0.59` → `59% center`.
- En una foto vertical o cuadrada casi no hay recorte horizontal: deja `center`.
- `N` debe estar entre 0 y 100; otra cosa hace que el servidor pida corregir.

## Ajustes finos permitidos
Solo `align` y `position`. El servidor no acepta cambios al scrim, los márgenes, el logo, el handle, las tipografías ni los colores: siguen `template-rules.md`.

## Checklist antes de entregar
1. ¿El sujeto (cara, manos) queda visible y ninguna línea del título lo cubre?
2. ¿La línea más ancha del título y del cuerpo se lee sobre la foto?
3. ¿Se leen el handle, el logo y `squai.io`? ¿Respetan 180 px a los lados y 80 px abajo?
4. ¿La foto se nota del lado del sujeto, o el scrim la apagó demasiado?
5. ¿El resaltado se separa de la línea de arriba, aunque ocupe dos líneas?

En el pase visual miras el render con `Read` y repasas este checklist sobre lo que ves; si algo falla, corriges `align` o `position`. Si no pudiste ver el render, dilo (`seen` en false): la revisión visual queda pendiente.
