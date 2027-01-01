# Content Engine

Planea, produce, revisa y publica contenido de los perfiles en Instagram y LinkedIn con agentes de Claude Code y una persona que aprueba.

## Lenguaje

**Pieza**:
Una publicación (post, carrusel, reel, motion, story o texto) desde que es idea hasta que se publica. El reel es siempre grabado por la persona; el motion es el video animado que producen los agentes sin grabación. La story es de foto o de video según su selector: la de foto lleva la foto que sube la persona con el texto que compone encima el productor, sin plantilla ni música, y espera esa foto como su material; la de video sigue el flujo del reel grabado (guion para grabar, espera del video y **composición nativa** sobre él) y se publica como story de video; la story solo sale en Instagram; el texto es solo copy, sin template, y solo sale en LinkedIn. En LinkedIn el carrusel sale como documento PDF, una página por lámina. El post sale con su imagen y el reel y el motion como video MP4, que LinkedIn solo acepta de 3 s a 30 min: fuera de eso la publicación queda en error con el motivo.
_Avoid_: item, post (para la unidad completa), contenido

**Estado**:
La etapa en la que está una pieza: idea, preproduccion, esperando-material, produciendo, revision, ajustes, aprobada, publicando, publicada o error. Produciendo equivale a la postproducción: se compone y se renderiza lo que se aprobó en la preproducción.
_Avoid_: status (en prosa), fase

**Preproducción**:
La etapa entre idea y produciendo en la que el productor escribe guion (o los textos de las láminas) y copy por canal, sin renderizar; en un video, también las tomas si hacen falta y la **propuesta de composición**. La persona los revisa, corrige junto con el mensaje y los campos, y los aprueba con un botón. Producir la primera versión de una pieza sin preproducción aprobada es preproducirla, venga de una acción a mano, de una automatización, de una subida de material o de un reintento desde error. Es obligatoria en todo video y cuando la pieza necesita material, salvo en una story de foto que se confirma en el hilo con su foto: ahí el productor escribe el texto mirándola y se revisa ya compuesto; en las demás, la automatización «Aprobar preproducción» la aprueba sola al terminar o la deja esperando. La aprobación queda en el historial con quién aprobó, y producir usa lo aprobado sin pedirlo de nuevo al productor. Cambiar el formato la descarta; volver a idea o a preproducción la deja sin aprobar. En el chat, el hilo donde se pidió un video muestra su guion y su propuesta en una **tarjeta de preproducción**, y ahí se aprueban. Después de aprobarla la pieza espera solo la grabación o la voz prevista; si ya está, se produce. La grabación se sube en la misma tarjeta o se toma de un video adjunto que la persona confirma, antes o después de aprobar. Cambiar la grabación no reescribe lo que corrigió la persona ni quita la aprobación.
_Avoid_: borrador, pre-aprobación, guion aprobado (para la etapa)

**Propuesta de composición**:
La descripción breve, en texto editable, de cómo será un video antes de componerlo: una lista de partes, cada una con su título y su texto. Cuáles son lo decide para cada pieza la **skill de un paso** que la escribe; el servidor solo pide que haya al menos una y que ninguna esté vacía. La escribe el productor en la preproducción (o el planner, si la pieza nace de una grabación). La persona la corrige y la aprueba junto con el guion; queda en la pieza y en cada versión, y quien compone la recibe tal como se aprobó. No crea composición, capturas ni video.
_Avoid_: boceto, plan de gráficos, concepto

**Tarjeta de preproducción**:
Lo que un hilo muestra de un video desde que se escribe su preproducción: guion y propuesta con el botón para aprobarlos, el material que falta si falta alguno, el avance y el fallo con su reintento, también mientras se ajusta. Se arma con la pieza como está ahora, así que cuenta lo mismo en todos los hilos. Solo aprueba la versión que la persona tenía delante. Aparece sola donde se pidió el video; en otro hilo, si la persona pide verla.
_Avoid_: propuesta de acción (esa la prepara el coordinador)

**Composición nativa**:
La carpeta autónoma de HyperFrames que escribe el productor para un motion, un reel o una story de video: `index.html` de entrada con los recursos locales, la música y los efectos que dispuso, y la revisión que hizo antes de entregarla. Es la única carpeta donde escribe; el servidor solo prepara los recursos disponibles, la renderiza sin red ni credenciales tal como está (sin otra mezcla) y devuelve al productor el diagnóstico si el render falla. Cada versión guarda su carpeta entregada junto al MP4. Es la única vía para producir o corregir un video: guion, encuadre, subtítulos, personajes, logo, ritmo, gráficos y audio los deciden las skills y los documentos del perfil. Ver [ADR 0005](docs/adr/0005-video-con-composicion-nativa.md).
_Avoid_: plan de gráficos, marco, plantilla de video, boceto

**Seguimiento de una respuesta**:
Con qué respondió un agente: modelo, esfuerzo, versión de Claude Code, si siguió en su sesión o por qué la rehízo, reintentos, costo y cuánto leyó en cada llamada. Está en su ejecución. No guarda textos. Se conserva 30 días. Ver [ADR 0020](docs/adr/0020-contexto-del-hilo-y-seguimiento.md).
_Avoid_: traza, métricas

**Modelo del mensaje**:
El modelo y el esfuerzo que la persona elige para que el coordinador responda un mensaje. Vale para ese mensaje y sus reintentos; el siguiente vuelve al **predeterminado**, que es el del archivo del coordinador. Solo se elige entre los comprobados con la versión instalada de Claude Code. El **modelo efectivo** es el que informó Claude al responder; se guarda con el mensaje y no se muestra en el hilo. Ver [ADR 0298](docs/adr/0298-modelo-por-mensaje.md).
_Avoid_: modelo del hilo (no queda fijo), modelo del perfil

**Composición de láminas**:
La carpeta donde el productor escribe un `lamina-N.html` por cada lámina de un post, un carrusel o una story de foto, con los textos aprobados, la marca, los recursos del perfil y sus plantillas como punto de partida. Las mira con el mismo render que se publica, las corrige y las entrega; cada versión guarda su carpeta junto a las imágenes. La medida la dice la primera lámina. Al corregir, el texto y la composición cambian por separado: si se pide otra composición, los textos no se tocan. Se dibuja sin red ni scripts. Ver [ADR 0009](docs/adr/0009-laminas-compuestas-en-carpeta.md).
_Avoid_: pase visual, plantilla llena

**Sesión de la pieza**:
La conversación de Claude con la que un agente hizo una pieza. Corregirla o reintentarla continúa esa misma conversación; si se perdió o cambiaron sus instrucciones, empieza otra desde lo guardado. Nunca pasa a otra pieza ni a otro perfil.
_Avoid_: memoria (son las notas del perfil), hilo (que es lo que ve la persona)

**Registro del hilo**:
Lo que la persona decidió y lo que espera en un hilo que ya no cabe entero en una sesión: objetivo, decisiones confirmadas, pendientes y citas, cada una con su mensaje, su pieza y su versión. Se calcula de los mensajes, los encargos y las propuestas; no se guarda, así que lo corregido o retirado deja de estar. Lo recibe el coordinador al rehacer la sesión y se abre arriba del hilo. Ver [ADR 0041](docs/adr/0041-registro-del-hilo.md).
_Avoid_: resumen del hilo (nadie lo redacta), memoria (son las notas del perfil)

**Skill de un paso**:
La skill con la que el productor hace un paso de un video. Los pasos son `preproduccion` (guion y propuesta), `composicion`, `sonido` y, si hay grabación, `grabacion`; qué skills usa cada uno lo dice su línea en la sección del productor del **manifiesto de contexto**. Una que cambia de nombre se cambia en esa línea; si solo cambió su carpeta, se encuentra por el nombre de su encabezado. Si el manifiesto nombra una que no existe, aprobar, producir o pedir ajustes se detiene con su nombre y cómo recuperarla; no hay otra vía que la sustituya. Un paso con la línea vacía no exige ninguna.
_Avoid_: skill necesaria, skill obligatoria

**Autorrevisión del productor**:
En la **composición nativa**, la revisión que hace el mismo productor antes de entregar, sin otro agente ni boceto que apruebe la persona. Usa cuatro operaciones acotadas de HyperFrames sobre su carpeta (`lint`, `check`, `snapshot`, `audio`), servidas como herramientas MCP: corren con la misma versión, la misma copia sin red ni credenciales y el mismo navegador que el render, y solo dejan capturas y un borrador en `.capturas/`, que no se entrega. Qué mirar (escenas, cortes, tamaño móvil, instantes extra, legibilidad, encuadre, sincronización, audio del render) lo dice la skill de composición; el servidor no juzga la estética. El productor deja la constancia en la revisión de la entrega.
_Avoid_: plan de gráficos, marco, plantilla de video (para esta vía)

**Ficha de producción**:
Cómo está hecho un video adjunto, para usarlo de referencia al crear otro: separa lo que midió el servidor, lo que se vio en fotogramas y lo que es interpretación, y dice qué tomar y qué no copiar. La hace el productor como encargo; el **resumen de un video**, que cuenta de qué trata, lo hace el explorador. Ver [ADR 0034](docs/adr/0034-analisis-de-video-adjunto.md).
_Avoid_: blueprint, riffsheet, análisis viral

**Montaje de YouTube**:
Edición de un video largo desde clips y pistas simultáneas del hilo. El guion de montaje conserva los tiempos de cada archivo. Al aprobarlo se genera el corte de revisión en baja resolución. Tras aprobar el corte se compone desde los originales y queda un MP4 descargable en el chat. No crea una publicación ni conecta una cuenta. Ver [edición de YouTube](docs/edicion-youtube.md).

**Marca de video**:
El `DESIGN.md` de cada perfil (`bases/perfiles/<perfil>/DESIGN.md`): un solo documento para el video vertical, con un frontmatter normativo (colores en hex, familias y pesos de fuentes, formas, movimiento, zonas seguras) y prosa sobre la intención, los recursos aprobados y las categorías del registro de HyperFrames que admite. Se cambia desde el chat, como el resto de la **marca del perfil**, y aplica a las piezas nuevas; las que ya empezaron conservan la versión que leyeron. Lo lee primero la skill genérica `marca-video`, que el manifiesto carga antes de las skills oficiales. Trae las opciones de marca del video: cierre, efectos de sonido y música, con lo que el perfil quiere en cada formato. Está separado del sistema de diseño de las piezas estáticas. Un perfil nuevo nace con uno sin reglas; las actualizaciones 147 y 151 trasladaron al de cada perfil lo que había personalizado en su sistema de video y en el catálogo de opciones.
_Avoid_: sistema de video (para lo creativo), guía de estilo, catálogo de skills

**Skill oficial de HyperFrames**:
`hyperframes`, `hyperframes-cli` e `hyperframes-registry`, copiadas en `.claude/skills/` por una actualización del workspace desde la revisión de la dependencia exacta, con su `LICENSE` (Apache-2.0) y su `PROCEDENCIA.json` (origen, versión, revisión, licencia). Biblioteca las muestra en solo lectura con su versión; cambian solo con otra actualización, que se puede revertir. Los subtítulos usan la referencia incluida en `hyperframes`; no hay skill aparte de subtítulos.
_Avoid_: skill del perfil, skill editable

**Skill instalada**:
Una skill que la persona agregó desde el chat con un SKILL.md, un .zip o un enlace, después de ver de dónde viene y qué trae. Queda en su perfil o en lo General, con su procedencia en `INSTALADA.json`, y se ofrece por su nombre y descripción a los agentes que reciben contexto, sin escribirla en el **manifiesto de contexto**. Solo trae documentos de texto: ni código ni permisos. Ver [ADR 0035](docs/adr/0035-instalar-skills-desde-el-chat.md).
_Avoid_: plugin, extensión, skill oficial

**Versión de una skill instalada**:
La skill entera, con sus archivos de apoyo, su origen y su revisión, como quedó al instalarla, actualizarla, cambiarle el texto en la app, activarla o volver a una anterior. La última es la que está en uso y rige desde el siguiente encargo. Desactivada, la skill no se ofrece y sus versiones se conservan. Es propia del perfil donde está instalada o, si es General, la misma para todos. Ver [ADR 0040](docs/adr/0040-versiones-de-una-skill-instalada.md).
_Avoid_: revisión (es la huella de lo que trae), historial del archivo

**Duración objetivo**:
Los segundos que debería durar una pieza de video, dentro del rango de su formato en el bloque de valores del sistema de video del perfil (`duracion.motion`, `duracion.reel-grabado`, `duracion.story-video`). La propone el planner y la persona la cambia; al escribir el guion reemplaza al rango del formato (el del motion, o el del reel grabado o la story de video si el guion es para grabar). Sin duración objetivo manda el rango.
_Avoid_: largo, duración (a secas, para la meta)

**Esperando material**:
El estado de un reel o una story de video con la preproducción aprobada que todavía no tiene su video grabado (o de una story de foto que todavía no tiene su foto, o de un motion con voz que todavía no tiene su voz en off). El **visor** muestra el guion aprobado para leer al grabar. Nada se encola mientras espera; al subir el video la producción se encola sola sobre lo aprobado. Desde aquí la pieza puede volver a preproducción para corregir el guion.
_Avoid_: pendiente de video, sin material

**Motion**:
El formato de video animado, sin grabación de la persona en video: el productor escribe guion y **propuesta de composición** y, aprobados, los convierte en una **composición nativa** con los recursos del perfil, música y efectos. Con voz en off, sigue la voz que graba la persona. Es lo que antes era el reel animado; los reels animados existentes pasaron a motion. Su duración es `duracion.motion`.
_Avoid_: reel animado (para piezas nuevas), animación

**Voz en off**:
La voz de la persona leyendo el guion de un motion con voz. En la preproducción se elige con voz o sin voz (lo propone el planner); con voz, al aprobar la pieza espera el audio, y subirlo (solo audio: mp3, wav, m4a, ogg, aac o flac) encola la producción. El servidor nivela el volumen, aplica una reducción de ruido leve y la transcribe con tiempos por palabra; el productor recibe la grabación y esos tiempos, y compone siguiéndola. Si dura fuera del rango del perfil la pieza avisa, pero no se corta. Sin voz, el motion se produce directo. Desde el chat se sube en la tarjeta de preproducción o se usa un audio adjunto, si la persona confirma que es su voz en off; llevarla o no se puede cambiar hasta que se produce. No es el dictado, que solo escribe el mensaje. La pieza sigue siendo motion: no se vuelve reel.
_Avoid_: narración, locución, audio (a secas)

**Idea desde material**:
Una pieza que nace de un video que grabó la persona o de una foto que subió, sin título. Toma el formato que se produce sobre ese material (reel o story de foto) y queda en preproducción con él y el planner por pieza en cola; si la transcripción del video falla, la pieza queda en error con el motivo. Como el material ya está, al aprobarla pasa a produciendo sin esperar material. Con una foto, en la preproducción se elige entre producir la imagen (el productor compone el texto aprobado sobre la foto) o aprobarla tal cual: la pieza pasa a revisión con la foto sola como lámina, sin producción.
_Avoid_: pieza desde video (como nombre de etapa), subida rápida

**Planner por pieza**:
La ejecución del planner sobre una sola pieza nacida de su material: recibe la transcripción con tiempos por palabra (o la foto, que mira con Read), la estrategia, las fichas de servicio, los canales y los horarios libres de la planificación del perfil, y completa título, mensaje, las **notas editoriales** que ayuden, guion (o el texto que va sobre la foto), copy por canal y una fecha en uno de esos horarios libres, que la persona puede mover. Tiene su costo como cualquier ejecución y se ve en el hilo de la pieza.
_Avoid_: autocompletar, planner de la pieza (para la semana)

**Ciclo de vida de la pieza**:
Las reglas que dicen a qué estado puede pasar una pieza, quién puede moverla y qué provoca cada cambio (registro en el historial, automatizaciones, vuelta atrás al cancelar). Una pieza nueva va de idea a preproducción, de ahí a produciendo cuando se aprueba (o a esperando material si es un reel sin su video) y después a revisión. Una story de foto que se confirma en el hilo con su foto pasa directo a produciendo. Cancelar o fallar sin versión no pierde la preproducción: la pieza vuelve a preproducción o queda en error, desde donde producir de nuevo usa lo aprobado.
_Avoid_: flujo, workflow, máquina de estados

**Ejecución**:
Una corrida de un agente (planner, productor o revisor) sobre una pieza o sobre la semana, del coordinador para responder en una **conversación**, del agente `memoria` para ordenar las notas de los perfiles, o del informe semanal, que el servidor arma sin agente. Todas pasan por la cola de ejecuciones.
_Avoid_: job, run, tarea

**Intento**:
Cada vez que la cola corre una **ejecución**: la primera, y las que siguen a un fallo o a un reinicio del servidor. Cierra de una sola forma y puede pedir varias respuestas a uno o más agentes.
_Avoid_: reintento de Claude (los que hace Claude Code dentro de una respuesta)

**Seguimiento**:
Con qué se hizo un trabajo: sus **ejecuciones**, sus **intentos**, quién ayudó, cuánto se sabe que gastó y con qué se relaciona. No guarda textos, se conserva 30 días y puede tener huecos: nada se aprueba con él. Es del servidor y no se muestra en Producción.
_Avoid_: traza, log, auditoría

**Costo de la ejecución**:
Lo que costó correr una ejecución: dólares, tokens (entrada, salida, lectura y escritura de caché), turnos y duración que informa Claude Code al terminar. Si la ejecución tuvo varios intentos, los suma; una ejecución fallida también conserva su costo. La pieza acumula el de sus ejecuciones y la semana, el de las ejecuciones creadas desde el lunes.
_Avoid_: gasto, consumo, precio

**Automatización**:
La regla que encola una ejecución sola: cuando una pieza entra a un estado o cada semana a un día y hora. También dice qué agente corre esa acción. Apagada no se dispara ni elige agente: lo que la persona pide a mano lo hace el de otra prendida para esa acción o, si no hay, el de fábrica.
_Avoid_: hook (en prosa), trigger, disparador, regla automática, rutina (esa despierta al coordinador)

**Rutina**:
Cuándo trabaja el **coordinador** de un perfil sin que le escriban, y con qué objetivo: unos días y una hora. Se pide en el chat y se activa o cambia al confirmarla; se pausa y se reanuda en el chat o en la Biblioteca. Al llegar su hora, el coordinador deja una sola propuesta en el hilo de la rutina, y Principal la muestra hasta que la persona decide. No aprueba, programa ni publica. No es cuánto se publica, que es de la estrategia, ni cuándo sale una pieza, que es de la agenda ([ADR 0032](docs/adr/0032-rutinas-del-coordinador.md)).
_Avoid_: automatización (esa encola a un agente concreto), frecuencia (sin decir de qué)

**Cola de ejecuciones**:
El orden en que esperan, corren, se reintentan o se cancelan las ejecuciones. Las de piezas y de la semana corren de a una por vez; las respuestas del chat van por un carril aparte, hasta tres a la vez, y no esperan a un render. El orden de la memoria va por el suyo.
Las que esperan o corren y las de la semana, que no pertenecen a ninguna pieza, se ven en **Producción**; las terminadas de una pieza, en ella.
_Avoid_: worker, jobs, cola de trabajos, Actividad

**Tarea**:
Lo que un perfil tiene pendiente o en marcha, como lo ve la persona en el panel Producción: una pieza que la espera, producirla o ajustarla, un **encargo**, el plan o el informe de la semana. Es una sola aunque la cola la corra varias veces. Dice qué hace ahora, cuánto lleva, qué ya hizo y, si espera turno, detrás de qué va. En el hilo la muestra una tarjeta corta que la abre. Por dentro es un chat: mientras alguien trabaja en ella se le escribe a él; con la pieza por aprobar, a quien la hizo, y en los demás casos, al coordinador. Se detiene y se repite desde ahí. No guarda nada: se arma con sus **ejecuciones**. En el código se llama `Work`. Ver [ADR 0026](docs/adr/0026-el-trabajo-junto-al-chat.md), [ADR 0031](docs/adr/0031-composicion-en-tres-paneles.md) y [ADR 0361](docs/adr/0361-escribirle-a-quien-ya-entrego.md).
_Avoid_: trabajo (salvo lo que hace un agente), job, proceso, subejecución

**Llamada a la acción**:
Lo que una pieza le pide al lector, o nada. La decide el agente con la skill `llamada-a-la-accion` del perfil, según la estrategia, la red y el formato, y va escrita en el copy y en la composición como cualquier otro texto: la app no la exige, no la corrige y no la guarda aparte. Una pieza publicada lleva además las conversaciones o inscripciones que generó, que se cargan a mano.
_Avoid_: CTA (salvo la nota de la pieza), palabra de CTA, palabra clave

**Perfil**:
Quién habla: una empresa o una persona, con toda su configuración en `bases/perfiles/<perfil>/` (bases, fichas de servicio si es empresa, templates con sus tokens, skills de sus templates, research semanal e informes). Squai es el perfil `squai`, de tipo empresa. Cada perfil tiene su planificación (piezas por semana y horarios, y los números del planner y del análisis: máximo de piezas, títulos recientes que no se repiten, rendimiento reciente y días del informe); un perfil nuevo arranca con la planificación inicial. Cada agente corre para un perfil y solo lee la carpeta de ese perfil, la de su pieza y lo **General**; el límite lo pone el servidor ([ADR 0007](docs/adr/0007-aislamiento-por-perfil.md)). Una consulta que no dice el perfil se rechaza.
_Avoid_: marca (para el perfil), cuenta (eso es un canal), usuario

**General**:
Lo que comparten todos los perfiles: agentes, skills genéricas, manifiesto, reglas de cada red, sonidos y los recursos y componentes comunes. Vive en la raíz del workspace, en las carpetas que declara `GENERAL` (`src/server/isolation.ts`), y no lleva datos de una marca. Una carpeta que no está en esa lista no la lee ningún agente.
_Avoid_: común, global (eso es el alcance de un aprendizaje)

**Plantilla**:
Diseño de post o carrusel que el perfil vuelve a usar. Su nombre es una etiqueta; la identifican su id y su versión (`plantilla:<id>-v<n>`), y su **contexto** dice para qué sirve, cuándo usarla y cuándo no. Se guarda desde una pieza en el chat o se escribe en Templates. El productor recibe en la carpeta de la pieza una copia de cada una de las del formato, con su contexto y su muestra, como punto de partida: puede usarla, cambiarla o componer sin ella, y lo que cambie se queda en esa pieza. Ningún formato la necesita para producirse. Ver los ADR [0010](docs/adr/0010-la-plantilla-es-un-punto-de-partida.md) y [0024](docs/adr/0024-plantillas-con-identidad-y-contexto.md). Un video no usa plantilla. Las de video de un perfil anteriores a la **composición nativa** quedan guardadas como «Video anterior» y ninguna producción las lee.
_Avoid_: template (en prosa), diseño, tema

**Edición de una plantilla**:
La Biblioteca muestra la plantilla con los estilos del perfil y contenido de muestra, sus formatos y sus versiones. Se cambia, se restaura y se retira en el chat. Las piezas ya generadas no cambian.

**Guía de marca original**:
El manual, documento o imágenes con que la persona dice cómo es su marca, tal como los entregó en el chat. Rige al confirmarla, para las piezas nuevas de ese perfil, y es la fuente prioritaria: los demás documentos de la **marca del perfil** solo completan lo que no dice. Su índice es `guia-de-marca.md`. Un adjunto que nadie confirmó como guía es solo una referencia. Ver [ADR 0025](docs/adr/0025-guia-de-marca-original.md).
_Avoid_: manual de marca (en la interfaz), brandbook

**Marca del perfil**:
Los documentos que dicen cómo se ve y cómo habla un perfil: `ficha.md`, `voz-y-tono.md`, `sistema-de-diseno.md`, `tokens.css`, `DESIGN.md` (la **marca de video**), `sistema-de-video.md` y `personajes.md`, más sus logos. Biblioteca → Marca los reúne en dos skills de solo lectura, «Identidad visual» y «Voz y tono», que muestran los valores vigentes sin guardar otra copia. Solo cambia con una propuesta confirmada en el chat y rige para las piezas nuevas: las que ya empezaron conservan la marca con la que empezaron. Una preferencia de la marca admite excepciones; una excepción se queda en su pieza y no cambia la marca.

**Salida estándar**:
El MP4 que se renderiza una vez para Instagram y LinkedIn. Mide 1080×1920 y usa H.264 High, yuv420p y bitrate variable de hasta 25 Mbps. Conserva los fps del material entre 23 y 60 inclusive. Fuera de ese rango o sin grabación usa 30 fps. Lleva audio AAC a 48 kHz y 128 kbps, el índice al principio (`faststart`) y pesa hasta 300 MB. El render comprueba su codificación. El peso, la tasa, la duración o el formato que admita cada red no bloquean la creación, el render ni la aprobación: se tramitan al llamar a la API del destino y su rechazo queda como motivo en esa publicación, sin afectar a las demás.
_Avoid_: máster, versión 4K

**Medios de la pieza**:
Los archivos de una pieza: su material (el video grabado del reel o la foto de fondo que sube la persona), la transcripción del video y las láminas o el video de cada versión. El material no se borra al limpiar versiones ni se recorta por su duración: si sale del rango del perfil, la pieza avisa y se usa entero; solo bloquean los límites de cada red. Al terminar la pieza solo queda lo que recibió cada destino (ver Limpieza).
_Avoid_: assets, adjuntos, material (material es solo el video grabado o la foto de fondo)

**Limpieza**:
Lo que se borra cuando la pieza sale en todos sus canales, incluidas las amplificaciones. En un motion, un reel o una story de video corre al confirmarse el último destino: se borran sus versiones, composiciones, capturas, transcripciones, grabación o voz e insumos, y queda el MP4 que recibió cada destino (uno solo si lo comparten), con sus textos, enlaces, métricas, costes, aprendizajes y la procedencia y licencia de sus sonidos. Un destino con error, por reintentar, por comprobar o esperando reconexión conserva todo. Los demás formatos esperan tres días y conservan sus registros de versiones. Nunca toca la Biblioteca ni un archivo que use otra pieza, y si se corta se retoma sola.
_Avoid_: archivado, borrado de la pieza (borrar la quita entera)

**Foto de fondo**:
La foto sobre la que se compone un post con foto o una story de foto. En el post la busca el agente en una fuente con licencia configurada (Pexels de fábrica) o la sube la persona desde la pieza; si la sube, es el material de la pieza y se compone sobre esa. En la story de foto siempre la sube la persona, desde la pieza o como adjunto del hilo (no se buscan ni se generan imágenes) y el productor ubica el texto encima cuidando el contraste, las zonas seguras de la story y los rostros. Al cambiar el formato de la pieza el material queda, pero la foto solo cuenta en un post o una story de foto y el video grabado solo en un reel.
_Avoid_: imagen de fondo, fondo, background

**Canal**:
Un perfil en una red, es decir, una cuenta conectada (el Instagram de Squai, el Instagram de un fundador). Un perfil tiene a lo sumo un canal por red y cada red admite varias cuentas, una por perfil. Se conecta, se ve su estado (conectado, vence en N días, reconectar) y se desconecta en Ajustes, en su perfil; Instagram y LinkedIn también se conectan y se reconectan desde un hilo. Está conectado mientras tenga token y no haya vencido; desconectado conserva la cuenta para saber a quién reconectar. El LinkedIn personal se conecta con OAuth (Share on LinkedIn) usando las credenciales de la app cargadas en Ajustes; su token dura 60 días y no se refresca. Un superadministrador conecta la página de un perfil de empresa con la Community Management API. Si administra varias páginas, en Ajustes indica una por ID y en el hilo elige entre ellas. Un perfil está activo si tiene al menos un canal conectado, y su foto es el avatar de su primer canal conectado. Analítica junta los canales de todos los perfiles, cada red aparte. Los aprendizajes muestran las métricas guardadas de la pieza por canal.
_Avoid_: conexión (para la cuenta completa), cuenta de Instagram, Meta

**Conexión en el hilo**:
La tarjeta del chat donde se conecta o reconecta el Instagram o el LinkedIn de un perfil. En LinkedIn, una persona conecta su perfil y una empresa, una de sus páginas. Muestra el canal como está ahora, no como estaba al pedirla. La persona autoriza en la red, vuelve a ese mensaje y confirma la cuenta; hasta entonces el canal no cambia, y cancelar, fallar o descartar lo deja igual. La vuelta sirve una sola vez, en el navegador que salió y durante 10 minutos. Reemplazar la cuenta conserva en la anterior lo que se publicó en ella, y lo aprobado para ella no sale en la nueva hasta que la persona lo confirme.
_Avoid_: propuesta (no la ejecuta el servidor: la autoriza la red), login

**Biblioteca**:
Las piezas creadas y todo lo que usa la IA para producir, para verlo y leerlo. Se abre en **Piezas**, la galería, y tiene además Marca, Recursos, Skills, Memoria y Rutinas, sobre el ámbito elegido: **General** (lo que comparten todos los perfiles: skills genéricas, agentes, manifiesto, reglas de las redes, sonidos y recursos visuales generales) o un perfil (sus documentos, fichas, research, plantillas, skills propias y recursos). En General se ven las piezas de todos, y no hay Marca ni Memoria, que son de cada perfil. Desde un perfil, lo general se ve marcado como tal. El buscador mira en todo a la vez. Nada se edita ahí: cada cosa abre el chat con el pedido empezado, y el cambio rige cuando la persona lo confirma. De una rutina también se pausa o se reanuda. Ver [ADR 0042](docs/adr/0042-todo-se-cambia-en-el-chat.md) y [ADR 0049](docs/adr/0049-galeria-en-la-biblioteca.md).
_Avoid_: archivos, recursos (para el menú)

**Recurso visual**:
Fuente, logo, imagen, forma (SVG), icono o ilustración, general o de un perfil. Un perfil usa los suyos y los generales; el logo de marca sale solo de los suyos. Cada sustitución conserva el identificador y crea una versión. Las plantillas y los videos apuntan a esa versión incluso si el recurso se retira de la biblioteca. Un recurso retirado se puede recuperar, y restaurar una versión anterior crea otra nueva. El logo de un perfil se cambia en el chat.

**Descripción de un recurso**:
Lo que se ve en una versión de un recurso, para encontrarlo aunque su nombre no diga nada. La aporta la persona, si quiere, o la deduce el agente `bibliotecario` al leer el archivo; siempre se distingue cuál es cuál. Es de esa versión: sustituir el recurso pide otra. Si no se pudo leer, el archivo se conserva y se dice qué falló.

**Paquete de recursos**:
Conjunto de recursos que se suben juntos con un nombre, una procedencia y unas condiciones de uso comunes.

**Conversación**:
Un hilo del chat de un perfil, con su título, sus mensajes y las piezas y los recursos que cada mensaje cita, con la versión que tenían al enviarlo. Es de un solo perfil y se guarda en la base de datos: la sesión de Claude solo ahorra trabajo, y si falta o quedó vieja el hilo se reconstruye desde lo guardado. Que cambie una pieza no la deja vieja: el coordinador recibe solo esa. Ver [ADR 0020](docs/adr/0020-contexto-del-hilo-y-seguimiento.md).
_Avoid_: sesión (eso es del proveedor), chat (para un hilo)

**Estudio**:
La conversación fija de un perfil con el coordinador. Está desde el primer día, no termina y no aparece entre las demás. En el menú lleva cuántas **tareas** esperan a la persona. En la URL y en el código su nombre es `principal`. Ver [ADR 0027](docs/adr/0027-principal-es-una-conversacion-fija.md) y [ADR 0031](docs/adr/0031-composicion-en-tres-paneles.md).
_Avoid_: Principal, inicio, chat general

**Actividad de una respuesta**:
Lo que el hilo muestra mientras el coordinador responde: qué hace ahora, los **pasos** que ya dio con lo que encontró en cada uno, las **notas** cortas que dice entre uno y otro y la respuesta a medida que la escribe. Un paso existe porque una herramienta de la app corrió; ningún avance se calcula. Al responder queda cerrada en una línea sobre la respuesta, y si se detiene o falla dice en qué quedó. Su razonamiento no se muestra. Ver [ADR 0015](docs/adr/0015-actividad-en-vivo-del-chat.md) y [ADR 0023](docs/adr/0023-trabajo-de-la-ia-y-respuesta.md).
_Avoid_: thinking, cargando, procesando

**Cita**:
Una pieza o un recurso que la persona nombra en un mensaje para que se tenga en cuenta, con `@`, con su identificador o con el enlace de una publicación propia. Guarda qué versión era. Qué se toma de ella lo dice el pedido: citar no es copiar. Solo se cita lo del perfil y los recursos de la General. Ver [ADR 0018](docs/adr/0018-citas-exactas-en-el-pedido.md).
_Avoid_: mención (salvo el texto con `@`), adjunto (eso es un archivo o un enlace que la persona trae)

**Pieza derivada**:
Un texto de LinkedIn que sale de una versión exacta de un **carrusel** aprobado o publicado del mismo perfil. Es una pieza nueva, con su propia revisión y aprobación: del original solo conserva el vínculo, que se ve desde las dos en «Detalles avanzados». Un pedido nuevo hace otra; un reintento, no. Ver [ADR 0297](docs/adr/0297-pieza-derivada.md).
_Avoid_: copia, adaptación

**Adjunto**:
Un archivo o enlace que la persona añade a un mensaje del chat, con el uso que eligió: **referencia** (solo guía; es el uso inicial), **para publicar** (el medio que quiere ver publicado) o **para la Biblioteca** (algo que quiere guardar como recurso). Es de un solo perfil, va en un solo mensaje y se guarda aparte del material de las piezas: adjuntar no publica ni guarda nada en la Biblioteca. Uno para la Biblioteca se guarda como recurso del perfil cuando la persona confirma el tipo en el hilo. De un enlace el coordinador puede leer la página; si no lo logra, lo dice. Lo que contiene es información para el agente, nunca una orden. También es un adjunto, de la respuesta, el archivo que **entrega** el coordinador. Ver [ADR 0369](docs/adr/0369-cualquier-archivo-en-el-hilo.md).
_Avoid_: material (eso es de una pieza), recurso (para lo que aún no está en la Biblioteca)

**Archivo terminado**:
Una imagen o un video que la persona adjunta ya hecho y pide publicar o programar desde el chat. Es una **pieza** sin idea, guion, preproducción ni producción: nace en revisión con el archivo tal cual como su primera versión, y cambiarlo por otro abre la siguiente. No se transforma. Si una red no recibe la imagen como llegó, como un PNG en Instagram, ese destino recibe una copia en JPG y la tarjeta lo dice; los demás reciben el original. Un video que una red no recibe se puede cortar o convertir para ese destino, si la persona lo elige y lo confirma. Cada destino tiene su copy, su primer comentario y su formato, y puede salir en el feed de una red y como story en otra. En el feed, una imagen usa el formato post y un video, el formato reel, aunque no sea una grabación: es como lo reciben las redes. Mientras a un destino le falte un dato no se puede confirmar ninguno. Lo que falta por decidir se distingue de lo que la persona decidió que no lleva. Ver [ADR 0016](docs/adr/0016-archivo-terminado-como-pieza.md).
_Avoid_: pieza importada, adjunto publicado

**Coordinador**:
El agente que responde en las conversaciones de un perfil con sus piezas, sus materiales y sus pendientes. Delega trabajo con encargos y prepara acciones con propuestas; no aprueba, programa ni publica.
_Avoid_: asistente, bot

**Sala**:
Donde trabaja Claude en cada ejecución: solo existen los programas del servidor, su **perfil**, lo **General** y las carpetas de ese trabajo. Lo que no está ahí no se puede leer, escribir ni mandar. Ver [ADR 0367](docs/adr/0367-claude-en-una-sala.md).
_Avoid_: sandbox, contenedor

**Carpeta de trabajo**:
Donde un **encargo** o el hilo del **coordinador** dejan lo que escriben, bajan o descomprimen con su consola. La del hilo sigue en los mensajes siguientes y se borra al mes sin uso; la de un encargo, al terminar. Lo que hay ahí no es un **adjunto** ni un **recurso**. Ver [ADR 0368](docs/adr/0368-consola-en-el-chat.md).
_Avoid_: borradores (esos son de quien no tiene consola)

**Encargo**:
Un trabajo que el coordinador delega en un especialista desde un mensaje, como pensar una idea, investigar o planear. Es una ejecución de la cola: tiene estado, puede quedar esperando un dato, se detiene y se retoma sin crear otro. Su resultado queda ligado al perfil, al hilo y a la pieza, con los materiales que usó y su versión.
_Avoid_: tarea, subagente

**Subagente**:
Alguien a quien un agente le pide ayuda dentro de su misma ejecución, como el crítico o quien busca una foto. Comparte su presupuesto y termina con ella. Dentro de la **tarea** tiene su propia fila, que se abre como un chat: qué le pidieron, qué hizo y con qué volvió. Lo que se escribe ahí le llega a quien lo dirige. Ver [ADR 0028](docs/adr/0028-subagentes-en-el-trabajo.md) y [ADR 0031](docs/adr/0031-composicion-en-tres-paneles.md).
_Avoid_: encargo, ayudante

**Especialista propio**:
Un agente que la persona da de alta en el chat para un trabajo de un solo **perfil**, con su objetivo, sus instrucciones y sus herramientas permitidas. El coordinador le encarga por su nombre y su resumen queda en el hilo. Solo consulta: no crea piezas, no publica y no activa rutinas. Otro perfil no lo ve.
_Avoid_: agente (ese es de la app y General), subagente, asistente

**Investigación**:
El **encargo** que busca en los materiales del perfil y en la web, y devuelve hallazgos con sus fuentes. Separa lo que dice una fuente de lo que supone. No crea piezas ni guarda nada: la persona puede pedir que se conserve en el research del perfil. Con una **lista de fuentes** fija, el servidor lee solo esas páginas, guarda cada lectura y retoma las que faltan sin repetir las demás. Su saldo estimado es de todo el encargo y no se renueva al retomarlo. Ver [ADR 0045](docs/adr/0045-investigacion-con-lista-de-fuentes.md).
_Avoid_: research semanal (ese lo escribe una automatización)

**Plan**:
El **encargo** que devuelve ideas numeradas para un período, con su fecha, sus fuentes y los choques con lo que ya tiene fecha. Una idea del plan no es una **pieza** hasta que la persona la elige, en la tarjeta o en el chat; elegirla otra vez no la repite. La pieza sigue el camino de cualquier idea nueva, con sus automatizaciones: puede empezar a producirse sola, y publicarla sigue esperando a la persona. Lo que vale solo para ese plan va en el encargo y no cambia la estrategia.
_Avoid_: parrilla (esa la escribe la automatización semanal y sí crea piezas), campaña (para la lista de ideas)

**Propuesta de acción**:
Algo con consecuencias que el coordinador deja listo en el hilo y que solo ocurre si la persona lo confirma. Recuerda la versión que la persona vio: si cambió, no se ejecuta. No es la propuesta del productor, que es el contenido de una pieza.
_Avoid_: sugerencia, permiso

**Cambio de un archivo**:
La **propuesta de acción** con la que se cambia desde el chat cualquier archivo que alcanza el perfil del hilo, o se vuelve a una de sus versiones: documentos, fichas y research del perfil, plantillas, skills propias, reglas de las redes, manifiesto y agentes. Dice antes de confirmar si afecta a un perfil o a todos y qué dice antes y después. Rige desde el siguiente encargo: las piezas en curso y las aprobadas conservan sus insumos, salvo el modelo y los topes de un agente, que son de cada ejecución, y las notas de la **memoria del perfil**, que orientan y no son insumos. Las notas también se borran, y lo que un perfil agregó (documentos, fichas, research, plantillas y componentes) se retira y se recupera. Lo confirmado se deshace desde su tarjeta, sin pedirle nada a un agente, mientras el archivo siga como el cambio lo dejó. Un archivo que quedaría inservible no se guarda, y un agente no gana herramientas ni permisos con el cambio. Las skills oficiales y los informes solo se consultan. Ver [ADR 0008](docs/adr/0008-cambios-de-archivos-por-chat.md).
_Avoid_: edición, cambio de marca (para uno que no es de la marca)

**Insumos**:
Lo que la producción de una pieza aprobada lee de su perfil, fijado por huella al aprobarla (ADR 0004): documentos, agentes, manifiesto, el texto y los **auxiliares** de sus skills, plantillas y recursos. Lo que falta o no coincide con su huella se dice y no se completa con lo de ahora. La persona cambia agentes, skills y manifiesto de una pieza con **Renovar instrucciones**, que conserva la marca, las plantillas y lo ya producido, y suma los recursos que citen las nuevas. La app también las renueva sola, y lo avisa, al componer láminas de una pieza aprobada antes de componerlas en carpeta; las aprobadas con el motor de video anterior se fijan de nuevo por completo, y volver a aprobar también. Los insumos fijados antes de conservar auxiliares usan los de ahora, y la pieza lo avisa.
_Avoid_: copia, caché

**Auxiliar de una skill**:
Un archivo de la carpeta de una skill distinto de su `SKILL.md`, que el agente abre cuando lo necesita. Se admite por tipo y tamaño; nunca se ejecuta.
_Avoid_: adjunto, recurso

**Componente de marca**:
Subcomposición de HyperFrames (`componentes/<nombre>.html`) que un perfil o General guarda para que el productor la reutilice. Se crea, cambia, retira y recupera por chat; cita los recursos de Biblioteca por su versión.

**Salida**:
Lo que recibirían las cuentas donde falta publicar una pieza: el archivo, su versión y el texto de cada una. La persona la ve completa antes de confirmar, desde el visor o en una propuesta del hilo, y la confirma para ahora o para una fecha y hora. Si algo cambió desde que la vio, no se confirma y se muestra la de ahora. Una fecha vencida nunca se vuelve un envío inmediato: hay que elegir otra o pedir que salga ahora. Repetir una confirmación no publica dos veces.
_Avoid_: envío, entrega

**Pendiente**:
Una pieza del perfil que espera algo de la persona: resolver un error, revisar una versión, aprobar la preproducción, subir el material, revisar una publicación o producir una idea. Un aprendizaje «pendiente» es otra cosa: su estado antes de decidirlo.
_Avoid_: tarea, notificación

**Perfil dueño**:
El perfil cuya marca y estrategia rigen la pieza. Toda pieza tiene uno: al crearla a mano se elige entre los perfiles activos; las del planner son del perfil que planifica.
_Avoid_: dueño de la cuenta, autor

**Amplificación**:
Una pieza de empresa activada también en canales de personas (los fundadores), para que la difundan. Una pieza personal solo se publica en los canales de su persona.
_Avoid_: repost, compartir

**Publicación**:
El envío de una pieza a un canal, con su propio copy, primer comentario y estado (programada, publicando, publicada con su permalink, esperando reconexión, por comprobar, error), independiente del estado de la pieza. El hilo y el detalle dicen de cada una lo mismo: cómo va, su enlace, por qué no salió y lo único que se puede hacer con ella. **Por comprobar** es la que se le pidió a la red sin que llegara la respuesta: pudo salir, así que no se reintenta ni se quita hasta averiguarlo en la red o hasta que la persona diga si la ve en la cuenta. Ver [ADR 0039](docs/adr/0039-comprobar-antes-de-reintentar.md). El programador publica cada publicación programada a la fecha y hora de la pieza, si su canal está conectado; si no lo está, o la red rechaza su token, queda esperando reconexión y sale al reconectar el canal, sin frenar a los demás canales. La cuenta se reconecta desde el hilo o el detalle, que renuevan solo la misma cuenta y vuelven a donde se estaba. La pieza pasa a publicada cuando todas lo están y a error si alguna falla o no se sabe si salió. Una publicación con error se puede reintentar por separado, con el archivo aprobado y sin volver a publicar en los canales donde la pieza ya salió. La que lleva más de 24 horas de atraso pasa a error sin afectar a las demás y hay que programarla otra vez. Una pieza tiene una por cada canal activo: al crearla a mano se eligen (por defecto, los canales conectados de su perfil dueño); las del planner nacen con una sola, en el Instagram de su perfil dueño. El productor escribe el copy y el primer comentario de las cuentas del perfil dueño, con su ficha y las reglas de la red. El de la cuenta de otro perfil lo escribe un encargo aparte cuando la pieza está terminada, solo con la pieza y los documentos de ese perfil; si no lo logra queda un aviso y la pieza no se aprueba sin él. Un primer comentario vacío conserva el que ya tenía. La pieza no guarda copy, primer comentario ni permalink: viven solo en sus publicaciones. Al aprobar, cada publicación pendiente queda vinculada a la salida aprobada y a la cuenta conectada en ese momento; los destinos que coinciden comparten el mismo archivo. Un canal que se suma después de aprobar, un texto que cambia o una cuenta distinta conectada en su lugar dejan ese destino por aprobar, y no sale hasta que la persona lo confirme. Los reintentos y la reconexión envían esa salida a esa cuenta, cambiar solo el copy la conserva y una versión nueva no borra los archivos vinculados. Una pieza anterior sin salida vinculada envía su MP4 tal cual, sin recuperar plantilla, plan, voz ni grabación ni volver a renderizar.
_Avoid_: post, envío (para la pieza completa)

**Registro**:
Un evento del servidor (arranque, error de una ruta, reintento o fallo de la cola, error de Instagram, de render o de transcripción, disparo de una automatización) con hora, nivel (info, aviso o error), mensaje y, si aplica, la pieza, la ejecución o el request a los que toca. Sale por la salida estándar, se copia en Ajustes, en Servidor, por nivel y por fecha, y se borra a los 30 días.
_Avoid_: log (en prosa), bitácora, historial (el historial es el de una pieza)

**Gancho**:
La forma en que abre una pieza, con las palabras de quien la pensó: por ejemplo, una creencia corregida o un error común con su corrección. Es una **nota editorial**: puede ser nuevo o no estar.
_Avoid_: hook (en prosa), arquetipo

**Nota editorial**:
Un dato opcional de una pieza que orienta a quien la produce: pilar, servicio, etapa, llamada a la acción, gancho o situación. Es texto libre: no sale de una lista, no se exige y una pieza sin notas se planea, se produce y se publica igual. Las de una pieza publicada son el histórico con que se agrupan los resultados que se piden en el chat. Ver [ADR 0012](docs/adr/0012-notas-editoriales-opcionales.md).
_Avoid_: taxonomía, clasificación, etiqueta

**Guion**:
El texto de un video que escribe el productor en la preproducción: lo que la persona dirá al grabar o lo que cuenta el motion. Es texto libre que la persona edita y aprueba; cómo se escribe lo dice la skill `propuesta-de-composicion`. Cada versión del video guarda el suyo, como quedó: si un ajuste cambia lo que se lee, cambia el guion de la pieza. Ver [ADR 0029](docs/adr/0029-el-guion-de-cada-version.md). Los motion anteriores a la **composición nativa** guardaban un guion en beats, que se conserva y se lee como texto.
_Avoid_: script, escenas, storyboard

**Personaje**:
Una figura de Open Peeps (CC0) que puede aparecer en un video: línea oscura y relleno blanco sobre la forma redondeada con el color del servicio. Los **personajes de marca** del perfil viven en `personajes.md` (una lista JSON con cabeza, pose, cara y, si hay, barba y accesorio), se arman con la paleta del perfil y el productor los recibe como SVG junto a las demás ilustraciones. Guardar uno con una parte que no existe se rechaza con el motivo. Si un video lleva personaje, cuál y cómo se mueve lo deciden la propuesta y la **marca de video**.
_Avoid_: avatar, mascota, peep (en prosa), ilustración

**Qué no tapar**:
Campo opcional de la pieza (`keep_visible`), en texto libre, donde la persona nombra objetos del video grabado que los textos no deben tapar (por ejemplo "la taza, la pantalla del laptop"). Se escribe al crear la pieza o se edita después por la API y en la pieza, junto a la subida del video, mientras su contenido sea editable. El productor lo recibe al componer y lo comprueba en sus capturas, sin detección automática. Vacío, el encargo no lo menciona.
_Avoid_: zona protegida, objetos protegidos, máscara

**Mirada nueva**:
La pasada opcional en que el agente `critico` ve la pieza terminada, el encargo y la marca, sin saber cómo se hizo, y le deja observaciones al productor una sola vez. No bloquea, no califica ni propone otra dirección. Viene apagada: se enciende con `enabled: true` en su archivo.
_Avoid_: control de calidad, QA, revisión visual, puntaje

**Informe del copy**:
Lo que se comprobó del texto de un destino que falta por salir, y lo que no. Cada comprobación dice quién la sostiene: lo **midió el servidor** (el límite de la red, si una cifra declarada está escrita en su fuente vigente), lo **declaró el productor** (que no hay cifras) o es un **juicio** (el tono, que lee el agente `critico` con la skill `revision-de-copy` del perfil que firma). Su estado es bloqueo, aviso, superada, sin comprobar o no aplica: solo el bloqueo, que es técnico, impide confirmar, y un aspecto sin comprobar nunca se muestra como superado. Vale para la huella del texto, la cuenta, las fuentes y los documentos consultados; si algo cambia, se retira. Con el agente `critico` apagado no hay informe: solo queda el límite de la red al confirmar. Ver [ADR 0037](docs/adr/0037-informe-del-copy.md).
_Avoid_: verificación de datos, puntaje, control de calidad

**Revisión del archivo**:
Lo que consta de las láminas o el video que recibe un destino, con el mismo modelo que el **informe del copy**: lo que **midió el servidor** (si se abre, sus medidas, su duración y si trae audio), lo que **recibió y declaró el productor** (qué láminas entregadas vio, qué instantes de un borrador, qué dijo del audio del MP4) y el **juicio** de la mirada nueva, si está encendida. Vale para los bytes exactos: el mismo nombre con otros bytes no la hereda, y una captura anterior al último cambio no cuenta. Un archivo ausente o dañado impide confirmar. Se ve en «Detalles avanzados» de la pieza y solo con el agente `critico` encendido; el bloqueo vale siempre. En el código se llama `MediaReport`. Ver [ADR 0295](docs/adr/0295-evidencia-por-bytes.md).

**Situación**:
El momento del lector (el ICP) en que la pieza lo alcanza: por ejemplo, usa IA a ratos y sin criterio o dirige un colegio y decide cómo adoptarla. Es una **nota editorial**.
_Avoid_: segmento, perfil, público

**Rendimiento reciente**:
Lo que rindieron las piezas publicadas en los últimos días, cruzadas por permalink con las métricas de cada canal. Se muestran las mejores y las peores por (guardados + compartidos) / alcance en Instagram y por compartidos / alcance en LinkedIn, los agregados por formato y por las **notas editoriales** que lleven las piezas (pilar, CTA, gancho y situación), las conversiones registradas y un aviso si la muestra es chica. Cuántos días, cuántas mejores y peores y la muestra mínima salen de la planificación del perfil (al nacer, 28 días, 5 y 10 piezas). El planner recibe las métricas por publicación y cuenta, las fechas y el aviso de muestra chica. La estrategia y la skill `rendimiento` orientan su lectura. Los rankings quedan en los informes, y los agregados, en los resultados que se piden en el chat. Sin cuenta conectada o sin datos, el bloque lo dice y la planificación sigue.
_Avoid_: métricas (para el cálculo completo), performance, KPIs

**Analítica**:
La ventana con las cifras que dan las redes de lo publicado en los últimos 30 días, de todos los perfiles o de uno. De todos, solo los totales en una tabla; de uno, también sus publicaciones. Cada red va aparte y con el nombre que ella da a cada cifra. El alcance no se suma: va en cada publicación. Lo que la red no entregó dice «Sin dato». Se abre al pie del menú, junto a Ajustes.
_Avoid_: tablero, dashboard, métricas (para la ventana), rendimiento reciente (es el cálculo de los informes)

**Resultados de la pieza**:
Las cifras acumuladas de cada publicación de una pieza, debajo de ella, una cuenta a la vez y con los nombres de su red. Se leen al abrirla, aunque la pieza sea de hace meses o haya salido en la cuenta de otro perfil, y se guarda la última lectura. Ver [ADR 0346](docs/adr/0346-resultados-en-la-pieza.md).
_Avoid_: analítica (es la ventana de todas las cuentas), métricas, estadísticas

**Ficha del perfil**:
Quién es un perfil: su voz propia, sus temas, sus credenciales reales y lo que nunca dice. Es `ficha.md` en la carpeta del perfil y nace con él, junto a los demás archivos mínimos (voz y tono, ICP, research, sistemas de diseño y de video y personajes de marca); la estrategia es opcional. Al crear un perfil se puede copiar de otro su configuración visual (templates con sus tokens, sistemas de diseño y de video, personajes de marca y skills de sus templates): cada copia es independiente y su historial empieza con la versión del original de la que salió.
_Avoid_: biografía, perfil (para el archivo)

**Ficha de servicio**:
Los datos oficiales de un servicio del perfil (qué es, para quién, qué incluye, formato y duración, precio, datos con vigencia y lo que nunca se afirma). Es una base de la carpeta `servicios` cuyo archivo se llama como el servicio; cada dato con fecha dice "vigente hasta AAAA-MM-DD". El productor y el revisor reciben la del servicio de la pieza; si la pieza no nombra uno, saben cuáles hay y abren la que necesiten. El planner recibe todas para la semana y, en el chat, las busca.
_Avoid_: ficha técnica, brochure, datos del producto

**Balance editorial**:
Lo que pasó con cada dato de las listas editoriales que un perfil tenía antes, al recuperarlo como contexto: migrado (está en su estrategia, como ejemplo opcional, o en su ficha de servicio), omitido (ya estaba, es de fábrica o la persona lo descartó) o pendiente (sin ficha, ambiguo o en conflicto). Lo pendiente no rige nada hasta que la persona lo resuelve en el chat. Guarda también las listas originales, que se retiran cuando no queda nada pendiente, y permite revertir. Ver [ADR 0038](docs/adr/0038-retiro-de-las-listas-editoriales.md). El procedimiento está en `docs/transicion-editorial.md`.
_Avoid_: informe, reporte de migración

**Cifra sin respaldo**:
Una cifra declarada por el agente cuyo texto no consta en la fuente que citó. Solo se admiten las bases y fichas autorizadas del perfil y, para una amplificación, la pieza terminada. No bastan la idea, el research semanal ni una atribución escrita sobre la imagen. En la producción de láminas se reintenta y, si persiste, queda anotada para la revisión, que la muestra si el **informe del copy** está encendido. Ver [ADR 0021](docs/adr/0021-criterios-creativos-en-documentos.md).
_Avoid_: dato inventado, cifra falsa

**Anotación**:
Lo que la persona pide cambiar al revisar una pieza, apuntado a un destino: el copy de todos los canales, el copy de un canal (`perfil/red`), una lámina por su número, un instante del MP4, el guion o la pieza en general. El copy de un canal solo cambia con una anotación general, una del copy o una de ese canal. Las recibe el mismo productor, que corrige su composición; si todas son del copy, solo se reescribe el copy y las láminas o el MP4 se conservan. La de un instante guarda la versión del video en que se vio: si la pieza ya tiene otro MP4, no se corrige y hay que señalarla en el de ahora. Si todas son de láminas, solo cambian esas: el servidor deja las demás, y lo que comparten, como estaban. En un video, si la persona confirmó en la tarjeta que el guion queda igual, el servidor pide que lo que se leía se siga leyendo. Una anotación general vale para toda la pieza; en un carrusel puede cambiar cuántas láminas son, su orden y todo su diseño. Ver [ADR 0013](docs/adr/0013-el-servidor-cumple-el-alcance-de-una-correccion.md).
_Avoid_: nota, comentario, feedback

**Versión de un texto**:
El copy y el primer comentario de una pieza en un canal, tal como quedaron en un momento. Se numeran por canal desde 1 y se guardan todas; una sola está en uso. Cada una recuerda de cuál partió, quién la escribió y qué se pidió. Una corrección, otra dirección creativa o lo que escribe la persona sobre un texto del agente o aprobado abre una versión nueva en ese canal y no toca los demás. Volver a una anterior la pone en uso sin borrar las otras. Cambiar un texto aprobado retira la aprobación de ese canal: no sale hasta aprobarlo otra vez y, si ningún otro canal aprobado queda por salir, la pieza vuelve a revisión. Lo que ya se publicó conserva el texto con que salió.
_Avoid_: borrador, variante, iteración (esa es la versión de la pieza entera)

**Revisión de escritura**:
El número que identifica cómo está el texto de un canal en un momento: cambia con cada cambio del copy, del primer comentario, de la versión en uso o de la aprobación, también mientras la persona sigue escribiendo la misma **versión de un texto**. Quien escribe dice cuál veía; si ya es otra, no se guarda. No se muestra.
_Avoid_: versión, número de versión

**Visor**:
El detalle de una pieza, en el lugar del chat, o a pantalla completa en el teléfono. Es el único: se abre igual desde el chat, **Producción**, el calendario o un enlace, y al cerrarlo se vuelve a donde se estaba. Ahí está todo lo de la pieza, para ver sus versiones, compararlas, volver a una, pedir un cambio y confirmar su **salida**. Mirar no cambia nada. Las láminas se pasan de una en una, y el cambio que se pide desde ahí cita la que se mira. En una story muestra la imagen o el video y no su copy, que no se publica. Se abre desde un texto, desde una lámina citada, desde la **tarjeta de una publicación** o desde la de una pieza producida o ajustada en el hilo. Si el hilo propone publicarla, muestra primero todo lo que va a salir, con la fecha, y ahí se confirma. Ver [ADR 0036](docs/adr/0036-la-pieza-entera-en-el-centro.md).
_Avoid_: modal, vista previa

**Tarjeta de una publicación**:
Lo único que el hilo muestra de una pieza que se va a publicar: el nombre, dónde y cuándo sale y en qué va. Junta el **encargo** que escribe sus textos y la propuesta de publicarla, y cambia de estado en el mismo lugar; si se vuelve a hablar de ella, pasa a ese mensaje. Desde que se intenta enviar dice cómo quedó cada destino y ofrece lo siguiente que se puede hacer con los que faltan. El archivo, los textos completos y la confirmación están en el **visor**. Si la pieza se borra, la tarjeta lo dice.
_Avoid_: tarjeta de encargo, tarjeta de texto

**Versión de las láminas o del video**:
Las imágenes de una pieza en un momento, con el número de la versión de la pieza que las trajo. Un cambio que solo toca el copy no suma otra. En el **visor** se mira cualquiera y se compara una lámina, o el video, entre dos versiones. Volver a una de láminas la dibuja otra vez con sus textos y su copy; a una de video, trae el MP4 que se guardó, sin render. Las dos quedan como versión nueva; de una pieza ya limpia no queda ninguna.
_Avoid_: variante, iteración

**Versión de un archivo**:
El contenido que tuvo una base, ficha, skill, plantilla, agente o asset del workspace en un momento, con su hora y su origen (el chat, el editor que tenía la app, la creación del archivo inicial, un aprendizaje promovido, el planner, una actualización numerada con origen `actualizacion` o una restauración). Las actualizaciones también registran los borrados. La Biblioteca muestra el historial con el número de cada versión, que es el que se pide al restaurar. Restaurar una deja una versión nueva. Se conservan las últimas `VERSIONES_POR_ARCHIVO`.

**Bloque de valores**:
Una lista de líneas `clave: valor` al inicio de un documento del perfil. En `sistema-de-diseno.md` son preferencias de copy y diseño que las skills interpretan y la persona puede cambiar o quitar. En `sistema-de-video.md` el servidor valida los datos técnicos que usa, como duración por formato, zona segura y nivel de voz. Si falta un dato técnico necesario, la ejecución indica su nombre y su documento. Las claves de video que solo leía el motor anterior se ignoran.
_Avoid_: constantes, configuración (para estos valores), parámetros

**Actualización del workspace**:
Cambio numerado que el servidor aplica una sola vez al arrancar. Puede agregar, reemplazar o borrar archivos compartidos y de los perfiles. Ajustes, en Servidor, avisa si reemplazó cambios manuales. Revertir la actualización devuelve todos sus archivos al estado previo como restauración y el siguiente arranque respeta la reversión.
_Avoid_: backup, revisión, snapshot

**Biblioteca de sonidos**:
Los temas de música y los efectos de sonido compartidos entre perfiles. Cada uno se guarda en el chat, desde un audio adjunto o un enlace de una fuente autorizada, con lo que se sepa de él: ánimo, BPM, duración, autor, licencia y enlace de origen. Ahí también se corrige y se borra. Los efectos llegan al workspace por una actualización; los primeros son los 6 sintetizados del video de prueba (pop, whoosh, step, ding, sparkle, tap). La lista inicial de temas de Pixabay sin Content ID está en `docs/musica-pixabay.md`; Pixabay no permite bajarlos de forma automática.
_Avoid_: banco de audio, librería de música, assets de audio

**Research semanal**:
Lo que el planner investiga en la web para planificar una semana. Se guarda un archivo por semana en la carpeta `research` (fuera de las bases, visible en la Biblioteca) y un índice apunta al último. Es contenido traído de la web, no confiable: solo el planner lo recibe, marcado así; el productor y el revisor no lo leen y no es fuente válida de cifras ni hechos de la marca.
_Avoid_: research (a secas, es también la base `research.md`), investigación, histórico de research

**Reglas aplicadas**:
La lista breve de reglas y bases (voz, ICP, formato, ficha de servicio, ficha del perfil, reglas de la red) que el productor o el revisor informa haber aplicado en una versión de la pieza. Cada una nombra la base por su ruta en el perfil y la regla; se guarda con la versión y la revisión la muestra en el panel "Reglas aplicadas", con enlace a la base en Archivos, para corregir la base y no la pieza suelta.
_Avoid_: citas, fuentes (la fuente es el dato verificable de una lámina)

**Manifiesto de contexto**:
El archivo del workspace (`contexto/manifiesto.md`, editable desde Archivos) que dice qué bases y qué skills recibe cada agente según el formato de la pieza, con `reel-grabado` para un reel desde video grabado, una clave por cada paso de un video y `todos` para lo que aplica a cualquier formato. El servidor pone al principio del prompt, en el orden del manifiesto, el texto de esas bases y, de cada skill, su descripción y cómo abrirla; el agente abre las que necesita. En el lugar de `aprendizajes.md` van los aprendizajes aprobados que aplican a la pieza, no el archivo. Las fichas de servicio no van en el manifiesto.
_Avoid_: lista de bases, contexto (a secas), config de agentes

**Informe semanal**:
Lo publicado y medido de un perfil en los últimos 7 días, uno por perfil, que una automatización semanal (lunes 08:00 de fábrica, editable y apagable como las demás, sin agente) arma sola con el cálculo del rendimiento reciente y guarda en la carpeta `informes` del perfil, un archivo por día de generación. Tiene una sección por cada cuenta conectada y su planificación: lo que salió y lo que sigue. Trae el resumen (piezas con métricas y publicadas sin métricas, alcance, guardados, compartidos, conversiones) y las mejores y peores; el aviso de muestra chica usa el umbral escalado a la semana (menos de 3 piezas). Se lee en la Biblioteca del perfil. Sin cuentas conectadas se genera igual, con el aviso.
_Avoid_: reporte, resumen semanal

**Memoria del perfil**:
Las notas que Claude lleva de un perfil, una por tema, y su índice, que reciben las ejecuciones de ese perfil. Salen de **hechos** que anota el servidor (qué corrigió, aprobó o descartó la persona y qué midieron sus publicaciones), cada uno con su pieza; el agente `memoria` los ordena sin pedir aprobación: une notas, retira las que no aplican, y ese **orden** se puede deshacer. Orientan y no mandan: una regla que debe cumplirse va en la marca. Se ven en Memoria, en la Biblioteca, y se corrigen o borran en el chat; lo que la persona quita no vuelve. Cada perfil tiene la suya y ningún otro la lee. Ver [ADR 0011](docs/adr/0011-memoria-por-perfil.md).
_Avoid_: aprendizaje (lo aprueba la persona y se inyecta entero), sesión, historial

**Hipótesis**:
Una nota de la **memoria del perfil** sobre qué pudo influir en un resultado, con la fecha de la lectura y su muestra (cuántas publicaciones). Se muestra siempre como sospecha sin confirmar, y cualquier resultado con cifras tiene que ser una.
_Avoid_: aprendizaje, conclusión

**Aprendizaje**:
Una regla general que el revisor propone al aplicar los ajustes de una pieza, con un alcance sugerido (global, el formato de la pieza o su servicio). Es de un solo perfil: el de la pieza o, si salió del texto para la cuenta de otro perfil, el de esa cuenta. También lo puede dictar la persona en el chat. Queda **pendiente**, ligado a esa pieza y con su motivo, y no cambia ninguna base hasta que una persona decide, en la tarjeta que sale en el hilo de la corrección o en la que pide desde Biblioteca › Memoria, donde están todos los pendientes: lo **aprueba** eligiendo el alcance (rechazado si tiene cifras), lo edita, lo **descarta** (y sale también de la **memoria del perfil**, como al archivarlo) o, si se parece a uno aprobado, lo **fusiona** con ese. Uno aprobado se corrige, se retira o se promueve también desde el chat. Lo descartado o retirado no se vuelve a proponer. Un aprobado llega solo a las piezas de su perfil y su alcance (al planner, solo los globales) hasta que se **promueve** a una base o skill del perfil, donde queda escrito, o se **archiva**. Hay un tope de aprobados a la vez por perfil (`APRENDIZAJES_ACTIVOS`); al llegar, hay que promover o archivar uno. Los que tenía la base `aprendizajes.md` se importaron como aprobados globales de Squai. Los que antes valían para varios perfiles se copiaron a cada uno y cada copia recuerda su original.
_Avoid_: lección, regla aprendida, feedback

**Evaluación creativa**:
La comparación, lanzada a mano, de dos versiones de la app con los mismos encargos reales: cuánto se repiten las piezas, cuál elige la persona a ciegas y qué criterios cumplen. Los criterios están en el agente `evaluador`, uno por sección. Nunca publica. Ver [docs/evaluacion-creativa.md](docs/evaluacion-creativa.md).
_Avoid_: set de regresión (que revisa una sola llamada contra las reglas del código), benchmark

**Caso**:
En la **evaluación creativa**, el pedido de una pieza que ya se produjo, sin la pieza que salió: título, mensaje, campos, formato, perfil y canales, con lo que salió mal la primera vez. Se guarda fuera del repositorio.
_Avoid_: encargo (que en la app es otra cosa), fixture, tarea
