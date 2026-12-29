# Montaje de YouTube en el hilo

El [ADR 0005](0005-video-con-composicion-nativa.md) conserva la composición nativa de video. Para material largo ya grabado se añade una etapa anterior a esa composición. El [recorrido editorial](../edicion-youtube.md) explica qué decide el productor y cómo se revisa.

## Decisión

Cada edición vive en una conversación y tiene dos aprobaciones. La primera fija la lista de cortes desde los adjuntos autorizados. La segunda fija el corte que se vio en baja resolución y habilita la composición. Las confirmaciones de una revisión anterior caducan cuando el mismo hilo encarga un guion nuevo. El coordinador puede encargar la edición y retomar una aclaración. Ninguna herramienta le permite confirmar.

El servidor comprueba el perfil, la pertenencia al hilo, el uso de los adjuntos y la existencia de cada intervalo de imagen y sonido. El guion puede ser un adjunto de texto. Los originales se conservan. Las copias de trabajo se reconstruyen desde los mismos intervalos. El corte puede cambiar de cámara conservando el reloj de los micrófonos. La segunda vista de un tramo se prepara por separado para la composición.

El productor recibe la skill de edición, el contexto del perfil, la transcripción local con tiempos, las posibles coincidencias de voz, el guion y la edición previa si existe. El montaje conserva las instrucciones recibidas, los componentes y las claves versionadas de Biblioteca elegidas. Los recursos comunes y las herramientas siguen siendo los disponibles en la instalación. El montaje no constituye un destino publicable. Tampoco modifica los formatos o perfiles existentes.

## Límites y recuperación

El carril de producción admite un trabajo pesado a la vez. Las tareas habituales listas tienen prioridad frente a YouTube. El montaje comprueba si hay otras piezas esperando entre transcripciones, cortes, planos de apoyo y tramos de render. Una operación en curso termina antes de ceder el turno. Los 60 segundos de cada tramo corresponden a tiempo de video. El tiempo real de proceso puede ser mayor. El chat y la publicación mantienen su programación independiente.

Whisper usa el modelo y el idioma de la instalación. Las transcripciones se guardan por guion, perfil, archivo y configuración. FFmpeg procesa los cortes secuencialmente. El agente decide la resolución y la frecuencia. El servidor valida los límites técnicos de codificación y exige conservar la proporción en la previa.

HyperFrames trabaja sin red, con un único proceso de captura para este flujo. La versión instalada admite render parcial de video SDR a 24, 25, 30 y 60 fps. En estas frecuencias el servidor guarda cada minuto completado y cede el carril entre tramos. El reintento reutiliza la composición entregada y los tramos terminados. Las demás frecuencias se procesan en una sola operación. El audio sale del montaje aprobado, con la normalización que haya elegido el productor. FFmpeg conserva esa pista al unir la imagen final. No hay búsqueda de música ni servicios adicionales.

Los avances viven en `montajes/trabajo/<encargo>`, fuera de la caché de arranque. Un reinicio puede repetir el tramo incompleto. Si el productor ya entregó una composición válida y quedó guardada, el render continúa sin pedírsela otra vez. Al terminar se liberan los temporales. Al arrancar y a diario se eliminan los temporales inactivos de más de tres días, salvo los de encargos pendientes y sus guiones.

La cuota de esos temporales se controla al inicio, al final y periódicamente durante el trabajo. `YOUTUBE_TEMP_MAX_BYTES` permite fijarla en bytes. Por defecto equivale a diez veces el límite por video. Se reserva además ese mismo lote de espacio libre para otros flujos. Es un control por muestreo y puede haber exceso transitorio. Si una tarea supera la cuota se liberan sus temporales y un reintento puede requerir repetir la composición. La cuota no incluye los adjuntos ni los MP4 entregados, que permanecen en el hilo.

## Reversión

Revertir la actualización 268 restaura la skill y el manifiesto. El archivo general del coordinador se conserva. La herramienta y la guía de YouTube solo se ofrecen durante pedidos de edición para ese canal y sus correcciones. Para quitar los trabajadores hay que volver al servidor anterior después de dejar terminar o detener los montajes en curso. La reversión no borra las grabaciones.
