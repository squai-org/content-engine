# Una pieza sale una sola vez en el hilo, con su estado de ahora

Estado: aceptado (2026-12-30)

Amplía el [ADR 0014](0014-preproduccion-aprobada-en-el-hilo.md) y lleva a producir y ajustar lo que el [ADR 0016](0016-archivo-terminado-como-pieza.md) hizo con publicar.

## Contexto

Con el ajuste de un video en curso, el hilo mostraba dos tarjetas de la misma pieza: «Ajustar «Año nuevo»: Confirmada» y «Año nuevo: Listo». Desde [#223](https://github.com/squai-org/content-engine/issues/223), la tarjeta de preproducción daba por listo cualquier video con una versión, sin mirar si trabajaba. Además, un ajuste a una pieza sin aprobación anotada se tomaba por una preproducción. [#231](https://github.com/squai-org/content-engine/issues/231) solo juntó las tarjetas de una publicación.

## Decisión

- **Lo que puso a trabajar una pieza es una sola tarjeta por hilo**, donde se habló de ella por última vez: producirla, ajustarla, darle voz o grabación, volver a otra versión.
- **Un video que espera algo de la persona, que falló o que se está escribiendo conserva su tarjeta de preproducción.** Es la única que lo aprueba, recibe el material o lo reintenta.
- **Lo que falta confirmar va aparte.** Pide una decisión y no dice cómo va la pieza.
- **Listo quiere decir que nadie trabaja en el video.** Si se está ajustando, está en curso; si el ajuste falló, lo dice y se puede reintentar.
- **Una pieza con versiones ya no se preproduce**, tenga o no su aprobación anotada. La pierde, por ejemplo, si falló y volvió a idea.
- **La tarjeta es la misma mientras cambia de estado.** Se actualiza, no se quita para poner otra, y el foco se queda en ella (`components/Marco.tsx`).

## Alternativas

- **Corregir solo el estado.** Quedan dos tarjetas en curso de la misma pieza.
- **Dejar siempre la tarjeta de preproducción.** No dice qué se pidió ni lo que no se pudo cumplir.

## Consecuencias

- Los avisos de un ajuste dejan de verse en el hilo cuando se pide otro. Siguen en el historial de la pieza.
- Una acción nueva que pone a trabajar una pieza se junta sola, con `tracksPiece`.
