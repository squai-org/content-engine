# La plantilla es un punto de partida y el texto y la composición se corrigen por separado

Estado: aceptado (2026-12-26)

Amplía el [ADR 0009](0009-laminas-compuestas-en-carpeta.md).

## Contexto

El ADR 0009 dejó al productor componer las láminas en la carpeta de la pieza, pero la preproducción seguía pidiendo una plantilla y sus campos: qué diseño, qué foto, de qué lado va el texto. Un formato sin plantilla no se producía y el planner no lo proponía. Una corrección podía cambiar el mensaje cuando la persona solo pedía otro fondo ([#219](https://github.com/squai-org/content-engine/issues/219)).

## Decisión

- **La propuesta son los textos.** Los campos de cada lámina sirven para que la persona lea y apruebe, y pueden ir vacíos. La plantilla, la foto y la disposición se deciden al componer.
- **Ningún formato depende de una plantilla.** Quien compone recibe todas las del formato y decide si alguna le sirve. Sin plantillas parte de la marca, la estrategia y los recursos.
- **Cada pieza tiene su copia.** Lo que se cambia en ella no llega a la plantilla ni a otra pieza. Convertir un diseño en plantilla es otra acción ([#221](https://github.com/squai-org/content-engine/issues/221)).
- **La medida la dice la composición**, en la primera lámina. El servidor solo rechaza la que no se puede dibujar o la que Instagram no acepta en un post o un carrusel (de 4:5 a 1.91:1). Una story mide siempre lo que su pantalla.
- **Texto o composición.** Al corregir, el productor dice en `cambia` qué le pidieron. Si es la composición, el servidor conserva los textos que ya tenía y comprueba que sigan a la vista. Si es el texto, el encargo pide conservar la composición: no hay una comprobación técnica de cuánto diseño puede moverse para que quepa otra frase.
- **Lo que no se pudo se dice.** El productor entrega lo demás y cuenta en `no_se_pudo` qué falta, por qué y qué otra salida hay. Queda en el historial de la pieza y en la tarjeta del hilo que la pidió.
- **Desde el hilo se vuelve a una versión de lo que se ve.** La versión elegida se dibuja otra vez con sus insumos, sin Claude, y queda como versión nueva.

## Alternativas

- **Comparar el HTML para impedir que un cambio de texto toque el diseño.** Una frase más larga obliga a mover algo, y el servidor no puede distinguir eso de un rediseño.
- **Que la persona elija en la pantalla si cambia el texto o la composición.** Ya lo dice con sus palabras al pedirlo.

## Consecuencias

- Al aprobar la preproducción de un post con foto la persona ya no ve la foto elegida: la ve en la primera versión.
- Las piezas de antes siguen como estaban. Una aprobada con su foto de Pexels se compone con esa foto, y sus versiones se reproducen con su plantilla.
- El resaltado obligatorio del título en los posts con foto deja de comprobarse. Lo que diga el sistema de diseño lo lee el productor como cualquier otra regla de la marca.
- La cantidad de láminas y los emojis siguen en el código hasta [#247](https://github.com/squai-org/content-engine/issues/247).
- Una story se planifica aunque el perfil no tenga una plantilla de story. La actualización 219 del workspace quita esa regla de la estrategia de cada perfil y de `estrategia-parrilla` si está como se entregó. Si alguien cambió la frase no la toca, y se corrige desde el chat.
