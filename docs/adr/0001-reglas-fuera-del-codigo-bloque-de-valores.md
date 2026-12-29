# Reglas de copy, guion y diseño fuera del código: bloque de valores en los documentos

**Modificado por el [ADR 0005](0005-video-con-composicion-nativa.md) para motion, reel y story de video.** Las reglas de guion, gráficos, subtítulos y mezcla pasaron a skills y a `DESIGN.md`. El bloque de valores sigue para el copy, las piezas estáticas y los datos técnicos del video.

**Modificado por el [ADR 0020](0020-criterios-creativos-en-documentos.md) para copy y estáticos.** Los valores editoriales del perfil orientan a las skills. El servidor deja de calcularlos y validarlos.

## Contexto

Los números y las listas de las reglas de contenido (el ritmo del guion del motion, las palabras del gancho, las variantes y su orden de roles, la duración) vivían como constantes en `src/server/domain.ts`, y los documentos del perfil (`sistema-de-video.md`, la skill `video-reel`) los repetían en prosa. Se contradecían: el servidor rechazaba ganchos de más de 5 palabras mientras los documentos decían 6, y cambiar el ritmo exigía un deploy.

## Decisión

- `sistema-de-video.md` (video) y `sistema-de-diseno.md` (piezas estáticas y copy) de cada perfil llevan al inicio un **bloque de valores**: un bloque `---` con una línea `clave: valor` por valor. Los tipos son número (`1,5`), sí/no, lista separada por comas, rango (`30 a 45`) y orden (lista cuyos pasos terminan en `?` si pueden faltar, `+` si se repiten o `*` si las dos).
- El servidor calcula y valida con esos valores y arma con ellos la regla que recibe el agente. El texto del documento explica la regla sin repetir los números; el bloque no llega al prompt como texto (se quita igual que un frontmatter).
- Archivos no guarda un bloque mal formado, con una clave desconocida, con un valor del tipo equivocado o con un orden que nombra roles que no existen, y dice por qué.
- Sin valores de respaldo en el código: si falta un valor, la ejecución falla con el nombre del valor y la ruta del documento.
- Los valores iniciales llegan por una actualización del workspace (115 para el guion del motion). Un perfil nuevo los recibe en sus archivos mínimos o con la copia de la configuración visual de otro perfil.
- El código conserva solo el mecanismo (leer, validar, calcular, componer la regla), los límites de cada red, la especificación técnica del video, la seguridad de la composición, el formato JSON de las respuestas y el ciclo de vida. Conoce por nombre solo los roles con efecto propio: el gancho, el cierre y el mecanismo.
- El set de regresión usa los mismos valores que la ejecución real (los del perfil squai).

## Consecuencias

- Cambiar un valor en Archivos cambia el cálculo, la validación y la regla del agente en la siguiente ejecución, sin deploy.
- Cada valor nuevo se declara en el esquema del documento (`VALUE_SCHEMAS` en `domain.ts`) y llega con su propia actualización del workspace.
- Un documento editado a mano en disco sin el bloque, o con un valor faltante, deja las piezas de ese perfil en error con un motivo accionable en lugar de usar un número escondido.
