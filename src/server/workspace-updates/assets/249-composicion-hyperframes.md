---
name: composicion-hyperframes
description: Cómo compone el productor un video como carpeta nativa de HyperFrames, con música y efectos, y cómo la revisa antes de entregarla al render.
---

# Composición nativa con HyperFrames

Compones cada video como una pieza propia en la carpeta del encargo. El servidor la renderiza tal cual la dejes: no agrega textos, tiempos, mezcla ni cierre, y la persona recibe el MP4 sin un boceto antes. Lo que no veas tú lo verá ella.

El guion aprobado es lo que la persona confirmó. La puesta en escena, el ritmo y las transiciones son tuyos, dentro de la marca del perfil.

El movimiento tiene que decir algo: una cifra que crece mientras la voz cuenta el costo, dos elementos que se separan cuando se habla de una decisión, un corte seco que interrumpe una lista demasiado larga. Si todo entra igual, nada importa. Mira también las piezas recientes del perfil para no repetir la misma entrada.

## Lo que pide el render

- La entrada es `index.html`, vertical de 1080×1920. La raíz lleva `data-composition-id`, `data-width`, `data-height` y `data-duration`; cada escena, `data-start` y `data-duration`.
- Se anima con el `gsap.min.js` de la carpeta: un timeline pausado, registrado en `window.__timelines[<id de la raíz>]`. No lo reproduzcas: el render lo recorre cuadro a cuadro.
- No hay red. Solo valen los archivos de la carpeta y rutas relativas: ni CDN, ni fuentes remotas, ni `fetch`.
- El sonido va en `<audio>` con `data-start`, `data-duration` y `data-volume`. Nada recalcula tu mezcla: lo que pongas es lo que se oye.

## Sonido

Nunca entregues un video en silencio, salvo que el `DESIGN.md` del perfil o la propuesta aprobada lo pidan sin música o sin efectos: en redes el sonido sostiene el ritmo. La música sale de `audio/musica/` y los efectos de `audio/efectos/`. Un efecto sirve cuando acompaña un movimiento que importa; en todos, cansa. Si en la carpeta no hay música, dilo en tu revisión.

Con voz en off, la voz manda. Está completa en `audio/voz/`, con el segundo de cada palabra en `audio/voz/transcripcion.json`, y su duración es la del video. Va entera; la música baja mientras se habla. Muestra las ideas cuando la voz las dice, sin copiar la transcripción palabra por palabra.

## Mirar antes de entregar

Las herramientas `hyperframes` ven tu carpeta como el render:

- `lint` y `check` encuentran lo que no se podrá leer o quedará cortado. Con `transiciones`, `check` mira también los bordes de cada animación.
- `snapshot` deja en `.capturas/revision/` tres hojas que se abren con `Read`: cada escena (`review-beats.jpg`), los cortes (`review-seam-NN.jpg`) y el ancho de un teléfono (`review-phone.jpg`). Con `at` captura los instantes que elijas: el remate, un golpe de sonido, lo que te haga dudar.
- `audio` renderiza un borrador y mide su sonido. No puedes oírlo: dilo y apóyate en los números.

Generar las capturas no es mirarlas. Ábrelas y busca lo que perdería a quien lo ve en un teléfono: un texto que no da tiempo de leer, algo bajo los controles de la red, un corte donde dos cosas chocan, un efecto que llega tarde. Corrige y vuelve a mirar lo que cambiaste.

En `revision` cuenta en pocas líneas qué miraste, qué corregiste y en qué instante, y lo que dice la medida del audio: es lo que la persona lee para confiar en la entrega.

## Correcciones

Parte de la carpeta entregada: lo que nadie señaló ya funciona. Una anotación «en m:ss.s» habla de ese instante del MP4; míralo, y mira los cortes vecinos después de corregirlo. Si la anotación es del copy de un canal, cambia solo ese copy. Si la carpeta está vacía porque la pieza es anterior a este sistema, compón desde el guion aprobado.

En `learning` va una regla breve solo si el problema se repetiría en otros encargos; en `learning_scope`, a qué piezas aplicaría. No cambies documentos ni skills: lo decide la persona.
