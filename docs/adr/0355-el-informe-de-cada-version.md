# El coordinador lee cómo se hizo una pieza cuando lo busca

Estado: aceptado (2026-12-31)

Amplía el [ADR 0020](0020-contexto-del-hilo-y-seguimiento.md) y el [ADR 0041](0041-registro-del-hilo.md).

## Contexto

Quien hace una pieza cuenta al entregar qué hizo y qué revisó. Ese informe solo estaba en la carpeta de su versión: el coordinador no lo leía, y se borraba al salir la pieza en todos sus destinos. Si la persona le preguntaba al coordinador qué hizo el productor, no tenía de dónde responder.

A la vez, cada mensaje del chat llevaba completos los últimos 20 encargos y propuestas del hilo, aunque la sesión ya los conociera.

## Decisión

- **El informe se guarda aparte, por versión** (`piece_reports`), con lo que se pidió en ella. Sobrevive a la limpieza de la pieza y se va si la pieza se elimina.
- **El coordinador lo lee con una herramienta, `leer_trabajo`.** Da lo pedido, el informe, los pasos, con qué volvió cada subagente y lo que la persona le escribió a quien trabajaba.
- **No le llega por otro camino.** No va en su contexto, no va en lo que abre de una pieza y no deja mensajes en el hilo. Solo queda el paso de haberlo leído, como con cualquier documento.
- **Cuándo conviene leerlo no está en el código.** Lo dice el documento del coordinador, que se edita en la app.
- **De los encargos y propuestas, la sesión recibe solo lo que cambió.** Lo que sigue pendiente va en una línea corta, para que confirmar o corregir tenga a qué referirse. Una sesión que empieza los recibe como antes.
- **Los informes de antes se copian una vez** al arrancar, desde las carpetas que quedan. De ellos no se sabe qué se pidió.

## Alternativas descartadas

- **Un mensaje en el hilo al terminar cada pieza.** Llena el chat de conversaciones entre agentes, y su texto se relee en cada turno.
- **Sumar el informe a lo que ya se abre de una pieza.** Se abre por muchas razones, y casi nunca hace falta saber cómo se hizo.

## Consecuencias

- Los pasos y lo que encontró cada subagente son de la última ejecución que se conserva. Del resto de versiones queda el informe.
- Una pieza de solo texto, una versión restaurada y un archivo propio no tienen informe: nadie los contó al entregar.
- Lo que la persona quitó de la memoria tampoco se lee por aquí.
