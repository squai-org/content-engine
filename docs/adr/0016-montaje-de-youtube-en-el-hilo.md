# Montaje de YouTube en el hilo

El [ADR 0005](0005-video-con-composicion-nativa.md) conserva la composición nativa de video. Para material largo ya grabado se añade una etapa anterior a esa composición. El [recorrido editorial](../edicion-youtube.md) explica qué decide el productor y cómo se revisa.

## Decisión

Cada edición vive en una conversación y tiene dos aprobaciones. La primera fija la lista de cortes desde los adjuntos autorizados. La segunda fija el corte que se vio en baja resolución y habilita la composición. Las confirmaciones de una revisión anterior caducan cuando el mismo hilo encarga un guion nuevo. El coordinador puede encargar la edición y retomar una aclaración. Ninguna herramienta le permite confirmar.

El servidor comprueba el perfil, la pertenencia al hilo, el uso de los adjuntos y la existencia de cada intervalo de imagen y sonido. El guion puede ser un adjunto de texto. Los originales se conservan. Las copias de trabajo se reconstruyen desde los mismos intervalos. El corte puede cambiar de cámara conservando el reloj de los micrófonos. La segunda vista de un tramo se prepara por separado para la composición.

El productor recibe la skill de edición, el contexto del perfil, la transcripción local con tiempos, las posibles coincidencias de voz, el guion y la edición previa si existe. El montaje conserva las instrucciones recibidas, los componentes y las claves versionadas de Biblioteca elegidas. Los recursos comunes y las herramientas siguen siendo los disponibles en la instalación. El montaje no constituye un destino publicable. Tampoco modifica los formatos o perfiles existentes.

## Límites y recuperación

El carril de producción admite un trabajo pesado a la vez. Whisper usa el modelo y el idioma de la instalación. Las transcripciones se guardan por perfil, archivo y configuración. FFmpeg procesa los cortes secuencialmente. El agente decide la resolución y la frecuencia. El servidor valida los límites técnicos de codificación y exige conservar la proporción en la previa.

HyperFrames trabaja sin red, con un único proceso de captura para este flujo. La versión instalada admite render parcial de video SDR a 24, 25, 30 y 60 fps. En estas frecuencias el servidor guarda cada minuto completado y cede el carril entre tramos. El reintento reutiliza la composición entregada y los tramos terminados. Las demás frecuencias se procesan en una sola operación. El audio sale del montaje aprobado, con la normalización que haya elegido el productor. FFmpeg conserva esa pista al unir la imagen final. No hay búsqueda de música ni servicios adicionales.

Los límites de tiempo del agente y de la cola se mantienen. Un original que exceda la capacidad local de transcripción o un montaje que agote tiempo o disco puede fallar. Los MP4 terminados se sirven con sesión y lectura por intervalos. El flujo conserva las versiones del hilo y no establece una retención automática de entregas.

## Reversión

Revertir la actualización 268 restaura la skill, el manifiesto y las instrucciones anteriores. Para quitar las herramientas y los trabajadores hay que volver al servidor anterior después de dejar terminar o detener los montajes en curso. La reversión no borra las grabaciones.
