# Una skill instalada guarda versiones enteras y se cambia de una vez

Estado: aceptado (2026-12-31)

Amplía los ADR [0035](0035-instalar-skills-desde-el-chat.md) y [0008](0008-cambios-de-archivos-por-chat.md). Pedido en [#213](https://github.com/squai-org/content-engine/issues/213).

## Contexto

Una skill instalada desde el chat no se podía actualizar ni quitar. El historial de archivos solo guarda el texto de su SKILL.md: volver a uno anterior lo dejaba con las referencias de ahora. Y varios agentes la leen mientras trabajan, así que cambiarla archivo por archivo podía darles mitad de cada una.

## Decisión

- **La versión es la skill entera.** Instalar, actualizar, cambiar el texto en la app, desactivar, activar y volver a una anterior dejan una versión con todos sus archivos, su origen y su revisión (la huella de lo que trae). Volver a una crea otra igual, como en los demás archivos.
- **Una sola acción, `cambio-de-skill`.** Todas terminan igual: la skill queda con otros archivos o sin ninguno. La tarjeta es la de instalar: dice a quién alcanza, de qué versión a cuál, de dónde viene y qué cambia, y «Ver cambios» compara cada archivo en el centro. Si la skill cambió desde que se preparó, la propuesta caduca.
- **Actualizar es instalar otra vez.** Un paquete con el nombre de una instalada, aunque esté desactivada, prepara su actualización. También se puede volver a bajar del enlace con que se instaló, que la persona ya había enviado.
- **Se cambia de una vez.** La versión nueva se arma aparte y ocupa el lugar de la anterior al final. Si algo falla, vuelve la que estaba y la propuesta se puede confirmar otra vez. Si el servidor se corta a mitad, al arrancar la carpeta vuelve a ser la de la última versión guardada.
- **Rige desde el siguiente encargo.** Una instalada llega siempre en copia, también la General: quien ya empezó sigue leyendo la suya. Una pieza en curso o aprobada conserva la que tenía, aunque se desactive. El hilo que pudo leer otra versión empieza sesión nueva. Ningún agente lee el historial de las skills del disco.
- **Un cambio propio no es una actualización.** Cambiar su texto con `proponer_cambio` conserva el origen y queda como versión «cambiada». Una actualización no lo mezcla: avisa que no está en la nueva y en qué versión quedó.

## Alternativas

- **Guardar cada archivo con su propio historial.** Volver a una versión sería adivinar qué referencias iban con qué texto.
- **Mezclar los cambios propios con la actualización.** El servidor no puede saber si dos instrucciones se contradicen.
- **Desactivar una General solo en un perfil.** Haría falta una lista de excepciones por perfil. Hoy lo que es de todos cambia para todos y la tarjeta lo dice.

## Consecuencias

- Una instalada antes de este cambio cuenta como su primera versión.
- Se guardan tantas versiones como de los demás archivos (`VERSIONES_POR_ARCHIVO`), con un mínimo de dos.
- Quitarla en la Biblioteca también la desactiva: se recupera desde el chat.
- El historial de archivos de su SKILL.md se puede leer, pero no restaurar: se vuelve a una versión entera, desde el chat.
- Los archivos de apoyo de una pieza en curso los fija [#292](https://github.com/squai-org/content-engine/issues/292). Sin eso, la pieza conserva el SKILL.md que tenía, pero no las referencias que hayan cambiado.
- Quien lee skills con `abrir` lee la de ese momento: si cambia mientras trabaja, abre la nueva.
