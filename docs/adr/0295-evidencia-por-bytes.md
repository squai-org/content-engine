# La evidencia de un archivo va con sus bytes

Aceptado el 31 de diciembre de 2026. Extiende el [ADR 0037](0037-informe-del-copy.md) a las láminas y los MP4 de cada destino (#295).

## Contexto

El productor mira capturas de su carpeta y recibe la medición del audio del MP4, pero solo quedaba lo que contaba en `revision`. No se sabía si lo que vio era lo que salía. El archivo tampoco se comprobaba al confirmar: uno dañado o borrado se descubría al enviarlo.

## Decisión

- **La evidencia se guarda por la huella de los bytes**, no por el nombre ni la versión (`output_evidence` en SQLite). El mismo nombre con otros bytes no la hereda. Volver a los bytes de antes la recupera. Cambiar solo el copy no la toca. Las filas no se reescriben: un render nuevo deja las anteriores como histórico, y limpiar los archivos intermedios no las borra.
- **Lo que se vio lo registra la app, no la prosa del productor.** Una lámina cuenta como vista si la imagen que le mostró `ver` es la que sale, byte por byte. De un video se anota cada captura al abrirla con `Read`, con su instante y la huella de su composición: dos instantes pueden verse igual, y la imagen sola no los distingue. Lo que declara se muestra aparte, como declaración.
- **Una captura de un video nunca es el MP4 entregado**: se dice que es de un borrador y qué instantes son. Si la composición cambió después, no cuenta como observación del resultado. Unos instantes no se presentan como el video entero.
- **El registro de miradas vive junto a la carpeta de trabajo**, donde el productor no escribe. Sirve para reintentar y se borra al entregar.
- **Un archivo ausente o que no se abre impide confirmar** en cada entrada: programar, aprobar, volver a aprobar y reintentar. Un MP4 cortado con el índice al principio se abre y dice su duración entera, así que también se comprueba que sus cajas quepan en el archivo. Si falta la herramienta para medirlo, queda sin comprobar. Uno dañado se mide otra vez en cada entrada.
- **Los límites de una red bloquean imágenes y archivos terminados, y avisan en un video que compuso la app.** Lo segundo mantiene la decisión de #180, ratificada en la revisión de #328: a ese video lo acepta o lo rechaza la API de cada destino.
- **Ninguna red exige audio**: un video sin pista se confirma y la revisión lo dice.
- **La legibilidad, el encuadre, el tono visual y los márgenes son de los documentos del perfil.** El código no tiene umbrales. La mirada nueva sigue apagada de fábrica y no se llama otra vez. Si no vio justo esos archivos, el informe lo dice.
- **La confirmación cambia si cambian los bytes o aparece un bloqueo.** Medir después un archivo de antes no obliga a confirmar de nuevo. Una tarjeta que ya esperaba cuando se desplegó este cambio sigue valiendo si lo que mostraba no cambió.
- **Medir espera, así que va después de guardar todo lo de la versión nueva**, incluidos los datos del archivo terminado. Nadie puede aprobar los datos de un archivo y enviar otro.
- **Solo se ve en «Detalles avanzados» de la pieza, y con el agente `critico` encendido.** Lo pidió la persona en la revisión de #328: nada de avisos largos ni técnicos, y nada visible de lo apagado. La evidencia se sigue guardando con él apagado. Fuera de ahí solo se dice, en una frase, que un archivo impide confirmar y qué hacer. Los avisos de límites de red también van en «Detalles avanzados».

## Descartado

- **Usar los eventos de la ejecución como evidencia**: caducan. Solo sirven en el momento de la captura.
- **Guardar las capturas**: ocuparían espacio y dejarían enlaces rotos al limpiar. Basta con qué instante era y de qué composición.
- **Decodificar el video entero al medirlo**: tarda en cada versión. La revisión dice que no mira cada momento del video.
