# Las listas editoriales de un perfil se retiran y solo queda su recuperación

Estado: aceptado (2026-12-31)

Reemplaza del ADR [0012](0012-notas-editoriales-opcionales.md) que las listas sugieran en el formulario de una pieza. Que las columnas se queden, ahora es definitivo.

## Contexto

Cada perfil tenía seis listas en `taxonomia.json`: pilares, servicios, etapas, llamadas, ganchos y situaciones. Desde #234 su contenido está en la estrategia y en las fichas, y desde #235 ningún agente las recibe. Seguían su editor, dos rutas, un inicializador que las creaba al arrancar y lecturas sueltas en Plantillas, Aprendizajes y el detalle de una pieza: una segunda configuración que se podía editar sin que cambiara nada ([#236](https://github.com/squai-org/content-engine/issues/236)).

## Decisión

- **Las listas no tienen editor, ruta ni inicializador.** Lo que orienta a un perfil se edita en su estrategia, sus fichas de servicio y sus skills.
- **La migración es lo único que las lee, y las retira.** Un perfil sin nada por confirmar pierde su `taxonomia.json` al arrancar. Con un pendiente, el archivo espera, sin que nada lo use, hasta que la persona lo resuelva. El original queda en el registro del perfil antes de retirar el archivo.
- **Revertir un perfil devuelve su archivo**, que es donde lo busca la versión anterior. Esta versión no lo vuelve a usar.
- **Los agentes no pueden leer el archivo ni su historial**, tampoco los de su propio perfil, y ninguna ruta de archivos ni herramienta del chat lo alcanza.
- **Los servicios de un perfil salen de sus fichas**, de sus piezas y de sus aprendizajes aprobados.
- **Las seis columnas de una pieza se quedan** como notas en texto libre. Son el histórico con que Analítica agrupa, y el planner las sigue pudiendo escribir.
- **Lo que nadie registró no es un cero.** Analítica agrupa por una nota solo si alguna pieza la lleva, muestra aparte las que no y no imprime conversiones donde no se anotaron. Revisión ya no muestra el pilar, que no se puede corregir desde ninguna pantalla.
- **El editor que queda es el de la planificación**: piezas por semana, horarios y los números del planner y del análisis.

Las validaciones creativas que dependían de las listas (un gancho fuera de la lista se descartaba, una idea sin las seis claves no pasaba) no tienen reemplazo en el código: las sustituyen la estrategia, las fichas y las skills del perfil.

## Alternativas

- **Borrar las seis columnas.** Perdía cómo se clasificó lo publicado, que no está en otro sitio.
- **Dejar el archivo sin usarlo.** Un respaldo o una versión anterior no distinguirían unas listas vivas de unas viejas, y cualquier lectura nueva las volvería a activar.
- **Retirarlo también con pendientes.** La persona decidiría sobre un dato que ya no puede comparar con su origen.

## Consecuencias

- `117-taxonomia-squai.json` se conserva: la migración reconoce con él lo que era de fábrica. No se escribe en ningún perfil.
- Para volver a una versión anterior hay que revertir cada perfil antes de instalarla. El procedimiento está en [transicion-editorial.md](../transicion-editorial.md).
