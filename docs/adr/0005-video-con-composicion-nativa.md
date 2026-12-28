# Video con composición nativa: se retira el motor de planes, componentes y catálogo

Decisión del [spec #175](https://github.com/squai-org/content-engine/issues/175), completada en el [#192](https://github.com/squai-org/content-engine/issues/192). Cambia para motion, reel y story de video lo que decidían los ADR [0001](0001-reglas-fuera-del-codigo-bloque-de-valores.md), [0002](0002-plan-y-biblioteca-de-componentes.md) y [0004](0004-skills-de-video-y-salidas-por-publicacion.md). Posts, carruseles, texto y stories de foto siguen igual.

**Ampliado por el [ADR 0009](0009-laminas-compuestas-en-carpeta.md):** los posts, los carruseles y las stories de foto también se componen en carpeta.

**Ampliado por el [ADR 0014](0014-preproduccion-aprobada-en-el-hilo.md):** el guion y la propuesta de un video se aprueban en el hilo.

## Contexto

El motor decidía cada video con piezas propias: un guion en beats que validaba y cronometraba, un plan de gráficos en JSON, una biblioteca de componentes, un catálogo de opciones con adaptadores, un boceto, un paso de ubicación, una revisión automática y una mezcla fija. Cada idea nueva exigía otra capacidad en el código, y lo que la persona aprobaba era la hoja de escenas de un plan, no el video.

## Decisión

- **Una sola vía.** El productor escribe la preproducción (guion, tomas, propuesta y copy), la persona la aprueba una vez y el mismo productor escribe una carpeta autónoma de HyperFrames, la revisa y la entrega. Corregir un video es otro turno suyo sobre esa carpeta.
- **Lo creativo está en skills y documentos.** Guion, copy, CTA, encuadre, subtítulos, personajes, logo, ritmo, gráficos y audio, con sus verificaciones, viven en `propuesta-de-composicion`, `composicion-hyperframes`, `edicion-hyperframes`, `audio-de-la-pieza`, `marca-video` y el `DESIGN.md` del perfil. El código no los valida.
- **El servidor conserva los contratos técnicos.** Prepara los recursos, limita la escritura a la carpeta, renderiza sin red ni credenciales con la versión exacta de HyperFrames, devuelve el diagnóstico, comprueba la salida estándar, y mantiene la cola, los permisos, la limpieza y la publicación.
- **Cierre, sonido y música son opciones de marca.** Se escriben en `DESIGN.md`, por formato si hace falta.
- **Sin vía de respaldo.** Si falta una skill necesaria, la pieza se detiene antes de aprobar o producir, con el nombre de la skill y cómo recuperarla desde Biblioteca. Nunca vuelve al motor anterior.

## Qué cambia de los ADR anteriores

| ADR | Deja de aplicar al video | Se conserva |
| --- | --- | --- |
| 0001 | Los valores del guion, los gráficos, los subtítulos, la cámara, la ubicación de textos y la mezcla. Sus claves se ignoran si siguen en un documento. | El bloque de valores para copy y piezas estáticas y, en video, la duración por formato, la zona segura y el nivelado de la voz. |
| 0002 | El plan por pieza y la biblioteca `componentes.html` como ruta de render, incluida la personalizada. | Los componentes de marca de Biblioteca, que el productor usa como recursos de su carpeta. |
| 0004 | El catálogo, los adaptadores de capacidades, las preferencias por función y la selección al preproducir. | El vínculo entre lo aprobado y la salida: insumos congelados al aprobar y cada publicación atada al MP4 de su versión, también en reintentos y restauraciones. |

## Datos anteriores

- La actualización 151 borra solo las copias de fábrica. Los valores y las opciones de cierre, sonido y música que el perfil había cambiado pasan a su `DESIGN.md`, y una entrada propia del catálogo pasa a ser una skill de Biblioteca. Las skills de video anteriores que alguien editó quedan en Biblioteca, fuera del manifiesto. Revertir la 151 devuelve todos los archivos.
- Una plantilla de video propia se conserva y se ve en Templates como «Video anterior». Ninguna producción la lee.
- Los MP4 aprobados se publican, reintentan y descargan sin plantilla, plan ni material. Reproducir una versión anterior copia su MP4; si ya no existe, el error lo dice.
- Una pieza aprobada con el motor anterior que todavía no tenía video conserva su guion y se compone con las skills vigentes del perfil. Un ajuste audiovisual sobre un video anterior genera una composición nativa desde el guion y el material.
- Las columnas y filas de la base de datos no se borran.

## Consecuencias

- Cambiar cómo se ve o suena un video es editar una skill o un documento, sin desplegar.
- La calidad depende de esas skills y de la aprobación humana: el servidor ya no rechaza un video por su estética.
- Volver al motor anterior exige una versión anterior del servidor además de revertir la actualización.
