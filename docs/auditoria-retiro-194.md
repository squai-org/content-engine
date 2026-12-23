# Qué retirar al pasar al chat de #194

[Especificación](https://github.com/squai-org/content-engine/issues/194) · [Mockup](../src/web/chat.prototype.html) · [Acuerdos](experiencia-chat.md)

Revisión de [main en 2933740](https://github.com/squai-org/content-engine/tree/29337402a0f7942ce356812144527f6fd434057d) y de los 37 tickets previos a esta revisión. Las retiradas descritas son requisitos para la implementación. El análisis identifica dependencias del código y de las pruebas. No mide el uso en producción.

## Qué queda a la vista

Principal, Nuevo chat, Conversaciones, Calendario, Biblioteca, selector de perfil y Preferencias. La revisión se abre sobre la pieza. La Biblioteca reúne Todo, Marca, Recursos, Skills, Memoria y Rutinas. Una función fuera del mockup necesita un recorrido acordado o una responsabilidad técnica demostrable para conservarse. El kit vigente rige la apariencia.

| Superficie actual | Qué se retira y cómo se trabaja después | Qué se conserva | Entregas |
|---|---|---|---|
| Calendario inicial, Revisión y conversaciones separadas | Principal reúne pendientes. Abrir una pieza recupera su hilo. Calendario se usa para consultar y mover publicaciones. | Piezas anteriores sin hilo, comentarios, versiones, agenda y zona horaria. | #198, #217, #218, #225 |
| Perfiles, taxonomía, ajustes de marca y de cuentas | Alta, cambios y reconexión desde el chat. Marca se consulta incluso desde Todo y Skills. Retirar editores alternativos y accesos directos antiguos. | Perfil activo, identidad, guía original, voz, tono y autorización en el proveedor. | #195, #206–#210, #234–#236 |
| Documentos, Fichas, Research, Manifiesto y Reglas de las redes | Retirar la navegación por carpeta. Consultar por nombre o con @. El agente usa estrategia, evidencia y pautas del ámbito elegido. | Fuentes, vigencia, versiones, acceso autorizado y capacidades técnicas de cada conector. | #199, #200, #205, #216 |
| Sonidos, Íconos, Ilustraciones, Formas, Fuentes, Logos e imágenes | Agrupar como Recursos. El productor elige materiales. Quitar la selección musical como requisito. Un recurso subido no modifica la marca. | Originales, licencias, deduplicación, procedencia, referencias y alcance. | #199, #200, #209, #223–#225 |
| Templates y Componentes | Retirar los editores de código del flujo editorial. Pedir por chat guardar, aplicar o recuperar un diseño. | Plantillas personalizadas de post y carrusel, componentes y versiones usadas en salidas aprobadas. | #211, #219–#221 |
| Skills y Agentes | Instalar o actualizar desde contexto con origen y confirmación. Encargar especialistas desde el hilo. Retirar la administración de agentes como paso previo a crear. | Skills oficiales protegidas y propias versionadas, herramientas autorizadas y productor de video. | #201, #212–#214 |
| Automatización y planificación | Retirar interruptores, disparadores redundantes y asignación implícita de agentes. Traducir preferencias a la estrategia y horarios confirmados a rutinas del coordinador. Investigar sin crear piezas. | Cola, reloj, límites operativos, pausa, idempotencia y tareas ya autorizadas. | #215, #216 |
| Aprendizajes y Analítica | Proponer la memoria en el hilo. Consultar resultados por cuenta desde chat. Retirar bandejas y paneles independientes. | Memoria aprobada con alcance, métricas originales, conversiones manuales, periodos y procedencia. | #226, #229 |
| Cola, Servidor y ajustes técnicos | Retirar del recorrido editorial. Mostrar progreso, bloqueo y recuperación en la pieza. | Acceso operativo de soporte, costes, diagnóstico, reintentos, límites y credenciales fuera del modelo. | #201, #228, #230 |
| Producción cuando el archivo ya es final | Un solo flujo para imagen y video. Conservar el original, completar información por destino y confirmar una vez. | Verificación por red, versión aprobada, agenda y reintento de destinos pendientes. | #203, #227, #228, #231 |

El [menú actual](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/web/App.tsx#L33) tiene diez destinos y la [Biblioteca](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/web/views/Library.tsx#L21) define quince pestañas. Conservar una operación interna útil tampoco justifica dejar accesible su editor anterior.

## Decisión sobre las seis listas

| Dato | Destino y comportamiento verificable |
|---|---|
| Pilares | Temas de ejemplo en la estrategia versionada del perfil. El agente puede proponer un tema distinto. Conservar agrupaciones históricas. |
| Servicios | Fichas del perfil con identidad estable, evidencia y vigencia. Preservar las referencias de plantillas y memoria. Un servicio sin ficha no autoriza inventar prestaciones. |
| Etapas | Contexto opcional de campaña cuando la marca lo use. No imponer el embudo de una marca a las demás. |
| Llamadas a la acción y palabra de mensaje directo | Instrucciones de redacción y skill existente `palabra-de-cta`. Respetar el copy confirmado para cada red. Una palabra en el copy no envía mensajes ni demuestra una conversión. |
| Ganchos y situaciones | Ejemplos opcionales en la estrategia. Aceptar enfoques nuevos sin borrarlos ni rellenar campos vacíos. Preservar las etiquetas históricas disponibles. |

Un documento conserva lo que sabe la marca. Una skill indica al especialista cómo trabajar. La aplicación verifica acceso, procedencia, integridad, versiones, ejecución y consentimiento. Usar el recurso existente cuando cubra la necesidad. Evitar otra tabla, una skill por lista o una clasificación automática del histórico.

## Dependencias que quedarían vivas al ocultar la interfaz

1. [Formulario de pieza](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/web/views/OwnerFields.tsx#L51), [API](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/app.ts#L263) y [arranque](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/wiring.ts#L52). El formulario espera la taxonomía. La API la expone y el arranque puede regenerarla para Squai. Retirar los tres caminos tras migrar y comprobar un segundo arranque.
2. [Planificador](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/agents.ts#L243), [instrucciones](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/agents.ts#L781) y [creación semanal](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/agents.ts#L2126). Exige claves aunque admita cadenas vacías y crea piezas al planificar. Separar investigar, proponer y materializar solo lo elegido. Una propuesta repetida no debe disparar producción.
3. [Normalización](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/domain.ts#L1248), [CTA](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/agents.ts#L426) y [reglas de diseño](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/domain.ts#L1302). Retirar descartes de términos, cuotas editoriales de emojis, resaltados, títulos o repeticiones que contradigan las skills. Mantener restricciones reales del formato, campos que necesita la plantilla elegida y validaciones documentadas por destino.
4. [Títulos y palabras recientes](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/db.ts#L774) y [aprendizajes](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/learnings.ts#L143). Hay consultas globales y una validación de servicios contra el perfil predeterminado. Comprobar el contexto entregado al agente, el alcance de la memoria y los duplicados con dos marcas y nombres idénticos. No convertir una referencia ambigua en una regla global.
5. [Automatizaciones](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/automations.ts#L16) y [preproducción](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/lifecycle.ts#L344). Hay cinco automatizaciones iniciales. Incluso una desactivada puede determinar el agente de una acción manual. Migrar solo intenciones vigentes, conservar las pausas y comprobar que no coexistan dos disparadores. Separar continuar una producción autorizada de aprobar una publicación.
6. [Operaciones de archivos](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/app.ts#L766), [plantillas](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/rendering.ts#L47) e [informes](https://github.com/squai-org/content-engine/blob/29337402a0f7942ce356812144527f6fd434057d/src/server/domain.ts#L635). Verificar sustitución, restauración y eliminación desde accesos alternativos. Proteger marca y versiones aprobadas sin romper recursos reutilizables o métricas históricas.

## Orden de retirada y prueba de salida

1. [#234](https://github.com/squai-org/content-engine/issues/234) migra los datos reales por perfil tras #200. Repetir y reanudar sin duplicar ni sobrescribir instrucciones.
2. [#235](https://github.com/squai-org/content-engine/issues/235) demuestra creación libre de catálogos con #201 y la migración. Probar una pieza sin CTA y otra con una indicación inédita.
3. [#236](https://github.com/squai-org/content-engine/issues/236) elimina contratos activos y los consumidores antiguos tras validar los reemplazos. Mantener el histórico recuperable y ensayar la reversión fuera de producción.
4. [#230](https://github.com/squai-org/content-engine/issues/230) verifica la transición completa, incluido [#231](https://github.com/squai-org/content-engine/issues/231). Probar enlaces antiguos, instalación limpia, actualización, reinicio y restauración con dos perfiles. Cada acceso retirado debe tener un reemplazo probado o una justificación explícita de eliminación.

Usar la API pública con datos temporales, proveedor y redes simulados. Validar en navegador teclado, tacto, foco y ambos temas. Para piezas producidas comprobar archivos reales con HyperFrames y FFmpeg donde corresponda. Para archivos terminados comprobar que se conserva el original sin renderizarlo.
