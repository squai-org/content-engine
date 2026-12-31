# Quien escribe un texto dice qué revisión veía, y las ventanas se enteran de los cambios

Aceptado el 31 de diciembre de 2026. Completa las versiones del texto por canal (#218) con lo que pidió [#299](https://github.com/squai-org/content-engine/issues/299).

## Contexto

Lo que la persona sigue escribiendo va a la misma versión, así que el número no cambia. Dos ventanas podían guardar sobre el mismo número y la segunda borraba lo de la primera. Lo mismo le pasaba a la persona si escribía mientras el agente corregía: al terminar, el número era el de antes y la corrección pisaba lo nuevo.

## Decisión

- **Cada canal de una pieza tiene una revisión**, aparte del número de versión. Cambia cada vez que cambia el texto en uso, el primer comentario, la versión o la aprobación, y nunca se repite, tampoco si el canal se quita y vuelve. La aprobación incluye el estado de la pieza: devolverla a revisión, aprobarla otra vez o reintentar un envío cambia la de los canales que salen o dejan de salir con ella, y no la de los demás. La lleva la base de datos con disparadores: ninguna entrada puede cambiar un texto sin cambiarla.
- **La API pide la revisión que se veía** (`revision`) para escribir un texto o volver a una versión. Si ya es otra responde 409 y no escribe. Se comprueba y se guarda en la misma transacción. Repetir una escritura que ya entró no es un conflicto.
- **Una corrección delegada guarda la revisión del momento en que se pidió.** Si al terminar es otra, lo que escribió el agente queda como otra versión, sin ponerse en uso.
- **El número de revisión es el del cambio** en un registro por orden. `GET /api/profiles/:id/changes` lo entrega por SSE a las ventanas del perfil, con ese número como cursor. Un aviso solo dice qué pieza y qué canal: el texto se lee aparte. Si el cursor ya no se puede seguir, pide releer. La conexión dura cinco minutos y se vuelve a abrir, y ahí se comprueban otra vez la sesión y el perfil.
- **El borrador es de la ventana.** Lo escrito se conserva en la pestaña, también al recargar, con la revisión de la que partió. Si el canal cambió, la persona lo compara, lo copia, lo descarta o lo guarda sobre lo actual. En ese caso lo que estaba en uso queda como otra versión.

## Alternativas

- **Usar la fecha del último cambio**: dos cambios pueden compartirla, y cambia también con datos que no son el texto.
- **Mezclar los dos textos**: el servidor no puede saber qué quiso decir cada quien.
- **Una revisión por campo**: aprobar cubre los dos textos, y dejaría guardar un comentario sobre un copy que no se vio.
- **Avisar con el texto incluido**: quedaría en registros y conexiones que no lo necesitan.

## Consecuencias

- Se guardan los últimos 1000 cambios. Quien se quedó más atrás vuelve a leer la pieza.
- La pieza se sigue pidiendo cada pocos segundos: si un proxy corta los avisos, solo tarda más.
- Cerrar la pestaña con un borrador sin resolver lo pierde, igual que un borrador del chat.
- Una ventana abierta desde antes de este cambio no manda la revisión: se le pide recargar.
- Lo que se encargó antes de este cambio se sigue comparando por número de versión.
