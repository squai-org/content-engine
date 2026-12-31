# Una sola acción del chat cambia cualquier archivo

Estado: aceptado (2026-12-26)

## Contexto

El chat solo podía cambiar la marca, con una lista cerrada de documentos y aspectos y un tope de 6 cambios de 2.000 caracteres. Lo demás se editaba en Mantenimiento, que se retira en [#230](https://github.com/squai-org/content-engine/issues/230). Una herramienta por tipo de archivo obligaría a desplegar cada vez que aparece uno ([#248](https://github.com/squai-org/content-engine/issues/248)).

## Decisión

- **Una acción, `archivo`, y una herramienta, `proponer_cambio`.** Nombra el archivo con el id que devuelven `buscar` y `abrir`, y lleva el fragmento de antes y el nuevo, o el número de la versión a la que vuelve. Un tipo nuevo en `KINDS` se encuentra, se abre, se cambia y se restaura sin tocar nada más, salvo que rija de otra forma: las notas de la memoria se borran y valen también para las piezas en curso ([ADR 0011](0011-memoria-por-perfil.md)).
- **El perfil del hilo decide qué se alcanza.** El archivo se resuelve en ese perfil y en lo General ([ADR 0007](0007-aislamiento-por-perfil.md)); el de otro perfil no se puede nombrar. Un archivo General no puede citar un recurso que solo tiene un perfil.
- **La persona ve a quién afecta antes de confirmar.** Lo dice el servidor, no el agente.
- **Se comprueba al proponer y otra vez al confirmar.** Un archivo vacío, un agente que Claude Code no cargaría, un bloque de valores mal formado, una plantilla sin tamaño ni formatos o un manifiesto con algo que se omitiría sin avisar se rechazan con su motivo. Si son varios archivos, cambian todos o ninguno.
- **Por chat no se dan permisos.** Del encabezado de un agente cambian la descripción, el modelo, el esfuerzo, los turnos y las skills; del de una skill, la descripción. Cualquier otra diferencia se rechaza, también al restaurar.
- **Un cambio en un archivo General fija los insumos de las piezas en marcha de todos los perfiles.** Una pieza con insumos usa también las instrucciones del agente que quedaron en ellos y las skills Generales que precarga, que van en las instrucciones en vez de leerse del disco. El modelo, los topes y las herramientas son de la ejecución y se leen siempre del archivo vigente: subir un tope sirve para una pieza que se quedó a medias, y la tarjeta lo dice.

## Alternativas

- **Una herramienta por tipo de archivo.** Cada una repetiría la confirmación, la versión y la restauración.
- **Que el agente escriba el archivo.** La persona confirmaría sin ver qué cambia y el servidor no podría comprobarlo antes.

## Consecuencias

- Crear un agente o una skill no se hace con esta acción: es de [#214](https://github.com/squai-org/content-engine/issues/214) y [#212](https://github.com/squai-org/content-engine/issues/212). Borrar un archivo, tampoco, salvo una nota de la memoria ([ADR 0011](0011-memoria-por-perfil.md)) o un componente propio del perfil, que se retira y se recupera desde su historial ([#211](https://github.com/squai-org/content-engine/issues/211)). Retirarlo en la Biblioteca deja el mismo historial. Si hay un General con su nombre, al retirar el propio vuelve a regir el General; lo retirado se busca, se abre y se restaura con el id `retirado:componentes/<nombre>.html`, que apunta al historial del perfil y no toca el General. Desde un perfil no se retira un componente General. La tarjeta de un componente muestra su vista previa aislada, origen, alcance y versión en lugar de su código. Los sonidos y los recursos que ya están en la Biblioteca se siguen gestionando ahí: por chat solo se guarda uno nuevo.
- Si un cambio deja al coordinador sin poder responder, el chat no sirve para deshacerlo. Mientras exista, se restaura en Mantenimiento; [#230](https://github.com/squai-org/content-engine/issues/230) necesita otra salida antes de retirarlo.
- Las propuestas de marca que quedaron por confirmar en la versión anterior caducan: se piden otra vez.
