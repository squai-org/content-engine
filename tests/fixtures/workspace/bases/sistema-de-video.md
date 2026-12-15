---
motion.partes_excluidas: bear, ciclope, monstruo, parche, lentes-de-sol, lentes-de-sol-2, ojos-cerrados, gusto, ternura
motion.altura_personaje: 470
motion.piezas_sin_repetir: 5
guion.palabras_por_segundo: 1,5
guion.segundos_de_entrada: 1
guion.segundos_minimos_por_beat: 3,5
guion.segundos_extra_con_personaje_o_mecanismo: 1
guion.segundos_minimos_del_cierre: 5
guion.palabras_maximas_del_gancho: 6
guion.palabras_maximas_por_beat: 10
guion.gancho_puede_ser_pregunta: no
guion.roles: gancho, tension, definicion, mecanismo, ejemplo, remate, cierre, mito, verdad, antes, despues
guion.orden.concepto: gancho, tension*, definicion+, mecanismo+, ejemplo*, remate, cierre
guion.orden.mito-verdad: gancho, mito+, verdad+, mecanismo*, ejemplo*, remate, cierre
guion.orden.antes-despues: gancho, tension*, antes+, despues+, ejemplo*, remate, cierre
duracion.motion: 30 a 45
duracion.reel-grabado: 15 a 90
duracion.story-video: 15 a 90
musica.propuestas: 3
mezcla.cama-db: -16,5
mezcla.ducking-db: -7
mezcla.pausa-s: 1
mezcla.ataque-s: 0,12
mezcla.recuperacion-s: 0,45
mezcla.entrada-s: 0,6
mezcla.salida-s: 1,2
mezcla.efectos-db: -9,5
mezcla.voz-hz: 80
mezcla.lufs: -14
mezcla.pico-db: -1,5
graficos.acento.principal.defecto: #8A8EF9
graficos.acento.principal.one: #8A8EF9
graficos.acento.principal.grow: #44D4C8
graficos.acento.principal.learn: #F9C24D
graficos.acento.secundario: #F9C24D
graficos.proporcion_secundario: 0,5
graficos.ritmo_segundos: 2 a 4
graficos.color.papel: #F4F6FF
graficos.color.tinta: #0A0C1A
graficos.sticker.factor: 1,5
graficos.sticker.margen: 0,075
graficos.sticker.desplazamiento: 0,05
graficos.personajes.excluidos: peep-bust-60, peep-bust-16, peep-bust-12, peep-bust-36, peep-bust-44, peep-bust-50, peep-bust-15, peep-bust-22, peep-bust-25, peep-bust-40, peep-bust-48, peep-bust-62, peep-bust-85, peep-bust-86, peep-standing-8, peep-standing-15, peep-standing-19, peep-standing-28, mask-bust-mask-10
graficos.personajes.criatura.monstruo: peep-bust-1, peep-bust-20, peep-bust-56, peep-bust-95, peep-bust-104
graficos.personajes.criatura.ciclope: peep-bust-69
graficos.personajes.criatura.oso: peep-bust-97
zona_segura.arriba: 250
zona_segura.abajo: 340
zona_segura.lados: 65
ubicacion.botones_x: 900
ubicacion.botones_y: 1100
ubicacion.cta_y: 1290
ubicacion.cta_segundos: 1,5
ubicacion.rebote: 1,21
ubicacion.flote: 10
subtitulos.franja: 1420 a 1500
subtitulos.palabras: 3
subtitulos.caracteres: 20
subtitulos.caracteres_maximos: 26
subtitulos.pausa_segundos: 0,35
subtitulos.conector_hasta_caracteres: 24
subtitulos.cambio_directo_segundos: 0,5
subtitulos.conectores: y, e, o, a, al, de, del, que, la, el, las, los, en, con, para, por, un, una, lo, te, se, no, nos, les, tus, es, sin, si, le
---

# Sistema de video

Reglas para los reels. El productor escribe el guion del reel animado; el servidor lo valida y calcula los segundos de cada beat; el animador escribe la composición, que el servidor inserta en el marco y exporta como video.

## Formato

| Red | Tamaño | Duración | Archivo |
| --- | --- | --- | --- |
| Instagram Reels | 1080×1920, 9:16 | El reel animado, la de `duracion.motion`; 15 a 90 segundos el video grabado | MP4, H.264, 30 fps, AAC |

## Templates

| Template | Úsalo para |
| --- | --- |
| `reel-marco.html` | El marco de los reels animados: lienzo, marca, timeline y escena de cierre. La composición del animador va dentro |
| `componentes.html` | Reels sobre un video grabado: la biblioteca de componentes que dibuja el plan de gráficos y los subtítulos |

## Zonas seguras

- Los márgenes `zona_segura.arriba`, `zona_segura.abajo` y `zona_segura.lados` del bloque de valores: lo que tapan el encabezado de la app, el pie con los botones y la descripción, y los bordes. Valen para Reels y Stories.
- Los subtítulos del reel grabado van en `subtitulos.franja`, con la base en su borde de abajo.

Todo el texto vive dentro de esa área.

## Guion

El reel animado es un guion de beats con rol narrativo (gancho, tensión, definición, mecanismo, ejemplo, remate, cierre, o sus variantes mito → verdad y antes → después). Los números del guion están en el bloque de valores al inicio de este documento: el ritmo de lectura, los segundos mínimos, las palabras del gancho y de cada beat, las variantes con su orden de roles y la duración del reel animado. El servidor calcula y valida con ellos y se los da al productor; este texto explica las reglas sin repetirlos. La skill video-reel dice cómo escribir cada beat.

- La mayoría ve el reel sin sonido: el texto en pantalla cuenta la historia completa.
- El gancho se entiende completo en los primeros segundos: pocas palabras (`guion.palabras_maximas_del_gancho`) y, salvo que `guion.gancho_puede_ser_pregunta` lo permita, sin pregunta retórica.
- Una idea por beat, sin pasar de `guion.palabras_maximas_por_beat`.
- El cierre invita a la oferta vigente del servicio de la pieza con la llamada a la acción, una vez; el marco agrega el logo, `squai.io`, `@heysquai` y la palabra de CTA. La oferta va solo aquí y en el cierre del copy, nunca en el gancho ni en los demás beats.
- Sin emojis.

## Lenguaje visual

El reel animado se ve como un producto que se explica: poco texto por momento, un fondo tranquilo y elementos que se mueven en función del mensaje. El marco es mínimo (sin fondo decorativo, barra de progreso ni handle fijo); todo lo que se mueve lo escribe el animador con los helpers del marco y la skill animador-reel.

- **Forma.** Redondeada: la forma de marca lleva el radio de 31 %, las tarjetas y burbujas de 48 a 56 px y los chips van en píldora. Sin bordes rectos ni sombras difusas.
- **Color.** Sigue el servicio de la pieza. Uno o dos colores de marca por beat sobre el fondo tranquilo.

| Servicio | Principal | Suave | Resaltado |
| --- | --- | --- | --- |
| Grow | Teal `#44d4c8` | `#c8f1ec` | Gold `#f9c24d` |
| Learn | Gold `#f9c24d` | `#ffe6a6` | Periwinkle `#8a8ef9` |
| One | Periwinkle `#8a8ef9` | `#e4e6f7` | Teal `#44d4c8` |

- **Tono.** Fondo claro (`#F4F6FF`) con texto Midnight (`#0A0C1A`) por defecto. En los beats de tensión o de mito el fondo pasa a Midnight y el texto a claro, y vuelve al claro en el primer beat que no es de tensión ni de mito; el marco hace el cambio en el corte, continuo. El cierre lleva el color del servicio.
- **Tipografías.** Familjen Grotesk 700 para el texto de cada beat, de 96 a 120 px y hasta tres líneas. Atkinson Hyperlegible Next 400 y 600 para la interfaz (chips, tarjetas, mensajes), de 44 px o más. Sin letra manuscrita.
- **Resaltado.** `[[ ]]` marca la idea central del beat con el color de resaltado del servicio; uno por beat.
- **Íconos.** Solo cuando cargan un significado que una forma o la interfaz no pueden dar, y como máximo uno por reel. Línea Midnight, sin librerías de íconos ni emojis.

## Movimiento

- Cada beat entra en su corte y algo cambia en pantalla cada 2 a 4 segundos. El movimiento explica el mensaje del beat.
- Continuidad: ningún beat entra con un fundido genérico. Una forma se transforma en la siguiente escena, la cámara empuja hacia un elemento, un círculo abre el siguiente momento desde el elemento que lo provoca o el texto se revela con máscara línea por línea.
- El gancho se lee completo y quieto desde el primer frame. El remate repite la composición del gancho.
- Easing: entradas con `power3.out`, transiciones con `power3.inOut` y piezas que aparecen con un rebote corto (`back.out`). Entradas de 0,3 a 0,8 s; después el elemento queda quieto mientras se lee.
- Interfaz animada pieza por pieza (tarjetas, chips, burbujas de chat, contadores, gráficos que se dibujan) cuando el mensaje muestra un mecanismo o un ejemplo.
- El cierre lleva el color del servicio y dura al menos `guion.segundos_minimos_del_cierre`.

## Video grabado

Cuando la pieza trae una grabación, el servidor la convierte a 1080×1920, la transcribe y el productor planifica la edición con la skill edicion-video. El template es `video-hyperframes.html`. Sin barra de progreso: Instagram y LinkedIn ya la muestran.

El título, las etiquetas y las notas se ubican por video: cada uno lleva un rectángulo en px del lienzo, elegido mirando los frames del material para no tapar rostros ni lo que la pieza pida no tapar. Va dentro de la zona segura y fuera de la franja de subtítulos. La plantilla alinea el texto dentro del rectángulo y baja la fuente hasta que cabe (mínimo 64 px el título, 48 px la etiqueta, 40 px la nota). Sin rectángulo, cada uno queda en su posición fija: el título arriba, las etiquetas a media altura alternando lados y las notas a la derecha. Los subtítulos, la tarjeta de cierre y `@heysquai` no se mueven.

| Elemento | Regla |
| --- | --- |
| Duración | Entre 15 y 90 segundos después del recorte. La grabación se lee hasta 3 minutos |
| Título inicial | Primeros 3 segundos, ubicado según el video. Máximo 9 palabras, una palabra resaltada |
| Subtítulos | Siempre. Hasta 3 palabras por línea, centrados bajo la mitad de la pantalla, fuera de la zona del pie. Cada palabra se enciende al decirse |
| Resaltado | Una palabra por frase, en el color de resaltado del servicio |
| Etiqueta | 1 a 3 palabras sobre el concepto que se acaba de nombrar. Dura unos 2 segundos |
| Nota a mano | Comentario breve. Máximo dos por video |
| Acercamiento | En afirmaciones fuertes o cambios de idea. Suave, 14 % |
| Ritmo | Una animación cada 5 a 8 segundos. Nunca dos a la vez |
| Cierre | Últimos 2,6 segundos: tarjeta con la llamada a la acción y `squai.io` |
| Audio | Se conserva la voz original |

Para publicar un video ya editado por fuera, usa «Subir video propio» en la pieza: se publica tal cual.
