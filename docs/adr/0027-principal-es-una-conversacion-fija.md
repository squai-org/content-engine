# Principal es una conversación fija por perfil

Estado: aceptado (2026-12-30)

Completa el [ADR 0026](0026-el-trabajo-junto-al-chat.md): el trabajo se sigue a la derecha, y el coordinador está siempre en el mismo sitio.

## Contexto

Principal tenía la caja del chat, los pendientes y la lista de conversaciones, pero escribir ahí abría una conversación nueva y la app se iba a ella ([#194](https://github.com/squai-org/content-engine/issues/194): «Un coordinador mínimo atiende el chat principal»). Cada pedido quedaba en un hilo distinto, y para seguir uno había que buscarlo.

## Decisión

- **Cada perfil tiene una conversación fija**, que se abre en Principal y no termina. Su id sale del perfil (`principal-<perfil>`), así que existe sin crearla: hasta el primer mensaje se lee vacía y no se guarda nada.
- **Los pendientes pasan al panel**, como «Te esperan». En Principal el panel también se abre solo si hay alguno. Cerrado o en el teléfono, el botón dice cuántos son.
- **Las demás conversaciones van en el menú**, con «Nuevo chat» para separar un tema. Las que ya había se conservan. En el teléfono, donde el menú es una fila de íconos, se abren con «Conversaciones» en la cabecera.
- **Un hilo se abre por el final.** Llegan sus últimos 60 mensajes y los anteriores se piden. Solo se arman las tarjetas de lo que se ve.

## Alternativas

- **Convertir la última conversación en la fija.** Mezclaría lo que la persona separó a propósito.
- **Una columna que marque cuál es la fija.** Obliga a crearla con el perfil y a migrar los que ya existen.
- **Dejar los pendientes en el centro.** Ocupan el lugar de la conversación.

## Consecuencias

- El contexto de un hilo largo ya estaba acotado: el servidor relee hasta 40.000 caracteres y rehace la sesión cuando seguir en ella cuesta más ([ADR 0020](0020-contexto-del-hilo-y-seguimiento.md)). Lo que quede fuera se busca en las piezas y en la memoria del perfil.
- Un enlace a la conversación fija abre Principal.
- Desde un pendiente ya no se cita con un botón. Se cita con `@` o con «Pedir un cambio» en el visor.
