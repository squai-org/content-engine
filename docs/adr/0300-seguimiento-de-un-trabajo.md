# El seguimiento de un trabajo se arma con lo que ya se registra

Estado: aceptado (2026-12-31)

Amplía el [ADR 0020](0020-contexto-del-hilo-y-seguimiento.md). Pedido en [#300](https://github.com/squai-org/content-engine/issues/300).

## Contexto

`agent_runs` ya decía cómo respondió cada agente, pero no en qué intento, ni qué ayudante hizo cada llamada, ni si faltaba el costo. Las ejecuciones se borran por cantidad y el seguimiento por fecha, así que uno puede quedar sin el otro.

## Decisión

- **Una tabla más, `job_attempts`.** Guarda de cada intento a qué trabajo pertenece, desde cuándo podía empezar, cuándo empezó y terminó, cómo cerró y cuántas respuestas pidió. Sobrevive a que se borre su ejecución.
- **Sin textos.** Un cierre es una de seis palabras, no el mensaje del error. El nombre de un ayudante lo escribe el modelo, y solo se guarda si parece un nombre.
- **Sin pantalla propia.** Son datos técnicos y no se le muestran a la persona en Producción. Se leen en `GET /api/profiles/:id/work/:work/trace`. Si algún día se muestran, van en los detalles avanzados de la pieza.
- **La ruta entrega una lista cerrada de campos.** Se arma en `work-trace.ts` y no lee los eventos de la ejecución.
- **Lo que no se sabe es `null`, nunca cero.** Pasa si Claude Code no informó su uso, si faltan respuestas de las que se pidieron o si el intento no quedó anotado. El total dice si está completo.
- **El gasto no se resta otra vez.** `agent_runs` ya guarda el incremento sobre lo que costaba la sesión al retomarla. Lo que gasta un subagente de Claude Code está en el total de quien lo abrió: se cuentan sus llamadas, sin sumarle un costo.
- **Un trabajo se ve desde el perfil de su pieza o de su encargo.** Desde otro perfil no existe.
- **Lo que hoy tiene la pieza va aparte de lo que se entregó.** Solo un encargo dice qué entregó. Las versiones, propuestas y publicaciones de la pieza no se le atribuyen a una ejecución.

## Consecuencias

- Seguir los intentos nunca detiene la cola: si no se puede escribir, queda en los registros y la ruta dice qué falta.
- De un intento cortado por un reinicio se sabe cuándo se notó, no cuándo se cortó, y por eso no dice cuánto trabajó.
- De las filas anteriores solo se conoce el intento si la ejecución tuvo uno. Las que tenían costo y salida en cero quedan como no informadas.
- La versión anterior de la app ignora la tabla y las columnas nuevas.
- El detalle técnico de una ejecución sigue en la conversación completa de la pieza, con sus eventos. El seguimiento no enlaza a esos cuerpos.
