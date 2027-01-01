# Un video adjunto se analiza con un encargo, y el servidor mide antes

Estado: aceptado (2026-12-31)

Amplía los [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md) y [0022](0022-videos-y-youtube-en-el-chat.md). Pedido en [#277](https://github.com/squai-org/content-engine/issues/277).

**Reemplazado en parte por el [ADR 0368](0368-consola-en-el-chat.md):** el especialista sí trabaja con la web y la consola.

## Contexto

El coordinador podía mirar y escuchar un adjunto, pero solo dentro de su respuesta: un video largo no alcanzaba a transcribirse, ningún especialista lo veía y no había un método escrito para resumirlo ni para explicar cómo está hecho.

## Decisión

- **Dos encargos.** `resumen-de-video` lo hace el explorador y `ficha-de-produccion` el productor. Cada uno usa una skill del workspace que la persona puede editar, y el manifiesto dice cuál. Quién hace cada uno queda fijo, como en el montaje: no sale en `contexto/encargos.md` ([ADR 0033](0033-especialistas-propios.md)).
- **El servidor mide antes de preguntar.** Duración, medidas, posibles cortes (FFmpeg, cambio brusco de imagen), nivel de audio y transcripción. Corre en la cola, con hasta 60 minutos, y se guarda por adjunto.
- **Sin sonido no se transcribe:** transcribir el silencio inventa frases.
- **El especialista no tiene web ni herramientas que actúen.** Mira fotogramas y lee su perfil. Solo abre videos enviados en ese hilo.
- **El resultado es un texto en el hilo**, como una investigación, con los componentes actuales. Para crear a partir de él, el coordinador escribe en el encargo lo que se toma; los archivos del video original no pasan a ninguna pieza.

## Consecuencias

- Un video muy largo ocupa uno de los dos lugares de encargos mientras se transcribe, y un despliegue espera a que termine.
- Un fundido o un salto entre planos parecidos puede no contarse como corte. Sobre música, la transcripción puede traer palabras que nadie dijo.
- No se probó con Claude real.
