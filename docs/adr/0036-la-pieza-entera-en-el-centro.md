# La pieza se trabaja entera en el centro, sin ventana

Estado: aceptado (2026-12-31)

Reemplaza del ADR [0031](0031-composicion-en-tres-paneles.md) que editar una pieza por completo siga siendo su ventana, el nombre Tareas y el aro de estado. Lo demás sigue igual.

## Contexto

Una pieza se veía en dos sitios. En el centro, un detalle con poco más que la vista previa; en una ventana encima de la app, todo lo que se podía cambiar. Cada uno decía el estado y ofrecía acciones por su cuenta. En la lista de la derecha no se sabía de qué tipo era cada cosa, y un aro igual para lo que corre y lo que espera parecía una carga detenida.

## Decisión

- **Un solo detalle.** Todo lo de la ventana está en el centro, y la ventana no existe. Desde el chat, Producción, Calendario, Revisión, Servidor o un enlace se abre el mismo, y al cerrarlo se vuelve a la vista de la que se vino. La pieza de otro perfil se abre en el suyo.
- **La pieza primero.** Ocupa el centro, con sus datos al lado, y se puede ampliar sola. Antes de hacerse, su lugar es el del guion, que se corrige ahí. Mientras hay una pieza abierta, el menú va en íconos si no cabe todo.
- **Lo que se decide está a la vista; lo que se consulta, en «Detalles avanzados»**, cerrado: contenido, mensaje y formato, material opcional, reglas, sonidos, origen, ejecuciones e historial.
- **El menú solo lista lo que se puede hacer** con la pieza como está. Los registros de una ejecución no se abren desde la pieza.
- **Un cambio se pide y se confirma al lado.** El chat de la pieza se abre a la derecha con la lámina, el instante o la versión del texto que se mira, y ahí mismo sale la tarjeta para confirmarlo.
- **Un dato se guarda al salir de su campo**, sin botón. Una acción espera a que lo escrito quede guardado. El texto de un canal se guarda como versión de la persona, y reemplazar la pieza con un archivo propio también es una versión.
- **La lista de la derecha se llama Producción.** Cada fila dice el tipo, las redes y la fecha, y va en el grupo de su estado, con su ícono. Solo gira lo que está corriendo.

El UI Kit limita a una línea el título de una fila y no define la miniatura en ella, los grupos con ícono ni un acordeón dentro de otro: se aprobaron con el mockup de esta composición. El resto son sus componentes, tokens e íconos.

## Alternativas

- **Dejar la ventana para lo que se usa poco.** Seguiría habiendo dos sitios que mantener y que decir en qué estado está la pieza.
- **Un botón Guardar en el detalle.** La ventana lo tenía, y cerrar sin tocarlo perdía lo escrito.

## Consecuencias

- Un dato nuevo de la pieza va en `Visor.tsx` si se decide con él, o en `PiezaAvanzado.tsx` si solo se consulta.
- El pilar, el servicio, la etapa, el CTA, el gancho y la situación ya no se editan desde la pieza. Los guardados siguen en la base (#236).
- Las conversaciones y las inscripciones ya no se anotan a mano. Las guardadas se conservan.
