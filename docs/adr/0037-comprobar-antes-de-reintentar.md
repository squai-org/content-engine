# Un envío sin respuesta se comprueba en la red antes de repetirlo

Estado: aceptado (2026-12-31)

Amplía los ADR [0016](0016-archivo-terminado-como-pieza.md) y [0036](0036-la-pieza-entera-en-el-centro.md). Pedido en [#228](https://github.com/squai-org/content-engine/issues/228).

## Contexto

Si la red se cortaba después de pedirle que publicara, o el servidor se reiniciaba a mitad del envío, el destino quedaba con error como si no hubiera salido. Reintentarlo, o volver a aprobar la pieza, podía publicarla dos veces. El hilo no decía cómo iba cada destino, y reconectar una cuenta sacaba a la persona de la pieza.

## Decisión

- **Un estado más, por comprobar.** Justo antes de la llamada que publica se guarda a qué cuenta y con qué referencia se pidió. Si después no llega la respuesta, no es un error: no se reintenta, no se quita y aprobar otra vez no lo repite.
- **Lo dice la red.** El programador le pregunta, cada vez más espaciado durante dos horas, y la persona puede pedirlo en el momento. Instagram dice si el contenedor se publicó; una página de LinkedIn se busca entre sus publicaciones por el archivo o el texto. Que no aparezca solo cuenta a los dos minutos: una petición cortada todavía puede terminar.
- **Si la red no lo deja ver, lo dice la persona.** Pasa con los perfiles personales de LinkedIn, que no dan permiso para leer sus publicaciones, y cuando ya se preguntó durante dos horas, cambió la cuenta o sigue desconectada pasado ese tiempo. Tampoco se le pregunta antes de los dos minutos. La app no lo adivina.
- **Un solo dato para el hilo y el detalle.** El servidor calcula de cada destino su estado, su enlace, el motivo y lo único que se puede hacer: reintentar, comprobar, reconectar, programar o indicar si salió. La tarjeta ofrece un paso a la vez.
- **Un destino que no salió no deja encerrados a los demás.** La pieza queda con error, y los que esperaban su cuenta o su turno se pueden reintentar por su lado.
- **Reconectar vuelve a la pieza y renueva la misma cuenta.** Lo pendiente se aprobó para ella. Si se autoriza otra, no se cambia nada y la pieza dice por qué.

## Alternativas

- **Reintentar y confiar en que la red rechace la copia.** Ninguna de las dos documenta que lo haga.
- **Marcar como error y pedirle a la persona que revise.** Era lo que había tras un reinicio, y nada impedía reintentar sin mirar.
- **Escribirle al agente para que lo resuelva.** Es un dato de la red, no un criterio: se comprueba en código.

## Consecuencias

- Una red nueva tiene que decir cuándo pide publicar (`sending`) y cómo se averigua si salió (`find`), o responder que no se puede saber.
- Una publicación que la persona da por salida queda sin enlace y no entra en las métricas.
- Un envío vencido hace más de 24 horas ya no se reintenta: se programa otra vez.
