# El trabajo de una pieza se abre desde donde se la ve

Estado: aceptado (2026-12-31)

Amplía los ADR [0031](0031-composicion-en-tres-paneles.md), [0036](0036-la-pieza-entera-en-el-centro.md) y [0355](0355-el-informe-de-cada-version.md).

## Contexto

El hilo de quien hace una pieza ya existía en Producción, pero solo se llegaba a él mientras trabajaba o desde «Terminadas hoy». Terminado, la tarjeta del chat y la pieza no llevaban a ninguna parte. Dentro no se leía qué se le pidió, quién lo pidió ni qué contó al entregar. Y en el teléfono «Volver» llevaba a la lista aunque se hubiera llegado desde el chat.

## Decisión

- **Un enlace, «Ver trabajo»**, en la tarjeta del hilo, en la pieza y en la fila de Producción que espera a la persona. Los tres abren el mismo hilo. No hay una vista nueva.
- **El hilo cuenta el encargo completo:** lo que se pidió, el mensaje del chat donde se encargó, los pasos, los subagentes y el informe. De las versiones anteriores, lo pedido y su informe se abren ahí mismo.
- **Lo que hizo se ve con el mismo bloque del chat** ([0023](0023-trabajo-de-la-ia-y-respuesta.md)): en vivo mientras trabaja y cerrado en una línea al terminar, que dice si tuvo ayuda. Un subagente es una línea más de esa lista. Por dentro se ve igual.
- **De un texto largo se ve el principio**, y el resto se abre en su sitio: lo que se pidió, el informe y con qué volvió un subagente.
- **El subagente abierto queda en la URL**, así que el botón de atrás del teléfono vuelve al productor.
- **Lo que se pidió y los informes no dependen de la ejecución.** Siguen cuando la pieza se limpia o la ejecución se borra (ADR 0355).
- **«Volver» lleva a donde se abrió.** Si Producción estaba a la vista, a su lista. Si no, a la tarjeta o a la pieza.
- **Ejecuciones, en Servidor, sigue siendo el registro técnico.**

## Alternativas descartadas

- **Un botón.** Ver cómo se hizo nunca es lo que hay que decidir en la tarjeta.
- **El informe en «Detalles avanzados» de la pieza.** Separa lo que se pidió, quién ayudó y lo que se hizo.

## Consecuencias

- Al recargar la página dentro de un trabajo, «Volver» sigue llevando a donde se abrió. En una pestaña nueva lleva a la lista.
- De los informes de antes del ADR 0355 no se sabe qué se pidió.
