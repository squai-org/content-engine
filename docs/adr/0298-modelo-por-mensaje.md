# El modelo se elige para un mensaje, de una lista comprobada

Estado: aceptado (2026-12-31)

Amplía el [ADR 0020](0020-contexto-del-hilo-y-seguimiento.md).

## Contexto

El modelo y el esfuerzo del coordinador salían siempre de su archivo. Para probar otro en una pregunta había que cambiarlo para todos los perfiles. Además, Claude Code acepta cualquier nombre de modelo, ajusta o ignora un esfuerzo que no admite y puede pasar a otro modelo por su cuenta.

## Decisión

- **La elección es del mensaje.** Se guarda con él y la usan sus reintentos, también tras un reinicio. El siguiente mensaje vuelve al modelo del archivo del coordinador. No cambia otros hilos, encargos ni especialistas.
- **La lista está en el código y vale para una sola versión de Claude Code**, la de `deploy/claude-code.version`. Con otra versión no se ofrece ninguno y rige el predeterminado. El chat envía un modelo y un esfuerzo de la lista; cualquier otro dato se rechaza.
- **Se valida antes de enviar**, al recibir el mensaje y otra vez al responderlo. A un modelo que no recibe imágenes o PDF no le llegan por el mensaje, por el hilo reconstruido ni por una herramienta.
- **Con un modelo elegido no se acepta otro.** Se apagan los cambios automáticos de Claude Code y, si aun así informa otro, se corta el proceso, no se usa su respuesta y su sesión se descarta. Sin elección, un cambio no corta la respuesta: se guarda, y la sesión tampoco se retoma.
- **La sesión se retoma solo con el mismo adaptador, versión, modelo, esfuerzo y herramientas.** Si algo cambia se rehace desde el hilo guardado, aunque Claude Code permita retomar con otro modelo. Un mensaje que falla o se detiene sin haber entrado en la sesión guardada la descarta: retomarla lo perdería.
- **Se guardan lo pedido y lo efectivo.** Si Claude no informa el modelo, el efectivo queda vacío. Es un registro: el chat solo muestra el selector.

## Alternativas descartadas

- **Fijar el modelo en el hilo:** una prueba quedaría rigiendo sin que nadie lo recuerde.
- **Preguntar la lista al proveedor:** diría qué existe, no qué se comprobó con esta versión.
- **Ofrecer Fable:** sin nadie en la consola, Claude Code puede cobrarlo aparte del plan sin preguntar.

## Consecuencias

- Al cambiar de versión de Claude Code hay que repasar `claude-models.ts`; `npm run comprobar-claude` avisa si un alias lleva a otro modelo.
- Detectar otro modelo después de enviar no prueba que ese proveedor no recibiera el pedido.
- Las sesiones guardadas antes de este cambio se rehacen una vez.
