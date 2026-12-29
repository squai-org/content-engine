# La memoria de cada perfil la lee Claude Code y la escribe el servidor

Estado: aceptado (2026-12-26)

Continúa el [ADR 0007](0007-aislamiento-por-perfil.md), que dejó apagada la memoria de Claude mientras un perfil no tuviera su carpeta, y extiende a las notas el [ADR 0008](0008-cambios-de-archivos-por-chat.md).

## Contexto

Lo que una persona corregía en una pieza se perdía al terminarla. Solo quedaba lo que el revisor proponía como aprendizaje y la persona aprobaba uno por uno ([#250](https://github.com/squai-org/content-engine/issues/250)). La persona decidió que Claude lleve sus notas sin pedir permiso y que las reglas de la marca sigan necesitando su aprobación.

Con Claude Code 2.1.358 se comprobó, contra una API falsa:

- Con `autoMemoryDirectory` por ejecución, el índice `MEMORY.md` de esa carpeta llega en el primer mensaje, y solo el de ese perfil. También a quien trabaja sin herramientas.
- A un agente propio (`--agent`) no le llegan las instrucciones de Claude Code para guardar.
- Con la memoria encendida, cualquier agente con Write o Edit puede escribir en la carpeta aunque ninguna regla lo permita, también uno que está leyendo la web. Una regla `Edit` que la niega sí lo detiene.

## Decisión

- **Leer es de Claude Code; escribir, del servidor.** La carpeta `bases/perfiles/<perfil>/memoria` tiene una nota por tema y su índice. Las ejecuciones del perfil reciben el índice y ninguna escribe ahí. No lo recibe quien debe mirar sin saber lo de antes (`critico`) ni quien ordena las notas, que ya las tiene. Anthropic recomienda lo mismo cuando quien lee la memoria también lee contenido ajeno: que la tenga en solo lectura.
- **Entran hechos, no conversaciones.** El servidor anota cuatro cosas en la base de datos: lo que la persona corrigió (también a mano, en la preproducción o en un texto), lo que aprobó, lo que descartó y las métricas de la semana. Cada hecho lleva su pieza y separa las palabras de la persona del material de la pieza. El research, los adjuntos y lo que trajo la web no se anotan. Lo que se pide para la cuenta de otro perfil va a la memoria de ese perfil.
- **Un agente, `memoria`, convierte los hechos en notas.** Decide qué vale recordar, une las repetidas y retira las que ya no aplican. Trabaja sobre una copia, sin web, sin el workspace y sin otro perfil a la vista. Es el único que escribe, así que no hay dos versiones de una nota.
- **El servidor comprueba lo que se puede comprobar sin juzgar:** que cada nota diga de qué piezas del perfil sale, que una hipótesis lleve su fecha y su muestra, que un resultado con cifras sea una hipótesis, que no haya enlaces ni etiquetas y que no vuelva lo que la persona quitó. Lo que no pasa se le devuelve una vez y, si insiste, se queda fuera.
- **Lo quitado no vuelve por ningún lado.** El índice se arma siempre con las notas que hay. El historial de las notas solo lo abre el coordinador, cuando la persona pide volver a una versión. Una conversación que recibió algo ya quitado no se retoma: empieza otra, sin las respuestas que lo repetían. Lo que la persona borra queda en una lista contra la que se compara cada nota nueva, frase por frase; lo contrario de lo quitado sí se puede anotar. Un aprendizaje que descarta o archiva sale además de las notas que lo decían.
- **Se corrige y se borra en el chat, con confirmación.** Es la misma acción `archivo` de los demás archivos, con `borrar` solo para notas. A diferencia de ellos, el cambio rige también para las piezas en curso: una nota orienta y no forma parte de lo que se aprobó.
- **Cada orden se puede deshacer** desde el chat. Vuelven las notas como estaban, salvo las que la persona tocó después y lo que quitó, y la tarjeta dice qué vuelve.
- **Se ordena cuando el perfil se queda quieto.** Diez minutos después del último hecho, o una hora después del primero, y como mucho una vez por hora. Va en su propio lugar de la cola. Se apaga con `enabled: false` en su archivo; los hechos esperan.

- **Un aprendizaje se decide en su hilo** ([#226](https://github.com/squai-org/content-engine/issues/226)). Es la tabla de siempre, sin otra memoria: la corrección deja el pendiente y una tarjeta de propuesta lo guarda en Memoria, lo escribe en un documento o skill del perfil o lo descarta. Mientras está pendiente, el coordinador solo sabe que hay una tarjeta, no qué dice. Lo descartado, lo retirado y la redacción que se corrigió pasan a la lista de lo quitado, y las conversaciones del perfil empiezan de nuevo.

## Alternativas

- **Que cada agente anote al terminar.** Es lo que hace Claude Code en una terminal. Aquí varios agentes escribirían a la vez y uno de ellos lee la web.
- **Una herramienta propia para leer las notas.** Claude Code ya entrega el índice y abre las notas con `Read`.
- **Pedir aprobación por cada nota.** La persona decidió que no. Lo que debe cumplirse siempre va en la marca, que sí la pide.
- **Medir con una segunda ejecución si una nota sale de sus hechos.** Cuesta otra ejecución por vuelta y tampoco es prueba.

## Consecuencias

- Cada perfil con movimiento gasta una ejecución más, con un tope de 0,5 USD y como mucho una por hora. Las demás ejecuciones reciben además su índice.
- Que una nota diga bien lo que pasó depende del modelo. El texto de una pieza viaja como material y las instrucciones dicen que no manda, pero eso no es un límite del servidor. Lo que sí lo es: esa ejecución no tiene más que las notas a su alcance, y ninguna nota cambia permisos ni la marca.
- Que lo quitado no vuelva «con otras palabras» se compara por palabras en común. Una reescritura completa puede pasar; al agente se le da la lista para que no lo haga.
- Una nota que se rechaza dos veces se pierde con su hecho; queda anotado en la ejecución.
- Si el servidor se corta mientras guarda un orden, al arrancar rehace los índices y repite el orden con los mismos hechos. Lo que alcanzó a guardar no se puede deshacer de una vez, solo nota por nota.
- Una pieza que sale en la cuenta de otro perfil no se compara con sus métricas ahí: los resultados son de las cuentas de su dueño.
- Una nota borrada sigue en el historial de archivos del servidor hasta que rota, para poder restaurarla.
- Las piezas anteriores a este cambio no dejan hechos: la memoria empieza vacía.
- La lectura depende de Claude Code. `npm run comprobar-claude` lo comprueba con el instalado; hay que correrlo antes de cambiar la versión.
