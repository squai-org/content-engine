# El PDF de LinkedIn se hace antes de confirmar y se aprueba por sus bytes

Un carrusel sale en LinkedIn como PDF, y el adaptador lo armaba al subirlo. Lo aprobado eran las láminas, no el archivo que recibía la red: un cambio en cómo se arma entre la confirmación y el envío, o entre el envío y su reintento, mandaba otro.

## Decisión

- **El PDF se hace al mirar la salida**, en local y sin llamar a la red. Se guarda en la carpeta de la pieza como `documento-<sha256>.pdf`. Las mismas láminas reutilizan el que ya existe, aunque haya cambiado cómo se arma.
- **Aprobar lo fija** en `publications.document`, junto a `assets`. El envío y el reintento leen ese archivo y comprueban su huella. Si falta o cambió, el destino falla y se confirma de nuevo; no se arma otro en silencio.
- **La huella de la salida (`seen`) incluye el PDF.** Las tarjetas que ya esperaban se reconocen por la huella que tenían, igual que en [0295](0295-evidencia-por-bytes.md).
- **Una sola comprobación por destino** (`capabilities.ts`): formato, láminas, archivos, PDF, texto y permiso para el primer comentario. La usan la vista previa, la confirmación y el reintento. Si la red no informó sus permisos, se dice «sin comprobar» y no bloquea.

## Consecuencias

- Instagram sigue recibiendo las imágenes originales.
- Lo programado antes de este cambio no tiene PDF fijado: se hace al enviarlo y queda fijado para sus reintentos.
- Los PDF de láminas que ya no salen se borran al hacer otro. Los aprobados se conservan con la pieza.
