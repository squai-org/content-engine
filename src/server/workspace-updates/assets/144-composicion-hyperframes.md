---
name: composicion-hyperframes
description: Cómo compone el productor un video como carpeta nativa de HyperFrames, con música y efectos, y cómo la revisa antes de entregarla al render.
---

# Composición nativa con HyperFrames

Compones cada pieza como una composición propia en la carpeta que te da el encargo. Es la única carpeta donde
puedes escribir. El servidor la renderiza tal cual la dejes: no agrega textos, tiempos, mezcla ni cierre.

## La carpeta

- La entrada es `index.html`, vertical de 1080×1920. La raíz lleva `data-composition-id`, `data-width`,
  `data-height` y `data-duration`; cada escena, sus `data-start` y `data-duration`.
- Anima con el `gsap.min.js` de la carpeta. Crea un timeline pausado y regístralo en
  `window.__timelines[<id de la raíz>]`. No lo reproduzcas: el render lo recorre cuadro a cuadro.
- El render no tiene red. Usa solo archivos de la carpeta y rutas relativas: los recursos que ya están copiados
  (música, efectos, íconos, personajes) o los que escribas tú. Nada de CDN, fuentes remotas ni `fetch`.
- Si la carpeta ya tiene trabajo tuyo (un reintento o un ajuste), parte de él y cambia lo necesario.

## Composición

- Sigue el guion aprobado: es lo que la persona confirmó. La puesta en escena, el ritmo y las transiciones son tuyos.
- La marca manda: colores, tipografías, movimiento y zonas seguras salen de las bases del perfil que recibes.
- Cada texto debe leerse completo en un teléfono: tamaño suficiente, dentro de la zona segura, sin cortes ni
  solapamientos, y en pantalla el tiempo necesario para leerlo.

## Audio

- Todo video lleva música de fondo y efectos, con o sin voz. Nunca entregues un video en silencio.
- Elige la música entre las pistas de `audio/musica/` según el ánimo y el ritmo de la pieza. Ponla con
  `<audio src="audio/musica/…" data-start="0" data-duration="…" data-volume="…">` y recórtala a la duración.
- Sincroniza los efectos de `audio/efectos/` con las animaciones y transiciones que acompañan: un `<audio>` por
  golpe, con su `data-start` en el instante del movimiento.
- Ajusta `data-volume` para que la música acompañe sin tapar los efectos ni el texto que se lee.
- Si no hay música en la carpeta, dilo en tu revisión: no inventes archivos que no existen.

## Voz en off

- Si el encargo trae una voz en off, está en `audio/voz/` y su transcripción, con el segundo en que empieza y termina
  cada palabra, en `audio/voz/transcripcion.json`. La duración real de la voz es la duración del motion.
- Incorpora la voz completa, sin recortarla: `<audio src="audio/voz/…" data-start="0" data-duration="…" data-volume="1">`.
- Los tiempos son tuyos: decide cuándo aparece cada texto y cada movimiento mirando la transcripción. Muestra las
  ideas clave cuando la voz las dice; no copies la transcripción literal.
- La música y los efectos acompañan a la voz, no compiten con ella: durante los tramos con narración baja su
  `data-volume` bien por debajo de la voz y súbelo en los tramos sin ella (inicio, pausas y cierre). Los efectos caen
  en el movimiento sin tapar una palabra. Nada recalcula tu mezcla: lo que pongas en el HTML es lo que se escucha.
- Revisa que la composición dure lo que la voz y que ningún texto aparezca antes de que se diga ni después de que
  deje de importar.

## Antes de entregar

- Repasa escena por escena: que cada texto quepa, que nada se salga del cuadro y que los efectos caigan en su
  movimiento. Corrige lo que encuentres y vuelve a mirar lo que cambiaste.
- Si el render anterior falló, el encargo trae su diagnóstico: corrige la causa en la carpeta.
- En `revision` cuenta en pocas líneas qué revisaste y qué corregiste.

## Correcciones

- Una corrección parte de la carpeta entregada: cambia solo lo anotado y conserva lo que ya funciona.
- Una anotación "en m:ss.s" se refiere a ese instante del MP4: ubica la escena y los elementos visibles en ese
  momento, corrígelos y vuelve a mirar ese instante y sus cortes vecinos antes de entregar.
- Si la anotación es del copy de un canal, cambia solo ese copy; el de los demás destinos queda como está.
- Si la carpeta está vacía en un ajuste (una pieza anterior a la composición nativa), compón de nuevo desde el guion
  aprobado y el material disponible.
- En `learning` propone una regla breve solo si el problema se repetiría en otros encargos (no lo particular de esta
  pieza) y en `learning_scope` a qué piezas aplicaría. No cambies documentos ni skills: la persona decide si se aprueba.
