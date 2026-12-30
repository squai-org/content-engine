# El reel tiene sus propios márgenes, y se comprueban sobre el MP4

Estado: aceptado (2026-12-30)

## Contexto

Un motion salió con ilustraciones bajo el texto y los botones de Instagram, y personajes cortados por el borde. La actualización 131 había dejado un solo margen para Reels y Stories, el de una story: 340 px abajo. En un reel la red tapa más, porque ahí van la cuenta, el texto y la música. Además, quien compone recibía los márgenes solo como texto de la marca, sin la columna de botones, y nadie miraba el video terminado con ellos encima.

## Decisión

- **El reel tiene `zona_segura.reel_arriba` y `zona_segura.reel_abajo`**: 270 y 672 px, el 14 % y el 35 % que pide la guía de anuncios de Meta. Una story conserva los suyos y los lados son los mismos. Se cambian en `sistema-de-video.md`.
- **El encargo de cualquier video lleva los márgenes en números**, con la columna de botones. Valen también al ajustar una versión que no los cumplía.
- **El productor mira el MP4 con lo tapado en sombra.** Si algo importante queda ahí o cortado, tiene otro turno. Si sigue igual, el video se entrega y el hilo lo avisa.

## Alternativas

- **Medir los elementos en el navegador.** No distingue un personaje de una mancha de fondo que puede cortarse.
- **Detener la entrega.** Un margen discutible dejaría la pieza en error.

## Consecuencias

- Meta no publica los márgenes de un reel sin pauta. Los de anuncios son los más estrictos: sobra espacio abajo si el texto del reel es corto.
- LinkedIn usa los mismos márgenes que Instagram, porque sale el mismo archivo.
- Cada video tiene una consulta más al productor, y otro turno si algo queda fuera.
