# Los límites de los agentes

Todo lo que el servidor le impide, le recorta o le exige a un agente, con su motivo. Hay cuatro motivos válidos:

- **Seguridad:** protege los datos, las cuentas o el servidor.
- **Permiso:** la decisión es de una persona.
- **Costo:** gasta tokens, dinero o tiempo de la cola.
- **Técnico:** sin él algo no funciona.

Un límite que no tenga uno se retira. Lo que se decide mirando la pieza (cuántas láminas, qué tamaño, qué estructura) no es un límite del servidor: va en la marca, en una skill o en el encargo.

**Cuándo repasarla:** al cambiar de modelo, al cambiar la versión de Claude Code y al agregar un límite. Un límite puesto porque un modelo anterior fallaba puede sobrar en el siguiente. Quien repasa prueba sin cada límite de costo con la [evaluación creativa](evaluacion-creativa.md) antes de decidir.

## Por agente

Van en el frontmatter de cada archivo de `.claude/agents` y se cambian ahí o pidiéndolo en el chat, sin tocar el código. Sin ellos rige el valor del servidor.

| Límite | Dónde | Motivo |
| --- | --- | --- |
| `tools`: qué herramientas declara. La consola y escribir archivos no se declaran: las da la app con una carpeta de trabajo | `src/server/workspace.ts` · `SAFE_TOOLS` | Seguridad |
| `Agent(nombre)`: a quién puede pedir ayuda | `src/server/workspace.ts` · `SUBAGENT` | Costo: cada ayudante gasta del mismo presupuesto |
| `model` y `effort` | `src/server/workspace.ts` · `EFFORTS` | Costo |
| Un mensaje del chat solo elige modelo y esfuerzo de la lista comprobada con la versión instalada; con otra versión no hay lista | `src/server/claude-models.ts` · `CLAUDE_MODELS` | Seguridad: nada del chat llega como argumento a Claude Code |
| Si Claude informa un modelo que no es el elegido, la respuesta se detiene | `src/server/claude.ts` · `otherModel` | Permiso: con qué modelo se responde lo decide la persona |
| Un modelo que no recibe imágenes o PDF no los recibe | `src/server/models.ts` · `checkChoice` | Técnico |
| `maxTurns` | `src/server/workspace.ts` · `maxTurns` | Costo |
| `maxMinutes`: 20 si no lo dice, también en el chat; 10 en un encargo del chat y siempre 5 al responder sobre una pieza ya entregada (`src/server/piece-letters.ts` · `ANSWER_MINUTES`) | `src/server/claude.ts` · `DEFAULT_MINUTES` | Costo: ocupa su lugar en la cola |
| `maxBudgetUsd`; sin él, `AGENT_MAX_BUDGET_USD` | `src/server/claude.ts` · `maxBudgetUsd` | Costo |
| Sin memoria propia en el archivo del agente | `src/server/workspace.ts` · `La memoria es de cada perfil` | Seguridad: un agente trabaja para varios perfiles |

Al llegar a un tope el trabajo de la pieza queda guardado y «Reintentar» continúa desde ahí: la carpeta, los borradores y la conversación. La planificación de la semana y los encargos del chat no son de una pieza y empiezan de nuevo. Una investigación con lista de fuentes sí conserva lo que ya leyó.

## Permisos

| Límite | Dónde | Motivo |
| --- | --- | --- |
| Lo que no está permitido se niega sin preguntar | `src/server/claude.ts` · `dontAsk` | Seguridad: no hay nadie mirando la consola |
| Trabaja en una sala donde solo existen su perfil, lo General y las carpetas de su trabajo; sin bubblewrap en el servidor quedan solo los permisos, y se avisa al arrancar | `src/server/sala.ts` · `inSala` | Seguridad: la base y las claves no dependen de que Claude Code respete una regla ([ADR 0367](adr/0367-claude-en-una-sala.md)) |
| La consola solo existe en la sala, en el chat y en los encargos que no son de un especialista propio; escribe solo en su carpeta y no lee las sesiones de otros hilos | `src/server/claude.ts` · `consoleSettings` | Seguridad ([ADR 0368](adr/0368-consola-en-el-chat.md)) |
| La carpeta de trabajo de un hilo se borra al mes sin uso | `src/server/work-folders.ts` · `IDLE_DAYS` | Costo: ocupa el disco del servidor |
| Lo que corre en la sala sale a internet y no a esta máquina ni a su red | `src/server/public-proxy.ts` · `publicAddress` | Seguridad |
| No recibe las claves de la app | `src/server/sala.ts` · `PASSED` | Seguridad |
| Quien lee la web no abre direcciones de esta máquina | `src/server/claude.ts` · `INTERNAL_HOSTS` | Seguridad |
| Lee su perfil y lo General, nunca otro perfil ni lo privado del servidor | `src/server/isolation.ts` · `deniedReads` | Seguridad |
| Escribe solo en la carpeta de su pieza, en la de su hilo o encargo, o en la copia de las notas que ordena | `src/server/claude.ts` · `WRITE_TOOLS` | Seguridad |
| Quien compone la pieza no tiene web; quien solo escribe borradores, sí | `src/server/claude.ts` · `NETWORK_TOOLS` | Seguridad: una página ajena podría dictar lo que se publica |
| Quien piensa ideas, investiga, planea o escribe un texto trabaja con la web y la consola, y nada de lo que tiene actúa sobre la app: solo devuelve una respuesta | `src/server/claude.ts` · `noTools` | Seguridad: lo que diga una página no puede crear, cambiar ni publicar nada |
| Un especialista propio solo declara la web y la ayuda de `explorador`; lo demás se lo da el servidor | `src/server/workspace.ts` · `SPECIALIST_TOOLS` | Seguridad: su archivo lo escribe un agente y lo confirma una persona |
| Quien ayuda a un especialista propio consulta con las mismas herramientas de la app y nada del disco | `src/server/claude.ts` · `delegates` | Seguridad |
| Cada encargo del chat tiene un agente que existe | `src/server/attendants.ts` · `attendantsProblem` | Técnico: sin él nadie lo haría |
| Una fuente solo se cita si se leyó o apareció en una búsqueda de esa ejecución | `src/server/web-sources.ts` · `webSources` | Técnico: sin eso la persona recibe direcciones inventadas |
| Sin consola, el coordinador no navega: abre los enlaces que envió la persona en ese hilo, y ninguno más | `src/server/links.ts` · `sentLink` | Seguridad: sin sala, una página podría pedirle visitar otra con lo que alcanza a leer |
| De un video de YouTube solo se lee su ficha pública: título y canal | `src/server/links.ts` · `youtubeCard` | Técnico: su página no trae el video, y YouTube no deja bajarlo ni sacar sus subtítulos sin ser su dueño ([ADR 0022](adr/0022-videos-y-youtube-en-el-chat.md)) |
| Quien responde sobre una pieza ya entregada solo lee: el cambio es otra ejecución | `src/server/piece-letters.ts` · `tools` | Permiso: lo que la persona tiene por aprobar no cambia mientras conversa |
| Sin consola, un encargo solo lleva enlaces de la persona o de las fuentes del hilo | `src/server/links.ts` · `checkLinks` | Seguridad: quien lo recibe sí navega |
| Un enlace a la red del servidor no se abre, tampoco por una redirección | `src/server/links.ts` · `publicAddress` | Seguridad |
| Un plan no crea piezas: las crea la persona al elegir, y publicarlas es otro paso | `src/server/plans.ts` · `createPieces` | Permiso |
| Una skill no ejecuta comandos ni hooks | `src/server/claude.ts` · `disableSkillShellExecution` | Seguridad |
| Un ayudante no escribe ni tiene más permisos que quien lo llama | `src/server/claude.ts` · `helperOverrides` | Seguridad |
| El ayudante de Claude Code que lee páginas no se usa: el agente lee con `WebFetch` | `src/server/claude.ts` · `NO_WEB_HELPER` | Técnico: con él, quien no tiene `Agent` se queda sin leer la web |
| No existen los agentes ni las skills que trae Claude Code | `src/server/claude.ts` · `CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS` | Seguridad: no pasan por estos permisos |
| Los subagentes solo con la versión comprobada de Claude Code | `src/server/claude-version.ts` · `CHECKED_VERSION` | Seguridad: su herencia de permisos se probó en esa |
| Una sesión no pasa a otra pieza, perfil ni agente | `src/server/session-store.ts` · `piece_sessions` | Seguridad |
| Ninguna ejecución escribe en la memoria del perfil: la guarda el servidor | `src/server/isolation.ts` · `deniedWrites` | Seguridad: quien lee la web dejaría instrucciones para las piezas siguientes |
| Quien ordena la memoria solo ve los hechos y una copia de las notas | `src/server/memory-run.ts` · `withoutMemory` | Seguridad |
| Una nota dice de qué pieza del perfil sale y no lleva enlaces ni etiquetas | `src/server/memory-notes.ts` · `noteProblem` | Seguridad |
| Un resultado con cifras se anota como hipótesis, con fecha y muestra | `src/server/memory-notes.ts` · `RESULT` | Permiso: qué es un hecho lo decide la persona |
| Lo que la persona quitó de la memoria no vuelve | `src/server/memory-notes.ts` · `returning` | Permiso |
| Aprobar, publicar y cambiar la marca | `src/server/proposals.ts` · `confirm` | Permiso |
| Guardar un diseño o cambiar su contexto requiere confirmación. Un nombre repetido exige elegir otro o indicar qué plantilla actualizar | `src/server/plantillas-acciones.ts` · `requireFreeName` | Permiso |
| Solo se guardan diseños cuyos archivos externos están en la Biblioteca | `src/server/plantillas-acciones.ts` · `designOf` | Seguridad |
| Un cambio no puede perder las láminas ni repetir archivos | `src/server/plantillas.ts` · `designProblem` | Técnico |
| No se produce un post o carrusel si falta una plantilla citada | `src/server/proposals.ts` · `produce` | Permiso |
| Al abrir una plantilla se muestran hasta 4 imágenes | `src/server/catalog.ts` · `SHOWN` | Costo |
| Un aprendizaje queda pendiente | `src/server/learnings.ts` · `propose` | Permiso |
| Guardar, corregir, retirar o promover un aprendizaje desde el chat espera la confirmación de la persona | `src/server/learning-cards.ts` · `saveLearning` | Permiso |
| Un archivo terminado no se produce ni se edita | `src/server/lifecycle.ts` · `FINAL` | Permiso: la persona pidió publicarlo tal cual |
| Un archivo terminado no se confirma mientras falte un dato de algún destino | `src/server/final-files.ts` · `missing` | Permiso: la persona aprueba lo que ve completo |
| El archivo cumple lo que admite cada red; la red que no recibe la imagen original recibe una copia en JPG, y la tarjeta lo dice | `src/server/final-files.ts` · `fileProblem` | Técnico: la red lo rechazaría |
| Un video terminado se corta o se convierte solo cuando la persona confirma su tarjeta | `src/server/final-video.ts` · `adaptVideo` | Permiso: el archivo es suyo |
| Un tramo dura lo que recibe cada uno de sus destinos | `src/server/final-video.ts` · `cutOf` | Técnico: la red lo rechazaría |

## Composición

| Límite | Dónde | Motivo |
| --- | --- | --- |
| Las láminas se dibujan sin red ni scripts, y solo con archivos de la carpeta | `src/server/render.ts` · `slidesRenderer` | Seguridad: es código escrito por un agente |
| Los videos se componen sin red | `src/server/engines.ts` · `FOLDER_POLICY` | Seguridad |
| La medida la dice la composición: lados de 320 a 4096 px y, si sale en Instagram, de 4:5 a 1.91:1. Una story, 1080×1920 | `src/server/laminas.ts` · `sizeProblem` | Técnico: lo que se puede dibujar y lo que acepta la red |
| La foto de una story se abre antes de hacerla; una dañada no crea ni cambia la pieza | `src/server/photo-stories.ts` · `run` | Técnico: el error saldría al final, con la pieza ya empezada |
| El texto de una story no se corrige como un copy | `src/server/coordinator-tools.ts` · `corregir_texto` | Técnico: una story sale sin copy; el aviso dice con qué se cambia lo que se ve |
| Una story de foto se hace con su foto, no con la producción de siempre | `src/server/proposals.ts` · `composesOnPhoto` | Técnico: sin foto no hay sobre qué componer; el aviso dice con qué se hace |
| 20 s para dibujar una lámina | `src/server/render.ts` · `SLIDE_TIMEOUT_MS` | Técnico: una página que no carga detiene la cola |
| 15 min para una herramienta de la app | `src/server/claude.ts` · `TOOL_TIMEOUT_MS` | Técnico: Claude Code corta a los 60 s |
| Tres entregas que no se pueden renderizar terminan el intento | `src/server/agents.ts` · `FOLDER_ATTEMPTS` | Costo: el trabajo queda y se puede reintentar |
| 12 momentos de un video de referencia por llamada, sin tope de llamadas | `src/server/referencias.ts` · `MAX_MOMENTS` | Costo: cada imagen gasta tokens |
| Tres fotos de archivo por encargo | `src/server/laminas.ts` · `MAX_PHOTOS` | Costo: cada una es otra búsqueda |
| 12 turnos, 10 minutos y 1 dólar por búsqueda de foto | `src/server/agents.ts` · `PHOTO_LIMITS` | Costo |
| Las fotos de archivo salen de hosts HTTPS autorizados con licencia declarada | `src/server/config.ts` · `licensedPhoto` | Permiso: solo las fuentes que habilita el operador |
| El copy admite 2.200 caracteres en Instagram y 3.000 en LinkedIn | `src/server/domain.ts` · `MAX_CAPTION` | Técnico: límites por destino documentados en el ADR 0021 |
| Las cifras declaradas se contrastan con su fuente | `src/server/figures.ts` · `unsupportedFigures` | Técnico: comprobar que la fuente existe y contiene el dato |
| Los sonidos salen de fuentes con licencia comprobada | `src/server/config.ts` · `soundSources` | Permiso: se publican con fines comerciales |
| Tres rondas para buscar audio | `src/server/agents.ts` · `SEARCH_TURNS` | Costo |
| Un texto aprobado que no se ve en su lámina se le avisa una vez; no la detiene | `src/server/laminas.ts` · `missingTexts` | Permiso: la persona aprobó esas palabras |
| Al cambiar solo la composición se conservan los textos y el copy que tenía la pieza | `src/server/agents.ts` · `changeBrief` | Permiso: la persona no pidió otras palabras |
| Al corregir algunas láminas, las demás y los archivos que comparten vuelven a como estaban | `src/server/composicion.ts` · `restoreExcept` | Permiso: la persona solo pidió cambiar esas |
| Un carrusel lleva hasta 10 láminas en Instagram y 300 en LinkedIn | `src/server/domain.ts` · `MAX_SLIDES` | Técnico: lo que acepta cada red |
| La mirada nueva viene apagada y da un solo turno más | `src/server/agents.ts` · `freshLook` | Costo |
| La mirada nueva lee una vez cada texto por salir y no pide otro turno | `src/server/copy-judgement.ts` · `reviewCopies` | Costo |

## Lo que recibe

| Límite | Dónde | Motivo |
| --- | --- | --- |
| Las últimas 8 piezas, con 240 caracteres por parte (`EXCERPT`) | `src/server/recientes.ts` · `RECENT_PIECES` | Costo: las demás se buscan |
| 12.000 caracteres al abrir un documento o un enlace desde el chat | `src/server/catalog.ts` · `OPEN_CHARS` | Costo: sigue en la página siguiente |
| 3 MB, 20 segundos (`PAGE_TIMEOUT_MS`) y 5 redirecciones (`MAX_REDIRECTS`) por enlace | `src/server/links.ts` · `PAGE_BYTES` | Técnico: una página que no termina detiene la respuesta |
| Las ideas de un plan, hasta el tope por planificación del perfil (`max_pieces`) | `src/server/plans.ts` · `max_pieces` | Costo: se cambia en Ajustes, en cada perfil |
| 3,5 MB por imagen y 20.000 caracteres por SVG | `src/server/resource-tools.ts` · `MAX_IMAGE_BYTES` | Técnico: el tope de Claude por imagen |
| 60.000 tokens para seguir en la sesión del hilo cuando cambian piezas, y solo mientras el proveedor la conserva en caché: 5 minutos (`DEFAULT_CACHE_MINUTES`) si no dice cuánto | `src/server/chat.ts` · `SESSION_TOKENS` | Costo: más grande o ya fuera de caché, releerla cuesta más que rehacerla |
| 40.000 caracteres de lo anterior del hilo al rehacer su sesión, con los adjuntos incluidos: hasta 14.000 de encargos con su detalle (`WORK_CHARS`) y 8.000 del registro del hilo (`RECORD_CHARS`) | `src/server/thread.ts` · `THREAD_CHARS` | Costo: lo demás se lee por referencia |
| Los 20 encargos y propuestas más recientes del hilo, y 300 caracteres por texto en el registro (`MAX_EXCERPT`) | `src/server/thread.ts` · `MAX_WORK` | Costo: lo demás se lee en su mensaje |
| Del trabajo de una pieza, 4.000 caracteres por informe, por pedido y por mensaje, y 800 de lo que encontró cada subagente (`HELPER_CHARS`), con los últimos 10 mensajes que se cruzaron con la persona (`MAX_LETTERS`) | `src/server/work-reading.ts` · `REPORT_CHARS` | Costo: solo se lee al buscarlo, una versión a la vez |
| Sin consola, de los adjuntos anteriores del hilo se abren los textos y las imágenes; un PDF solo llega con el mensaje que lo adjunta. Con ella, todos están en su ruta | `src/server/coordinator-tools.ts` · `openAttachment` | Técnico: el resultado de una herramienta lleva texto e imágenes |
| Un video adjunto llega como fotogramas y transcripción, cuando el coordinador los pide | `src/server/final-file-look.ts` · `watchAttachment` | Técnico: Claude recibe imágenes, texto y PDF, no video ni audio |
| 3 minutos para transcribir un video dentro de una respuesta del chat | `src/server/final-file-look.ts` · `LISTEN_MS` | Técnico: la respuesta entera dura 5; pasado ese tiempo todavía puede mirarlo |
| Un formato que la app no conoce se adjunta o se entrega hasta 50 MB; los demás, hasta lo que admite su formato | `src/server/attachments.ts` · `PACK_MAX_BYTES` | Técnico ([ADR 0369](adr/0369-cualquier-archivo-en-el-hilo.md)) |
| 10 archivos entregados por respuesta | `src/server/domain.ts` · `MAX_ATTACHMENTS` | Técnico |
| El coordinador solo entrega archivos de su carpeta de trabajo, nunca un enlace | `src/server/work-folders.ts` · `takeOut` | Seguridad: los lee la app, que sí ve la base y las claves |
| 20 MB y 200.000 caracteres de adjuntos por turno; lo que no cabe se abre en su ruta | `src/server/attachments.ts` · `TURN_BYTES` | Técnico |
| Una respuesta con la forma que la app guarda | `src/server/agents.ts` · `withContract` | Técnico |
| Un reintento si la respuesta no se puede guardar | `src/server/agents.ts` · `MAX_ATTEMPTS` | Costo |
| Una pieza a la vez, tres respuestas del chat, dos encargos y un orden de la memoria | `src/server/queue.ts` · `LANES` | Técnico: comparten la memoria y el procesador del servidor |
| 60 notas por perfil, con 200 caracteres de descripción (`MAX_DESCRIPTION`) | `src/server/memory-notes.ts` · `MAX_NOTES` | Técnico: Claude Code lee hasta 200 líneas o 25 KB del índice |
| 4.000 caracteres por nota | `src/server/memory-notes.ts` · `MAX_NOTE` | Costo: cada tema en la suya |
| La memoria de un perfil se ordena con 10 minutos de quietud y una vez por hora; tras un fallo, al día siguiente | `src/server/memory-run.ts` · `REST_MS` | Costo: una ejecución por corrección sería demasiado |
| 40 hechos por orden, y los 60 últimos textos que quitó la persona | `src/server/memory-run.ts` · `MAX_FACTS` | Costo: los demás hechos van en el siguiente |
| 600 caracteres por texto en un hecho, y 300 del resumen de un orden (`MAX_SUMMARY`) | `src/server/memory-facts.ts` · `TEXT_CHARS` | Costo: alcanza para ver qué cambió |
| Una nota que no se puede guardar vuelve una sola vez al agente | `src/server/memory-run.ts` · `Notas por corregir` | Costo |
| Las métricas se comparan una vez por semana, con 30 publicaciones | `src/server/memory-facts.ts` · `MEASURED_EVERY_MS` | Costo |
| Tres intentos de una ejecución que falló, con 10 minutos de espera | `src/server/queue.ts` · `RETRY_MINUTES` | Costo |
| 4.000 caracteres y 10 referencias por encargo | `src/server/assignments.ts` · `MAX_BRIEF` | Costo: lo demás se busca |
| 8.000 caracteres y 10 referencias por mensaje; 100 piezas y 20 publicadas del perfil en el chat | `src/server/chat.ts` · `MAX_TEXT` | Costo: lo demás se busca |
| 400 caracteres por nota de avance | `src/server/activity.ts` · `NOTE_CHARS` | Técnico: una nota es una o dos frases; lo que se pase se corta solo en el hilo |
| 5 encargos por mensaje del chat, también los que escriben el copy de un archivo terminado | `src/server/assignments.ts` · `MAX_PER_MESSAGE` | Costo |
| 10 fuentes en una investigación con lista | `src/server/research.ts` · `MAX_SOURCES` | Costo: todas llegan juntas a quien responde |
| 24.000 caracteres guardados de cada fuente de esa lista | `src/server/research.ts` · `MAX_TEXT` | Costo: todas llegan juntas a quien responde |
| Esa investigación gasta y dura, sumando lo que se retome, hasta dos ejecuciones completas de su agente | `src/server/research.ts` · `FULL_RUNS` | Costo |
| Tres repeticiones, además de leer cada fuente y responder una vez | `src/server/research.ts` · `REPEATS` | Costo |
| 10 recursos por lectura y 1.000 caracteres por descripción | `src/server/resource-reading.ts` · `READING_BATCH` | Costo: la cola también produce piezas |

## Retirados en el [#249](https://github.com/squai-org/content-engine/issues/249)

- Las skills completas pegadas en cada mensaje.
- El post con foto que solo dejaba cambiar la alineación y la posición, y el texto de la story en un rectángulo con dos tonos.
- Un solo pase visual, con una lista fija de preguntas.
- Las plantillas como única forma de dibujar un post o un carrusel.
- El corte sin aviso de lo que un agente llevaba hecho al llegar a un tope.

## Retirados en el [#219](https://github.com/squai-org/content-engine/issues/219)

- Un formato sin plantilla no se producía, y el planner no lo proponía.
- La plantilla, la foto, la alineación y la posición en la propuesta de un post: la propuesta son los textos.
- El título obligatorio en cada lámina y el resaltado obligatorio del post con foto.
- Con una foto propia, ofrecer solo las plantillas con foto.

## Retirados en el [#246](https://github.com/squai-org/content-engine/issues/246)

- Una sola palabra de CTA por mensaje directo, en mayúsculas y sin repetir las últimas. Qué pide cada pieza lo decide la skill `llamada-a-la-accion` del perfil, y el servidor no lo revisa.

## Retirados en el [#220](https://github.com/squai-org/content-engine/issues/220)

- Al corregir un carrusel, la cantidad de láminas del sistema de diseño. Manda la que pide la persona, hasta lo que acepta la red.
- Conservar los campos y la estructura de la plantilla al rehacer un carrusel.

## Retirados en el [#235](https://github.com/squai-org/content-engine/issues/235)

- Las listas de pilares, servicios, etapas, llamadas a la acción, ganchos y situaciones en el encargo del planner, y sus claves obligatorias en el esquema de una idea.
- El descarte de un gancho o una situación que no estuviera en la lista del perfil.
- La medida de una lámina tomada de la primera plantilla del formato: sale de la composición o, si aún no hay, de la imagen que la persona ya tiene o del vertical de Instagram.

Una pieza de antes cuya plantilla ya no está no toma otra: no se rehace una lámina suelta, porque no hay de dónde partir (técnico). Quien encarga una idea ve los nombres de las fichas de servicio de su perfil, o solo cuántas si pasan de una página (costo).

## Retirados en el [#247](https://github.com/squai-org/content-engine/issues/247)

La cantidad editorial de láminas, los resaltados y los emojis pasan a la marca y a las skills del perfil. El agente declara las cifras con su fuente en lugar de depender de un catálogo de unidades. Ver el [ADR 0021](adr/0021-criterios-creativos-en-documentos.md).
