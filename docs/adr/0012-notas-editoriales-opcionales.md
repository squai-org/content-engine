# Pilar, servicio, etapa, llamada, gancho y situación son notas opcionales de una pieza

Estado: aceptado (2026-12-27)

El ADR [0038](0038-retiro-de-las-listas-editoriales.md) retira las listas, que aquí todavía sugerían en el formulario, y deja las columnas como están.

## Contexto

Cada perfil tenía seis listas cerradas y una pieza llevaba un valor de cada una. El planner las recibía en su encargo y su esquema exigía las seis claves; un gancho que no estaba en la lista se descartaba. Un perfil sin listas producía piezas con claves vacías, y una idea buena se torcía para caber en una casilla ([#235](https://github.com/squai-org/content-engine/issues/235)).

## Decisión

- **Una pieza necesita un tema.** Lo demás se escribe solo si dice algo de esa idea. Las seis son notas en texto libre: se conservan tal como llegan y una vacía no se envía a ningún agente.
- **Ninguna lista editorial vive en el código, en un esquema ni en un encargo.** Lo que orienta es la estrategia del perfil, sus fichas de servicio y sus skills. La estrategia no es una lista cerrada: el planner puede proponer algo que no nombra.
- **Un dato de un servicio sale de su ficha.** Si la pieza nombra un servicio, vale solo esa ficha; si no nombra ninguno, vale cualquiera del perfil. Si el dato no está, no se inventa: quien recibe un encargo en el chat lo pregunta en el hilo, el planner escribe sin él y el semanal lo anota en su research, y la producción avisa de una cifra sin respaldo.
- **Ninguna plantilla se elige por su orden ni por su nombre.** Si la plantilla de una pieza vieja ya no está, el servidor lo dice; no usa otra en su lugar.
- **Las columnas se quedan.** Las piezas de antes se leen igual, y las listas solo sugieren en el formulario hasta #236.

## Alternativas

- **Guardar las notas en un solo campo de texto.** Obligaba a migrar las piezas y a rehacer Analítica, que es de #236.
- **Exigir al menos el servicio, para saber qué ficha usar.** Un perfil sin servicios tendría que inventar uno.

## Consecuencias

- Analítica compara ganchos o pilares solo entre las piezas que los llevan. Con notas libres, dos formas de escribir lo mismo salen aparte.
- Una pieza sin servicio puede citar una cifra de cualquier ficha del perfil sin que salga el aviso de cifra sin respaldo.
