# Selección de skills de video y reproducción del resultado aprobado

**Reemplazado en parte por el [ADR 0005](0005-video-con-composicion-nativa.md).** Se retiraron el catálogo, los adaptadores y la selección por función. Sigue vigente «Salidas por publicación»: cada publicación queda vinculada al archivo aprobado de su versión.

Decisión aprobada para el [proyecto de edición y producción visual](https://github.com/squai-org/content-engine/issues/120). La implementación se sigue en sus subissues.

## Contexto

El [ADR 0002](https://github.com/squai-org/content-engine/blob/main/docs/adr/0002-plan-y-biblioteca-de-componentes.md) establece un plan por pieza y una biblioteca compartida. Hoy parte de la estética vive en prompts, validaciones y animaciones de la biblioteca. Un cambio de instrucciones puede pedir un zoom que el motor ignora, desactivar un recurso que el servidor aún exige o reservar espacio para subtítulos invisibles.

## Decisión

Conservar el plan y los tiempos del ADR 0002. Reemplazar las obligaciones creativas universales de cierre, personajes y efectos por opciones declaradas. El [ADR 0001](https://github.com/squai-org/content-engine/blob/main/docs/adr/0001-reglas-fuera-del-codigo-bloque-de-valores.md) se extiende a los parámetros de estas opciones. Una skill explica la intención y cuándo aplicarla. Su entrada de catálogo declara versión, categoría, formatos admitidos, parámetros, recursos y las capacidades de render que necesita. El motor aporta esas capacidades mediante adaptadores y verifica el plan. Una instrucción por sí sola no implementa un efecto.

Resolver cada categoría al preproducir. Priorizar la elección de la pieza, luego red y formato, luego perfil. Si corresponde decidir al productor, este usa la idea y las opciones habilitadas. Un valor desactivado explícito prevalece sobre la herencia. Una selección fija incompatible muestra el motivo antes de aprobar. En automático ofrecer solo alternativas realizables. El plan identifica la elección y su motivo por categoría.

Usar el mismo resultado en prompts, validación, boceto, revisión, mezcla y render. Si una función está apagada, no exigir sus datos ni reservar su espacio. Conservar tiempos válidos, dimensiones, límites del medio, zonas seguras y comprobaciones de colisiones aplicables. El zoom modifica el encuadre sobre el que se ubican gráficos y se comprueban rostros. Las animaciones personalizadas se ejecutan aisladas, sin acceso a la aplicación ni a servicios externos, y se validan antes de producir.

La aprobación conserva versiones y valores efectivos de cada opción, marca, biblioteca, recursos, material, plan y adaptador. Al revisar se parte de esa selección. Un cambio de catálogo no altera silenciosamente lo aprobado. Una referencia a la última versión de un archivo mutable es insuficiente.

## Salidas por publicación

Por defecto una pieza tiene una salida compartida y copy propio por canal. Si las preferencias de los destinos difieren, mostrar la composición común propuesta antes de aprobar. Si no hay una salida común válida, indicar el conflicto y ofrecer ajustar o habilitar variantes. Nunca activar renders extra por inferencia.

Con variantes habilitadas, resolver la salida de cada publicación y reutilizarla cuando los insumos audiovisuales efectivos sean iguales. La amplificación conserva la marca dueña salvo elección explícita de la marca destino. El copy social, el canal y el primer comentario no invalidan un render si no aparecen en él. Vincular cada publicación al archivo aprobado de su versión. Conservar ese vínculo en reintentos y restauraciones.

## Consecuencias

- El paquete Squai expresa el estilo actual. La migración conserva personalizaciones existentes y ofrece reversión. Un perfil nuevo no recibe supuestos de Squai.
- El editor de diseño consume el catálogo. La sección Skills mantiene las instrucciones mediante su propio chat. Las habilidades externas se adaptan y versionan con licencia, procedencia y ejemplo local antes de habilitarse.
- Se conservan los flujos de material grabado, voz y revisión. La opción de música desactivada debe ser válida en preproducción, mezcla y publicación.
- Las pruebas comparan las decisiones mostradas con el plan y el resultado real, para reel, story de video y motion con y sin voz.
