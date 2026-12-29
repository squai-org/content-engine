# Los criterios editoriales y visuales pertenecen al perfil

Aceptado el 29 de diciembre de 2026. Modifica el [ADR 0001](0001-reglas-fuera-del-codigo-bloque-de-valores.md) para el copy y las piezas estáticas. Continúan vigentes los [insumos de aprobación](0004-skills-de-video-y-salidas-por-publicacion.md) y el [aislamiento por perfil](0007-aislamiento-por-perfil.md).

## Decisión

El servidor puede indicar la tarea, los datos disponibles y su procedencia, el formato de respuesta, los permisos, el alcance aprobado y las restricciones técnicas de cada destino. Puede pedir que se identifique una fuente, comprobarla y devolver un error concreto. No elige un tema, una medida de éxito, el tono, los márgenes, el estilo ni el número editorial de láminas. Esta separación también rige para esquemas, normalización y reintentos.

- El planner recibe las métricas por publicación y cuenta con sus fechas y aviso de muestra chica. Los datos ausentes se distinguen del cero. La estrategia, `investigacion-semanal` y `rendimiento` orientan la interpretación. Analítica, informes y la tarjeta de resultados mantienen sus cálculos.
- Cada encargo de texto recibe la ficha del perfil que publica y las reglas de su red. El sistema de diseño llega completo, incluido el bloque histórico de preferencias. `criterios-de-pieza` explica cómo usar los emojis, los resaltados y las cantidades. Se puede quitar o cambiar una preferencia sin que falle la producción. Los valores técnicos del sistema de video conservan su contrato.
- La story de foto recibe la imagen, las medidas disponibles y la marca. El panel está en `templates/tokens.css`. El crítico recibe la imagen y el texto de sus skills del manifiesto porque trabaja sin herramientas. Para un post se incluye `revision-visual`.
- El agente declara las cifras factuales en `figures`, cada una con el texto literal y su fuente. Se busca el dato completo en un índice de bases y fichas autorizadas del perfil. Se excluyen los datos vencidos, lo que nunca se afirma y los otros servicios cuando la pieza identifica uno. Una amplificación puede citar la pieza terminada. Una referencia impresa en la lámina por sí sola no respalda el dato. La comprobación acredita presencia literal, sin inferir la veracidad ni detectar omisiones del agente.
- La publicación conserva las versiones de texto al fallar un destino. Los borradores se pueden corregir aunque excedan un límite. Solo el destino pendiente se reintenta.

## Límites del copy

Consulta del 29 de diciembre de 2026. El contador y la validación usan el mismo valor por red.

| Red | Caracteres | Fuente |
| --- | ---: | --- |
| Instagram | 2.200 | [Publicación con Buffer](https://support.buffer.com/en-us/articles/using-instagram-with-buffer-YSjg2dXFV8) |
| LinkedIn | 3.000 | [Ayuda de LinkedIn](https://www.linkedin.com/help/linkedin/answer/a528176) |

## Actualización y reversión

La actualización 247 completa el manifiesto, las skills y la marca. Conserva las personalizaciones y solo sustituye la copia inicial conocida de `rendimiento`. Los perfiles nuevos reciben sus propias skills. La investigación sobre IA se conserva en Squai. El siguiente encargo lee la versión vigente de su perfil. Las piezas con insumos fijados conservan su versión.

El historial de la actualización permite revertir los archivos con `npm run workspace:revert -- 247`. La reversión de documentos debe acompañar a la versión de la aplicación que los interpreta. Las piezas anteriores se siguen leyendo sin exigir declaraciones de cifras retrospectivas.
