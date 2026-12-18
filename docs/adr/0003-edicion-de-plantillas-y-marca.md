# Edición de plantillas y marca con un documento versionado por perfil

**Retirada el 18 de diciembre de 2026.** La conversión del HTML de producción a capas omitía scripts, gráficos y ajustes de diseño. Templates vuelve a trabajar sobre el HTML y CSS del perfil con vista previa e historial. Los borradores, las conversaciones y las versiones del editor visual permanecen en la base de datos como archivo. Se mantiene la selección de skills de video del ADR 0004.

El resto de este documento conserva la decisión original del [proyecto de edición y producción visual](https://github.com/squai-org/content-engine/issues/120).

## Contexto

Templates edita HTML/CSS y muestra una vista previa. Al editar una capa desde el lienzo y después desde el chat necesitamos conservar su identidad, su vínculo con la marca y el historial de ambos cambios. Reconstruir esos datos desde el HTML renderizado puede perder capas, campos y vínculos. El productor ya consume HTML y reglas del perfil.

## Decisión

Una plantilla visual tiene como original un documento JSON con versión de esquema. Incluye formatos, variantes y láminas, capas con identificadores estables, orden, geometría, campos dinámicos e instancias de componentes. Una propiedad puede tener valor local o referencia a la marca del perfil. Restaurar herencia elimina el valor local. La marca tiene su propio borrador y sus versiones. Las reglas de red se resuelven por separado.

El puerto de edición intercambia documentos, selección y operaciones sobre una revisión. Un adaptador de lienzo en el navegador traduce los gestos a operaciones. El adaptador de Claude usa la conexión del servidor y devuelve operaciones contra la misma revisión. Cada intervención se deshace como unidad. Si la revisión cambió mientras Claude respondía, se muestra el conflicto y se permite revisar el resultado sin sobrescribir cambios recientes. Los historiales de plantilla, marca y Skills conservan contextos separados.

La vista previa y la producción compilan el mismo documento a HTML/CSS con valores resueltos. La pestaña Código distingue la fuente estructurada, los bloques HTML propios y el HTML generado. Un bloque personalizado es una capa con límites editables y código propio aislado. El editor no promete reconstruir sus nodos internos como capas nativas. Validar y aislar entradas HTML y SVG tanto en vista previa como en producción.

El borrador se recupera al reabrir. Publicar versión cambia la versión activa para usos futuros. Restaurar crea una versión nueva. Para una producción se conservan el documento, marca, componentes, recursos y reglas resueltos, con referencias a versiones inmutables o copias suficientes para volver a renderizar. Separar esta conservación de la rotación del historial de edición.

## Consecuencias

- «Nuevo» abre el flujo visual para post y carrusel. Al abrir un post HTML por primera vez se crea un borrador visual independiente. La procedencia vincula la tarjeta con ese borrador en las aperturas siguientes.
- Un carrusel HTML puede ajustar texto y dibujar SVG en función del servicio, la posición y el número de láminas. Su fuente sigue siendo el HTML. Lienzo y Código editan el mismo borrador, separado del archivo activo. La vista previa ejecuta el diseño en un iframe aislado con los datos de muestra del productor. El lienzo identifica capas por su ubicación en el código y aplica cambios puntuales al original. Solo una publicación explícita cambia el archivo versionado. Se conserva también la fuente inicial al guardar el primer borrador. Las conversiones anteriores se mantienen aparte.
- Un manual HTML de Marca aporta texto y estilos al chat. El servidor extrae los datos sin navegador ni red y el turno no tiene herramientas. Aplicar la propuesta cambia el borrador con su procedencia. Publicar sigue siendo una decisión aparte.

- La biblioteca visual se puede sustituir sin cambiar el formato persistido ni los contratos del productor. Seleccionar adaptador mediante prueba de fidelidad de ida y vuelta con texto, grupos, SVG, herencia y bloque personalizado.
- Las plantillas HTML existentes siguen funcionando. La importación crea una copia y reporta elementos omitidos o tratados como bloque. Duplicar entre perfiles requiere revincular propiedades y recursos al destino y advertir los que falten.
- Las comprobaciones locales de campos, versiones y límites no invocan a Claude. Los ejemplos generativos requieren acción expresa.
- El [ADR 0001](https://github.com/squai-org/content-engine/blob/main/docs/adr/0001-reglas-fuera-del-codigo-bloque-de-valores.md) sigue rigiendo las reglas del productor. Cambiar marca no cambia restricciones de red ni reescribe piezas generadas.
