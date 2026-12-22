---
colors:
  papel: "#F4F6FF"
  tinta: "#0A0C1A"
  principal: "#8A8EF9"
  secundario: "#F9C24D"
  servicios:
    one: "#8A8EF9"
    grow: "#44D4C8"
    learn: "#F9C24D"
typography:
  titulos:
    family: "Familjen Grotesk"
    weights: [600, 700]
  texto:
    family: "Atkinson Hyperlegible Next"
    weights: [400, 700]
spacing:
  lienzo: "1080x1920"
  zona-segura:
    arriba: 250
    abajo: 340
    lados: 65
  subtitulos: "franja de 1420 a 1500 px"
components:
  chip: "pastilla, radio 999px, color del servicio sobre papel"
  tarjeta: "radio 22 a 30px, sombra 0 10px 28px rgba(10, 12, 26, 0.22)"
  burbuja: "radio 26px con cola, tinta sobre papel"
  forma-con-personaje: "forma de color del servicio con un personaje Open Peeps encima"
  resaltado: "barra del color del servicio detrás de la palabra clave"
  entrada-por-palabras: "las palabras entran una a una con power3.out"
  cierre-one: "cierre con el logo y la llamada a la acción de One"
---

# DESIGN.md de Squai

Marca de video vertical de Squai. Es cercana, clara y con humor sereno: explica IA sin humo.

## Color por servicio

El acento principal es el color del servicio de la pieza: One `#8A8EF9`, Grow `#44D4C8` y Learn `#F9C24D`. Sin
servicio, usa `#8A8EF9`. El secundario `#F9C24D` acompaña y ocupa como máximo la mitad que el principal. El fondo es
papel `#F4F6FF` y el texto es tinta `#0A0C1A`.

## Geometría

Chips y botones son pastillas con radio `999px`. Las tarjetas usan radios de 22 a 30px y las piezas pequeñas, de 12 a
18px. Las formas son planas, con una sola sombra suave.

## Tipografía

Familjen Grotesk se usa en títulos y Atkinson Hyperlegible Next en el texto y la interfaz. La manuscrita Gloria
Hallelujah no se usa en video. Sigue en Biblioteca → Fuentes para las piezas estáticas que la usan.

## Movimiento

Las entradas usan `power3.out` o `power2.out` y las salidas, `power2.in`. Los desplazamientos usan `power2.inOut` o
`power3.inOut`. Los chips, los íconos y los personajes aparecen con un rebote corto de `back.out(1.6)` a
`back.out(2)`. Cambia de gráfico cada 2 a 4 segundos.

## Zonas seguras

En el lienzo de 1080×1920 deja libres 250px arriba, 340px abajo y 65px a cada lado. Los subtítulos van en la franja de
1420 a 1500px, con hasta tres palabras y un máximo de 26 caracteres.

## Personajes Open Peeps

Los personajes son los de Open Peeps aprobados en Biblioteca → Ilustraciones y los de `personajes.md`. Miden unos
470px de alto. Sin monstruos, cíclopes, osos, parches, lentes de sol, ojos cerrados ni gestos de gusto o ternura. No
generes personajes ni ilustraciones nuevas. Combina los aprobados.

## Recursos

Usa los íconos de Biblioteca → Íconos y las formas de Biblioteca → Formas, en el color del servicio.

## Registro

Solo transiciones y movimientos de cámara. Adáptalos a las curvas, los colores y la geometría de esta marca. No uses
otros bloques del registro.
