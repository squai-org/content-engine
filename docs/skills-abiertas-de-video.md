# Skills abiertas de video

La actualización 142 añadió ocho opciones a un catálogo de skills de video que la actualización 151 retiró ([ADR 0005](adr/0005-video-con-composicion-nativa.md)). Este documento conserva la procedencia y las licencias de lo que se adaptó, porque sus textos y muestras siguen en el repositorio y se recuperan al revertir la 151. Los videos actuales usan las [skills oficiales de HyperFrames](../GLOSSARY.md).

## Fuentes y límites

Cada enlace de la tabla fija la revisión revisada. Las opciones locales tienen versión 1.0.0. La licencia de la fuente cubre su código y documentación. Cada recurso externo requiere su propia revisión.

| Opción | Módulo y atribución | Adaptación y límites |
| --- | --- | --- |
| `enfasis-editorial` | [HeyGen, Captions](https://github.com/heygen-com/hyperframes/blob/1ec03c4e190fb7262c8ad65884dfd576a81f1ebd/skills/hyperframes/references/captions.md), Apache-2.0 | Banda editorial con grupos de tres palabras y corte por pausa de 150 ms. El segmentador conserva conectores. Requiere voz con tiempos. |
| `comparacion-vertical` | [HyperFrames Community Skills, vox-explainer](https://github.com/heygen-com/hyperframes-community-skills/blob/ba7a0bb6d3567d124c51f6074625043bfe0b32eb/skills/vox-explainer/SKILL.md), Apache-2.0 | Dos paneles horizontales en el motion. El animador sitúa los datos en cada mitad. El fondo conserva las cajas del plan. |
| `barrido-bicolor` | [HeyGen, transitions-cover](https://github.com/heygen-com/hyperframes/blob/1ec03c4e190fb7262c8ad65884dfd576a81f1ebd/registry/blocks/transitions-cover/transitions-cover.html), Apache-2.0 | Dos barridos escalonados en el reloj GSAP, por debajo de los subtítulos. Se fija a mano en motion con varios beats para evitar un barrido automático en cada corte. |
| `corte-con-zoom` | [Frank Heijdenrijk, Video Editing Skill](https://github.com/social-media-skills/video-editing-skill/blob/f94d0517d717de281ee23569094aac616d32f4ef/skills/video-editing-skill/SKILL.md), MIT | Salto de encuadre de hasta 1,10× con rampa cero en reel y story de video. Sigue palabras del plan y conserva la protección del rostro. No recorta silencios. |
| `rotulo-de-dato` | [HyperFrames Community Skills, vox-explainer](https://github.com/heygen-com/hyperframes-community-skills/blob/ba7a0bb6d3567d124c51f6074625043bfe0b32eb/skills/vox-explainer/SKILL.md), Apache-2.0 | Anotación de evidencia mediante un rótulo sin rebote ni flote. Pide al menos un gráfico de la biblioteca, sin imponer personaje, CTA ni logo. |
| `acento-sonoro` | [HeyGen, SFX](https://github.com/heygen-com/hyperframes/blob/1ec03c4e190fb7262c8ad65884dfd576a81f1ebd/skills/media-use/audio/references/sfx.md), Apache-2.0 | El nombre de la señal se resuelve en la biblioteca local. Nivel de −9,1 dB, equivalente aproximado a una amplitud de 0,35. Solo suena si un gráfico lleva `sfx`. |
| `musica-entre-frases` | [HeyGen, audio-duck](https://github.com/heygen-com/hyperframes/blob/1ec03c4e190fb7262c8ad65884dfd576a81f1ebd/skills/media-use/scripts/audio-duck.mjs), Apache-2.0 | El tema elegido baja 10 dB bajo la voz, con ataque de 150 ms y recuperación de 400 ms. Sin voz se aplican solo nivel y fundidos. |
| `tipografia-por-palabras` | [HeyGen, Motion](https://github.com/heygen-com/hyperframes/blob/1ec03c4e190fb7262c8ad65884dfd576a81f1ebd/skills/hyperframes/references/motion.md), Apache-2.0 | Entrada con desaceleración y hasta 100 ms entre palabras, ajustada al tiempo disponible. Se aplica a los chips del motion o al texto de cada beat si se desactivan los gráficos. |

## Qué quedó fuera

- **[HyperFrames y registro](https://github.com/heygen-com/hyperframes/blob/1ec03c4e190fb7262c8ad65884dfd576a81f1ebd/LICENSE)**. Se comprobó `hyperframes@0.9.38` instalado y su `gitHead` con `npm view hyperframes@0.9.38 gitHead license`. Se usa el CLI local `render` del motor. Se descartan `npx hyperframes skills update`, `init`, `add` y las descargas del registro. Los bloques pueden incluir fuentes y bibliotecas con otras licencias. No se importan esas dependencias ni la telemetría de las skills.
- **[Media Use](https://github.com/heygen-com/hyperframes/blob/1ec03c4e190fb7262c8ad65884dfd576a81f1ebd/skills/media-use/references/audio.md)**. Quedan fuera la generación de voz y música con HeyGen o Gemini y las búsquedas en Openverse. Los sonidos CC BY requieren crédito por archivo y los CC0 también deben identificarse. No se redistribuye el banco externo.
- **[Community Skills](https://github.com/heygen-com/hyperframes-community-skills/blob/ba7a0bb6d3567d124c51f6074625043bfe0b32eb/LICENSE)**. Se descartan la descarga de fotos, las fuentes y la voz del ejemplo de Vox. Las fotos exigen comprobar permisos una por una. [Camera 3D Captions](https://github.com/heygen-com/hyperframes-community-skills/blob/ba7a0bb6d3567d124c51f6074625043bfe0b32eb/skills/camera-3d-captions/SKILL.md) fija `npx hyperframes@0.8.62`, descarga un modelo para separar a la persona y necesita capas de profundidad ajenas al plan.
- **[Video Editing Skill](https://github.com/social-media-skills/video-editing-skill/blob/f94d0517d717de281ee23569094aac616d32f4ef/LICENSE)**. Se descartan los scripts Python de transcripción, edición y subida. Requieren FFmpeg y Pillow, y ofrecen faster-whisper local, Groq u OpenAI y publicación en WoopSocial. Duplicarían el corte y la publicación. No se incluyen grabaciones ni recursos de ejemplo del autor.

## Análisis de un video adjunto

La actualización 277 instala `resumen-de-video` y `referencia-de-produccion`. Adaptan el método de estas skills con licencia MIT, en la revisión que fija cada enlace. No se copian ni se instalan sus scripts ni sus descargas.

| Skill | Método y atribución | Qué se tomó |
| --- | --- | --- |
| `resumen-de-video` | [watchvideo](https://github.com/charlesdove977/watchvideo/tree/a0b36fc9dbd3ab16d6be6f1eb5bea6fa1561f7df), MIT, © 2026 Charles J Dove | Arranque hablado y visual por separado, tema concreto, tiempos que salen de la transcripción. |
| `resumen-de-video` | [claude-video](https://github.com/bradautomates/claude-video/tree/03ceb42f7fa2c4439aca01752118044baabffb8f), MIT, © 2026 Bradley Bonanno | Fotogramas y transcripción como evidencia, lo del video tratado como dato. |
| `referencia-de-produccion` | [riffsheet](https://github.com/riffkit/riffsheet/tree/4d5632475b45bdeed306989f8005f3c5388d4865), MIT, © 2026 Riffkit | Medidas separadas del juicio, sonido inferido y dicho como tal. |
| `referencia-de-produccion` | [dissect](https://github.com/0xpratzyy/dissect/tree/c18fbe27639031257a26338797cf8c0fe409566d), MIT, © 2026 0xpratzyy | Orden para mirar el arranque y las transiciones, qué es del autor y qué es del formato. |
