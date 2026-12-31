# Una investigación con lista de fuentes avanza por pasos guardados

Estado: aceptado (2026-12-31)

Amplía los [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md) y [0019](0019-montaje-de-youtube-en-el-hilo.md). Pedido en [#293](https://github.com/squai-org/content-engine/issues/293).

## Contexto

Una investigación era una sola llamada a Claude. Si se cortaba, se perdía lo leído y se volvía a gastar. Quien la pidió tampoco sabía qué fuentes faltaban.

## Decisión

- **Solo con una lista explícita.** El coordinador entrega en `fuentes` los enlaces que envió la persona o que ya son fuente en el hilo, hasta diez. Sin lista, la investigación sigue como antes.
- **Lee el servidor, no el agente.** Usa el mismo lector de `abrir_enlace`, con sus defensas. Leer no gasta en Claude, y una página no puede llevar a otra.
- **Un paso por turno.** Cada lectura se guarda y cede el carril, como el montaje. Al final hay una sola respuesta del planner, sin web, con lo guardado y las herramientas de consulta del perfil.
- **Solo confirma el intento vigente.** Cada paso reserva un intento ligado a su ejecución. Uno detenido o reemplazado ya no guarda nada, pero lo que gastó se anota.
- **El saldo es del encargo.** Son dos ejecuciones completas del agente que lo atiende, en costo y en tiempo, y un paso por fuente, uno para responder y tres repeticiones. Se fija al crearlo y retomarlo no lo renueva. Cada llamada recibe como tope lo que queda.
- **Si no se sabe cuánto gastó una llamada, cuenta lo reservado.** Si el servidor se corta mientras se responde, la investigación se detiene y la persona decide si sigue.
- **Antes de cada paso se comprueba que el enlace siga autorizado.** Un mensaje que trata de algo retirado ([ADR 0041](0041-registro-del-hilo.md)) ya no autoriza los suyos, y lo leído de ellos no se usa.
- **Una aclaración abre otra revisión** con la misma lista y conserva lo leído.

## Consecuencias

- De cada página se guardan hasta 24.000 caracteres, y el panel dice cuándo quedó en parte.
- Un PDF o una página que se arma en el navegador queda como inaccesible, con su motivo.
- El costo es la estimación de Claude Code y puede pasarse en la última llamada. El panel lo dice y no lo presenta como una factura.
- Las tablas son nuevas. La versión anterior de la app las ignora; si toma una investigación a medias, la hace completa con su recorrido anterior.
