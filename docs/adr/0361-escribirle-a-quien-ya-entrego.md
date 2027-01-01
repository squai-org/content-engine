# A quien ya entregó una pieza se le puede escribir

Estado: aceptado (2026-12-31)

Reemplaza del ADR [0031](0031-composicion-en-tres-paneles.md) que, si nadie trabaja en una pieza, lo escrito en su hilo vaya siempre al coordinador. Amplía el [0357](0357-ver-trabajo.md).

## Contexto

Mientras se hace una pieza, en su hilo se le escribe al productor. Al terminar, la misma caja le escribía al coordinador, que no la hizo: no sabía por qué se decidió algo y repetía el encargo a otra conversación.

## Decisión

- **Con la pieza en revisión, la caja de su hilo le escribe a quien la hizo**, en la misma sesión. Responde ahí, y nada entra al chat.
- **Si se pide un cambio, lo dice quien la hizo, no el código.** Su respuesta trae si hay que corregir, y la corrección empieza con las palabras de la persona, como una anotación de la pieza, de su copy o de los dos. Así, pedir otro copy no vuelve a hacer el video. Una pregunta no gasta una versión.
- **No pide confirmación.** La persona lo escribió ella misma a quien lo hace, igual que al anotar.
- **Es una respuesta corta, no un trabajo de la pieza.** Corre en el carril del chat y no cambia qué se ve como su última ejecución.
- **«Pedir un cambio» sigue yendo al coordinador**, con lo señalado citado y una tarjeta que confirmar. La caja dice quién lo lee y deja cambiar.
- **También va al coordinador lo que ya no se puede hablar con quien la hizo:** una pieza aprobada, publicada, en preproducción, sin su sesión o con una que recuerda algo que la persona quitó de la memoria. Una pieza de solo texto no guarda la sesión de quien la escribió.
- **El coordinador lo encuentra si lo busca**, con `leer_trabajo` (ADR 0355).

## Alternativas descartadas

- **Corregir con cada mensaje.** Cada pregunta haría una versión nueva.
- **Un botón para elegir entre preguntar y corregir.** La persona escribe, y quien la hizo entiende cuál es.

## Consecuencias

- Solo se espera una respuesta a la vez por pieza.
- Otro trabajo de la pieza espera esa respuesta: los dos siguen la misma sesión. La espera dura lo que un turno del chat, y se puede detener.
- Si mientras responde la pieza se aprueba o empieza a corregirse, la respuesta queda y dice que el cambio no se hizo.
- Si la sesión se perdió, el mensaje queda sin respuesta y lo siguiente se habla con el coordinador.
