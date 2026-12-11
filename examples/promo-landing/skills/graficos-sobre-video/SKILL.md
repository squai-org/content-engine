---
name: graficos-sobre-video
description: Gráficos, íconos y personajes que explican lo que se dice en un video grabado vertical - qué poner, cuándo y dónde, sin tapar caras ni salirse de la zona segura.
---

# Gráficos sobre video grabado

Entregas `datos/graficos.json`: la zona segura y una lista de elementos, cada uno con su tipo, posición en px del lienzo de 1080×1920, `from`/`to` en segundos y su efecto de sonido (`sfx`). La plantilla los dibuja y anima.

## Qué poner

- **El gráfico explica la frase**: aparece en la palabra que lo motiva (su `inicio` en `palabras.json`) y se va cuando la idea termina. Nada decora.
- Ritmo: algo nuevo cada 2 a 4 s; nunca dos ideas a la vez.
- **Sin números ni enumeraciones**: ni "1, 2, 3" en pasos ni listas numeradas. Una secuencia se muestra con flechas o con escalones.
- Sin anotaciones que repitan lo obvio (en este video sobraba un "Para todos" sobre personas diversas).
- Íconos: Doodle Icons (línea a mano en Midnight), sueltos y grandes, sin círculo ni caja, como sticker: silueta rellena de Canvas (también los huecos, así el video no se ve a través), margen alrededor del trazo y sombra desplazada en un color de acento, sin borde. Contrastan igual sobre cualquier fondo. Tamaño: el sticker mide 1,5 veces el `size` del gráfico (unos 170–260 px de ancho); comprueba que con ese ancho quede dentro de la zona segura. Los íconos dentro de una caja blanca (insignias) van sin sticker.
- Cómo generarlos: `python scripts/stickers.py --accent periwinkle=#8A8EF9 --accent gold=#F9C24D` lee los íconos de línea de `assets/icons/` y escribe `assets/icons/sticker/<acento>/`. Sirve para cualquier ícono SVG de línea en un solo color: agrega el SVG a `assets/icons/` (recoloreado a Midnight) y vuelve a correr el script. Los acentos cambian según la marca o el servicio: pasa los de su guía.
- Acentos: el principal de la marca (Periwinkle en Squai One) más un secundario (gold `#F9C24D`). Alterna: más o menos la mitad de los íconos, alguna etiqueta o chip y algún bloque detrás de personajes llevan `"accent": "gold"`; el resto, el principal. El CTA y el resaltado de los subtítulos se quedan en el acento principal.
- Personajes: Open Peeps mono sobre la forma "bloque" del isotipo en Periwinkle claro. Úsalos seguido: son los que integran la explicación. Solo personas humanas con los dos ojos visibles y gesto amable: nada de criaturas, perfiles con un solo ojo, parches, ni objetos que distraigan o asusten (cuchillos, armas). Si el guion menciona otra criatura, entonces sí. Revisa cada personaje en grande antes de usarlo: en miniatura no se nota.
  - **De medio cuerpo (busto)** para acompañar una emoción o una acción de quien habla (duda, pensar, el celular, la laptop, una idea): ~470 px de alto, apoyado sobre los subtítulos (base en y ≈ 1400), al costado de la cara de quien habla.
  - **De pie** para hablar de "personas", "tú" o "te acompañamos", en grupo o a los lados de la cara.
  - El ícono que lo acompaña (signos de pregunta, foco) va junto a su cabeza o su gesto, no lejos.
- La marca: el logo completo (isotipo y nombre) al inicio y al cierre, arriba a la izquierda, justo en la esquina de la zona segura (x = 65, y = 250), con el tamaño de logo habitual en Reels: ~240 px de ancho. Va en una píldora Canvas `#F4F6FF`, sin borde ni sombra: el borde Midnight y la sombra desplazada son de las etiquetas, no de la marca. Sin marca de agua fija.

## Tipos

| Tipo | Para | Campos |
| --- | --- | --- |
| `tag` | Nombrar a quien habla, con una flecha a mano | `text`, `x`, `y` |
| `sticker` | Un ícono que acompaña una emoción o un objeto | `icon`, `size`, `rot`, `anim`: `shake` (duda), `spin`, `tick` (tiempo), `beat` (cariño), `float`, `launch` (`dx`, `dy`), `glow` (idea), `sparkle` (magia) |
| `chip` | Una pregunta o un concepto corto | `text`, `variant` (`solid`/`soft`), `size`, `rot` |
| `note` | Comentario a mano con subrayado | `text`, `size`, `rot` |
| `peep` | Personaje de pie o de medio cuerpo (`peep-bust-*`); `y` es su base | `src`, `h`, `flip` |
| `jargon` | Palabras técnicas que se tachan y caen | `items` (`text`, `x`, `y`), `strike`, `fall` |
| `steps` | Avanzar paso a paso: escalones que suben | `times`, `w`, `unit` |
| `flow` | Un proceso: píldoras unidas por flechas, se enciende la actual | `items` (`text`, `t`), `y` |
| `card` | Tipos de algo (documentos, imágenes…) con su nombre | `icon`, `text`, `size` |
| `badge` | Datos de la oferta (horas, en vivo, certificado) | `icon`, `text`, `live` |
| `cta` | La llamada a la acción final, con mano que toca. Va centrada justo encima de los subtítulos (y ≈ 1330) si el plano lo permite | `text` |
| `lockup` | El logo con nombre, arriba a la izquierda en la esquina de la zona segura | `w` (240) |

## Dónde

1. Zona segura de Reels y Stories 9:16 (1080×1920): 250 px arriba (encabezado), 340 px abajo (usuario, texto del post y audio) y 65 px a los lados: x de 65 a 1015, y de 250 a 1580. Todo, incluido el rebote y el flote, queda dentro. La columna de botones de la derecha ocupa la parte baja: no pongas gráficos a la derecha por debajo de y ≈ 1100. Si el video se pauta como anuncio, la zona de Ads deja 35 % abajo (y ≤ 1248).
   El gestor de subida muestra el video completo: la zona segura no es un recorte, es lo que tapa la interfaz al reproducirse.
2. Mira los frames de cada toma antes de ubicar: ninguna cara, ojos ni boca tapados.
3. Preferencia: la franja de arriba, entre el margen superior y la cabeza de quien habla.
4. Si la cabeza llega al margen superior (plano cerrado o dos personas), usa los costados de la cara o el pecho, arriba de los subtítulos.
5. Si los costados son angostos, apila en columna a un lado (tarjetas 2 y 2, insignias en columna).
6. Nada sobre la franja de subtítulos (y de ~1420 a 1500).
7. Revisa con stills de cada gráfico con la zona segura dibujada (`hyperframes snapshot --at …`).

## Movimiento

- Entrada con rebote (`back.out(2)`, 0,5 s) y salida rápida (`power3.in`, 0,24 s).
- Mientras está en pantalla, flota (±5 px) y se balancea (±2,5°) con `sine.inOut`, como dibujado a mano.
- Píldoras, etiquetas, notas e insignias sin borde: el contraste lo da una sombra suave (`0 10px 28px` Midnight al 22 %). Nada de bordes Midnight ni sombras duras en las píldoras. El logo va en su píldora Canvas sin sombra.
