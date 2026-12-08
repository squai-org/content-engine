# Buscar la foto desde la intención del post

## 1. De la intención a una escena
Antes de buscar, responde: ¿qué debe sentir quien lo ve y qué escena lo provoca? Busca **escenas concretas con una persona u objeto reconocible**, no conceptos abstractos ("estrategia de IA" devuelve robots y cerebros genéricos).

| Intención del post | Escena a buscar (consultas en inglés, 2 o 3 variantes) |
|---|---|
| Dolor de no usar IA (o usarla sin estrategia) | `overwhelmed businessman paperwork`, `stressed entrepreneur laptop desk chaos`, `burnout office worker head in hands` |
| Costo de no actuar / tiempo perdido | `clock deadline stress desk`, `tangled cables mess`, `lost in maze person` |
| Trabajo manual repetitivo | `manual data entry spreadsheet tired`, `pile of invoices desk` |
| Claridad / solución con estrategia | `focused team whiteboard plan`, `clean desk laptop natural light`, `person reading roadmap` |
| Aprender / formar equipos | `team workshop laptop learning`, `person studying notes laptop` |

Adapta la escena al mensaje real del post; la tabla solo muestra el tipo de búsqueda.

## 2. Cómo buscar
1. `WebSearch` con `pexels <escena>`, una búsqueda por variante (no mezcles escenas en una consulta).
2. Los resultados traen páginas `pexels.com/photo/ID` y a veces URLs `images.pexels.com/photos/ID/pexels-photo-ID.jpeg`. **Usa solo IDs que aparecen literalmente en los resultados. Nunca inventes IDs ni recuerdes URLs de memoria.**
3. Con `WebFetch`, abre la página `pexels.com/photo/ID` que apareció en los resultados y lee sus dimensiones, proporción, descripción, etiquetas y autor.
4. No puedes ver la foto: juzga la composición con la descripción y las etiquetas de la página. Si no bastan, parte de `left` + `center` y dilo en el resumen.
5. Si Pexels no tiene una buena opción, repite el proceso con otra escena de la misma intención. No uses otro sitio de fotos: el servidor solo descarga de `images.pexels.com`.

## 3. Qué hace buena a una foto para este template
- **Emoción legible** (cara, manos, postura) que coincide con la intención.
- **Un sujeto claro** y, a su lado, una zona tranquila de al menos la mitad del cuadro donde vivirá el texto.
- **Orientación**: vertical o cuadrada es lo mejor. Una horizontal también sirve, pero el post muestra solo ~53 % de su ancho (en una 3:2), así que el sujeto no debe estar en un borde.
- **Resolución**: lado largo de 3000 px o más (se pide a 1600 px de ancho).
- Sin texto legible, logos, marcas ni marcas de agua.
- Se ve auténtica, no posada ni caricaturesca (evita apretones de manos, pulgares arriba, sonrisas forzadas).
- Evita personas famosas o reconocibles.

Elige una y ten un plan B (otro ID) por si la persona pide cambiarla.

## 4. URL final
- Formato: `https://images.pexels.com/photos/ID/pexels-photo-ID.jpeg?auto=compress&cs=tinysrgb&w=1600`
- La licencia de Pexels es libre y no exige atribución. Aun así, nombra al autor y el ID en el resumen (`rules`).
- El servidor descarga la foto y la incrusta; una URL que no sea `images.pexels.com/photos/<ID>/...` o que falle al descargar hace fallar la producción.
