# Content Engine

Planea, produce, revisa y publica contenido de los perfiles en Instagram y LinkedIn con agentes de Claude Code y una persona que aprueba.

## Lenguaje

**Pieza**:
Una publicación (post, carrusel, reel, motion, story o texto) desde que es idea hasta que se publica. El reel es siempre grabado por la persona; el motion es el video animado que producen los agentes sin grabación. La story es de foto o de video según su selector: la de foto lleva la foto que sube la persona con el texto que compone encima el productor, sin plantilla ni música, y espera esa foto como su material; la de video sigue el flujo del reel grabado (guion para grabar, música elegida, espera del video, plan de edición con subtítulos, ubicación, efectos y mezcla) y se publica como story de video; la story solo sale en Instagram; el texto es solo copy, sin template, y solo sale en LinkedIn. En LinkedIn el carrusel sale como documento PDF, una página por lámina. El post sale con su imagen y el reel y el motion como video MP4, que LinkedIn solo acepta de 3 s a 30 min: fuera de eso la publicación queda en error con el motivo.
_Avoid_: item, post (para la unidad completa), contenido

**Estado**:
La etapa en la que está una pieza: idea, preproduccion, esperando-material, produciendo, revision, ajustes, aprobada, publicando, publicada o error. Produciendo equivale a la postproducción: se compone y se renderiza lo que se aprobó en la preproducción.
_Avoid_: status (en prosa), fase

**Preproducción**:
La etapa entre idea y produciendo en la que el productor escribe guion (o láminas), copy por canal, palabra de CTA y, con video grabado, el plan de edición; en una pieza de video, también la **selección de skills**; sin renderizar, y la persona los revisa, corrige junto con el mensaje y los campos, y los aprueba con un botón. Producir la primera versión de una pieza sin preproducción aprobada es preproducirla, venga de una acción a mano, de una automatización, de una subida de material o de un reintento desde error. Es obligatoria cuando la pieza necesita material o lleva música; en las demás, la automatización «Aprobar preproducción» la aprueba sola al terminar o la deja esperando. La aprobación queda en el historial con quién aprobó, y producir usa lo aprobado sin pedirlo de nuevo al productor. Cambiar el formato la descarta; volver a idea o a preproducción la deja sin aprobar.
_Avoid_: borrador, pre-aprobación, guion aprobado (para la etapa)

**Duración objetivo**:
Los segundos que debería durar una pieza de video, dentro del rango de su formato en el bloque de valores del sistema de video del perfil (`duracion.motion`, `duracion.reel-grabado`, `duracion.story-video`). La propone el planner y la persona la cambia; al escribir el guion reemplaza al rango del formato (el del motion, o el del reel grabado o la story de video si el guion es para grabar). Sin duración objetivo manda el rango.
_Avoid_: largo, duración (a secas, para la meta)

**Esperando material**:
El estado de un reel o una story de video con la preproducción aprobada que todavía no tiene su video grabado (o de una story de foto que todavía no tiene su foto, o de un motion con voz que todavía no tiene su voz en off). La parrilla y la ventana de la pieza muestran el guion aprobado para leer al grabar. Nada se encola mientras espera; al subir el video la producción se encola sola sobre lo aprobado. Desde aquí la pieza puede volver a preproducción para corregir el guion.
_Avoid_: pendiente de video, sin material

**Motion**:
El formato de video animado: el productor escribe un guion por beats y el animador lo convierte en composición con la biblioteca de componentes del perfil sobre el fondo de marca, con la música elegida y efectos, sin grabación de la persona en video; con voz en off, sigue los tiempos de la voz que ella graba. No tiene escena de cierre fija: el animador compone el cierre de cada pieza con el logo y, si hay, la palabra de CTA visible el mínimo del sistema de video. Es lo que antes era el reel animado; los reels animados existentes pasaron a motion. Recibe el contexto del reel animado en el manifiesto (clave `motion`) y su duración es `duracion.motion`.
_Avoid_: reel animado (para piezas nuevas), animación

**Voz en off**:
La voz de la persona leyendo el guion por beats de un motion con voz. En la preproducción se elige con voz o sin voz (lo propone el planner); con voz, al aprobar la pieza espera el audio, y subirlo (solo audio: mp3, wav, m4a, ogg, aac o flac) encola la producción. El servidor nivela el volumen, aplica una reducción de ruido leve y la transcribe con tiempos por palabra. La voz define la duración: cada beat empieza cuando la voz lo dice y el animador sincroniza con ella las ideas clave en pantalla, no la transcripción literal. Si la pieza lleva subtítulos, sus bloques siguen los tiempos por palabra de la voz. Si dura fuera del rango del perfil la pieza avisa, pero no se corta; la música baja bajo la voz. Sin voz, el motion se produce directo con texto en pantalla, música y efectos. La pieza sigue siendo motion: no se vuelve reel.
_Avoid_: narración, locución, audio (a secas)

**Idea desde material**:
Una pieza que nace de un video que grabó la persona o de una foto que subió, sin título. Toma el formato que se produce sobre ese material (reel o story de foto) y queda en preproducción con él y el planner por pieza en cola; si la transcripción del video falla, la pieza queda en error con el motivo. Como el material ya está, al aprobarla pasa a produciendo sin esperar material. Con una foto, en la preproducción se elige entre producir la imagen (el productor compone el texto aprobado sobre la foto) o aprobarla tal cual: la pieza pasa a revisión con la foto sola como lámina, sin producción.
_Avoid_: pieza desde video (como nombre de etapa), subida rápida

**Planner por pieza**:
La ejecución del planner sobre una sola pieza nacida de su material: recibe la transcripción con tiempos por palabra (o la foto, que mira con Read), la estrategia, la taxonomía, los canales y los horarios libres de la planificación del perfil, y completa título, mensaje, campos de la taxonomía, guion (o el texto que va sobre la foto), copy por canal, palabra de CTA y una fecha en uno de esos horarios libres, que la persona puede mover. Propone la música como el productor. Tiene su costo como cualquier ejecución y se ve en el hilo de la pieza.
_Avoid_: autocompletar, planner de la pieza (para la semana)

**Ciclo de vida de la pieza**:
Las reglas que dicen a qué estado puede pasar una pieza, quién puede moverla y qué provoca cada cambio (registro en el historial, automatizaciones, vuelta atrás al cancelar). Una pieza nueva va de idea a preproducción, de ahí a produciendo cuando se aprueba (o a esperando material si es un reel sin su video) y después a revisión. Cancelar o fallar sin versión no pierde la preproducción: la pieza vuelve a preproducción o queda en error, desde donde producir de nuevo usa lo aprobado.
_Avoid_: flujo, workflow, máquina de estados

**Ejecución**:
Una corrida de un agente (planner, productor o revisor) sobre una pieza o sobre la semana, o del informe semanal, que el servidor arma sin agente. Todas pasan por la cola de ejecuciones.
_Avoid_: job, run, tarea

**Costo de la ejecución**:
Lo que costó correr una ejecución: dólares, tokens (entrada, salida, lectura y escritura de caché), turnos y duración que informa Claude Code al terminar. Si la ejecución tuvo varios intentos, los suma; una ejecución fallida también conserva su costo. La pieza acumula el de sus ejecuciones y la semana, el de las ejecuciones creadas desde el lunes.
_Avoid_: gasto, consumo, precio

**Automatización**:
La regla que encola una ejecución sola: cuando una pieza entra a un estado o cada semana a un día y hora. También dice qué agente corre esa acción; apagarla solo evita que se dispare sola, y el agente se sigue usando cuando la persona la pide a mano.
_Avoid_: hook (en prosa), trigger, disparador, regla automática

**Cola de ejecuciones**:
El orden en que esperan, corren, se reintentan o se cancelan las ejecuciones, de a una por vez.
La vista Cola muestra las que esperan o corren y todas las del planner, que no pertenecen a ninguna pieza; las terminadas de una pieza se ven en su hilo.
_Avoid_: worker, jobs, cola de trabajos, Actividad

**Palabra de CTA**:
La palabra única que la persona escribe por mensaje directo para pedir más información sobre una pieza. Solo la lleva una pieza cuya CTA pide escribir una palabra clave: con una CTA de enlace, suave o sin CTA queda vacía. La propone el productor según las reglas de voz, se edita o se borra a mano desde la pieza y se guarda sin tildes y en mayúsculas; no puede repetirse en las últimas piezas programadas o publicadas, y si se repite el productor reintenta con ese motivo. La pieza publicada también lleva las conversaciones o inscripciones atribuidas, que se cargan a mano.
_Avoid_: keyword, código, CTA (el CTA a secas es la llamada a la acción de la taxonomía)

**Perfil**:
Quién habla: una empresa o una persona, con toda su configuración en `bases/perfiles/<perfil>/` (bases, fichas de servicio si es empresa, taxonomía, templates con sus tokens, skills de sus templates y research semanal). Squai es el perfil `squai`, de tipo empresa. Cada perfil tiene su propia taxonomía y su planificación (piezas por semana y horarios, y los números del planner y del análisis: máximo de piezas, títulos recientes que no se repiten, rendimiento reciente y días del informe); un perfil nuevo arranca con la taxonomía vacía y la planificación inicial, sin las de Squai, y una persona nunca tiene servicios. Lo compartido entre perfiles (agentes, skills genéricas de formato, manifiesto, reglas de cada red en `redes/` y aprendizajes) vive en la raíz del workspace.
_Avoid_: marca (para el perfil), cuenta (eso es un canal), usuario

**Plantilla**:
Diseño de post o carrusel editable en Templates. Para reel grabado, story de video y motion, el motor aporta la biblioteca de componentes y ejecuta el plan con las skills aprobadas.
_Avoid_: template (en prosa), diseño, tema

**Plantilla visual**:
Una plantilla del perfil cuyo original es un documento JSON con versión de esquema ([ADR 0003](docs/adr/0003-edicion-de-plantillas-y-marca.md)): formato, variantes y láminas con capas de id estable, en orden de pintado, con su geometría y su contenido (un campo de la lámina que escribe el productor o un texto fijo). Cada propiedad tiene un valor propio o una referencia a la marca del perfil (una variable de `tokens.css`). La vista previa y la producción usan el mismo HTML/CSS compilado del documento. El esquema 1 admite un post con una lámina o un **carrusel** de varias, y capas de texto, imagen (un recurso del perfil, `recurso:<id>-v<n>`, o un campo de imagen), forma, SVG estático, **grupo**, **contenedor**, **instancia** y **bloque HTML**; un documento que solo tiene texto sigue siendo válido sin migrar. La página compilada no ejecuta scripts ni pide a la red más que las fuentes de Google.
_Avoid_: plantilla nueva, diseño JSON

**Campo dinámico**:
Un contenido de la lámina que completa el productor en cada pieza: texto, CTA o imagen, con id estable (su marcador `{{id}}`), nombre y si es obligatorio. Sin lista propia, una plantilla visual usa los cinco que el productor ya escribe (antetítulo, título obligatorio, apoyo, nota y fuente). Los propios se declaran en el HTML compilado y el productor los escribe en `fields` de la lámina; salen vacíos, nunca como marcador, si la lámina no los trae. Un obligatorio que el diseño elegido muestra y quedó vacío no deja producir la pieza, y la vista previa lo avisa en cada lámina.
_Avoid_: variable, placeholder

**Tipo de lámina**:
El papel de una lámina del carrusel: portada, desarrollo, comparación, estadísticas, cierre o uno propio con su nombre. Al producir, el productor recibe los diseños de lámina de la versión activa con los campos que muestra cada uno y elige el de cada lámina según su contenido (`design`, el id del diseño); el servidor rechaza un diseño que la plantilla no tiene. Sin elección, la primera lámina de la pieza usa la portada, la última el cierre y las del medio el desarrollo (sin esos tipos, la primera, la última y la segunda del diseño).

**Componente maestro**:
Un grupo de capas reutilizable de una plantilla visual, con su nombre y su tamaño. Sus **instancias** lo dibujan vinculado en las láminas: editar el maestro las cambia todas y cada una conserva sus ajustes locales (contenido, estilo de texto, relleno, recurso, visible). Un maestro no puede contenerse a sí mismo, directo o a través de otro, ni borrarse mientras tenga instancias.
_Avoid_: símbolo, plantilla anidada

**Contenido de muestra**:
Los valores de cada campo con que se ve una lámina en el editor, guardados por lámina aparte del diseño: no se compilan ni llegan a la producción. Duplicar una lámina copia su muestra; borrarla la quita. La vista previa puede usar también textos cortos, extensos, ningún dato o una pieza del perfil ya producida, que solo se lee. Un texto que no cabe en su caja se avisa con lo que se pasa, para reformularlo o agrandar la caja: nunca se recorta en silencio.

**Bloque HTML**:
Una capa de una plantilla visual con código propio, marcado y CSS, para lo que las capas nativas no dibujan. Se mueve, redimensiona y gira como cualquier capa sin que cambie su código, y se edita en su panel o en la pestaña Código. Compila aislado en su propia raíz de sombra: su CSS no sale de la caja ni el de la página entra, aunque usa las variables de la marca. No lleva scripts, eventos, campos de la lámina (sus llaves salen como texto) ni nada que cargue de la red: solo imágenes en línea o recursos del perfil. El editor no lo descompone en capas.
_Avoid_: HTML personalizado, embed

**Importación de una plantilla**:
Los carruseles HTML se editan sobre su código fuente. Abrirlos conserva el ajuste automático, los gráficos y los campos dinámicos. Guardar crea un borrador separado y solo publicar cambia la plantilla activa. Las copias visuales anteriores se muestran aparte.

Al abrir por primera vez una plantilla HTML exclusiva de post del perfil, se crea un borrador visual con sus medidas y su formato. Al reabrir se recupera la misma copia. El navegador la pinta con contenido de muestra y sin scripts; cada campo que es el único contenido de su elemento pasa a capa de texto nativa, los textos, SVG y fondos lisos también, y lo que no (texto con formato mixto, listas, degradados, bordes) queda como bloque HTML opaco con su aspecto en línea. El informe, que el editor muestra y que «Publicar versión» recuerda, lista las capas nativas, los bloques opacos y lo que requiere intervención (scripts, campos sin equivalente como `{{service}}` o `{{position}}`, hojas externas, lo que no se ve en la lámina de muestra). El archivo original no cambia y su HTML queda además junto a la copia.
_Avoid_: migración, conversión

**Borrador de la plantilla**:
El documento de una plantilla visual que se está editando, guardado en el servidor en cada cambio: se recupera al recargar o reabrir. Cada escritura dice sobre qué **revisión** se hizo; si el borrador ya cambió, se rechaza sin sobrescribir y el editor ofrece recargar. Un documento inválido se rechaza con su motivo. El productor no ve el borrador.
_Avoid_: autoguardado, copia de trabajo

**Operación de edición**:
Un cambio al borrador de una plantilla visual expresado sobre sus capas o sobre el documento entero: `update` (propiedades de una capa, incluidas bloquear y ocultar, y el código de un bloque HTML), `create`, `delete`, `move` (orden de pintado o cambio de padre sin moverla en la lámina), `group`, `ungroup` y `replace`; sobre láminas (`slide-create`, `slide-delete`, `slide-move`, `slide-update`), campos (`fields`), muestra (`sample`) y componentes (`component-create`, `component-update`, `component-delete` y `override`, el ajuste local de una instancia). Las operaciones de una **intervención** llegan juntas contra una revisión y dejan una sola revisión nueva, para deshacerlas como unidad. El lienzo y Claude emiten las mismas operaciones y `applyOperations` las valida igual.
_Avoid_: parche, comando

**Intervención**:
Lo que se deshace o rehace de una vez en una plantilla visual: un gesto del lienzo al soltarlo (mover, redimensionar, girar), una acción sobre las capas (crear, duplicar, borrar, agrupar, ordenar, alinear, bloquear, ocultar) o una ráfaga de ediciones del panel de propiedades. Deshacer guarda el documento anterior como otra intervención.
_Avoid_: paso, transacción

**Marca del perfil**:
Los valores visuales de un perfil, con borrador y versiones ([ADR 0003](docs/adr/0003-edicion-de-plantillas-y-marca.md)): colores, tipografías, formas, logos, espaciado, bordes, sombras, degradados, texturas (variables CSS o recursos del perfil) y pautas de composición y estilo fotográfico. Cada valor dice su **procedencia**: manual, propuesto por Claude (con el manual o la imagen de la que salió) o leído del `tokens.css` anterior; la registra el servidor, y lo que el editor cambia es manual. Se edita en Templates › Marca, con su lámina de muestra y su propio chat, que propone cambios: los valores que agrega o reemplaza y los que borra por nombre, sin tocar lo demás. La persona los aplica, los modifica y publica. Publicar escribe el `tokens.css` del perfil: cambia los usos futuros de las propiedades vinculadas, no las piezas ya generadas ni las excepciones locales.
_Avoid_: tema, estilo global

**Herencia**:
Una propiedad de una plantilla visual vinculada a una variable de la marca (`{"brand":"fuente"}`) la sigue cuando la marca cambia. Una **excepción local** (`{"brand":"texto","local":"#ff0000"}`) fija un valor propio sin perder el vínculo; «Restaurar herencia» quita solo esa excepción. Una propiedad con valor propio sin vínculo no sigue a la marca. Duplicar una plantilla a otro perfil crea una copia independiente sin publicar cuyas propiedades heredan de la marca del destino por nombre; los recursos se revinculan por tipo y nombre, y se advierte lo que el destino no tiene.
_Avoid_: override, sobrescritura

**Chat de la plantilla**:
Las conversaciones con Claude de una plantilla visual de un perfil, en la columna izquierda del editor ([ADR 0003](docs/adr/0003-edicion-de-plantillas-y-marca.md)). Al abrir la plantilla se reanuda la más reciente; «Nueva conversación» empieza otra que no arrastra el historial de la anterior. Cada **turno** manda a Claude, por la conexión Claude Code del servidor, el documento en la revisión que ve la persona, la **selección**, las variables de marca del perfil y los últimos turnos de esa conversación. Claude devuelve un mensaje y **operaciones de edición**: con capas seleccionadas solo puede cambiar esas (y crear capas nuevas); sin selección, puede recomponer toda la plantilla. Si la propuesta es inválida o sale de la selección, el servidor pide hasta dos correcciones sobre la misma revisión. El editor muestra la propuesta válida para aprobarla o descartarla. Al aprobarla se aplica como una **intervención** si el borrador no cambió mientras Claude respondía; si cambió, la muestra en conflicto para aplicarla sobre el borrador actual o descartarla. Ningún turno publica la plantilla. Cancelar, un error o una respuesta inválida dejan el borrador como estaba. Abrir la plantilla o sus conversaciones no llama a Claude.
_Avoid_: asistente, copiloto, sesión de Claude

**Grupo y contenedor**:
Capas que contienen capas. La geometría de sus hijas es relativa a su esquina y gira con ellas. Un grupo se mueve, gira y escala con todo lo que tiene: su caja siempre encierra a sus hijas y sin hijas desaparece. Un contenedor es una caja con fondo opcional que recorta a sus hijas; redimensionarlo no las escala.
_Avoid_: frame, carpeta

**Capa bloqueada / oculta**:
Una capa bloqueada no se elige ni se mueve desde el lienzo, aunque sigue en el HTML; se edita desde la lista de capas. Una capa oculta no sale en el HTML de la vista previa ni de la producción.
_Avoid_: capa fija, capa invisible

**Lienzo**:
La zona central del editor de una plantilla visual. Muestra la página compilada del borrador y, encima, una caja por capa; los gestos sobre esas cajas salen como operaciones de edición al soltar, sin compilar ni pedir nada al servidor mientras se mueven. El zoom de vista no cambia las coordenadas del diseño. La biblioteca que maneja las cajas (Moveable 0.53.0, licencia MIT) queda detrás de un adaptador (`src/web/views/TemplateCanvas.tsx`): sus objetos no se guardan. Se eligió porque las cajas coinciden con la página compilada en la prueba de fidelidad de `tests/lienzo.test.ts`. Ver ADR 0003.
_Avoid_: canvas (en prosa), vista previa

**Versión de la plantilla**:
Una copia inmutable del borrador de una plantilla visual, numerada, que crea «Publicar versión». La última publicada o restaurada es la **versión activa**: su HTML compilado queda en `templates/<nombre>.html` del perfil, con origen `plantilla` en el historial del archivo, y el productor lo usa en las producciones siguientes. Restaurar una versión crea otra con su documento, la activa y la pone en el borrador; no cambia las versiones anteriores ni las piezas ya producidas. Cada versión registra la versión de las **skills de generación** con que se publicó: las del manifiesto de contexto del productor para su formato y la del perfil que se llama como la plantilla. Si una cambia, el editor lo avisa como cambio de versión, no como error comprobado, hasta publicar otra.
_Avoid_: versión de un archivo (eso es el historial del workspace), release

**Destino de una plantilla visual**:
Una red donde sale el formato de la plantilla (post o carrusel en Instagram y LinkedIn), con la proporción que admite y su **zona segura**: el margen donde el contenido no queda tapado ni recortado. Son límites de cada red, en el código y separados de la marca. El lienzo dibuja la zona segura de cada destino y el editor avisa por separado la medida que un destino no admite y cada capa de primer nivel con contenido que sale de una zona segura; «Corregir» la mueve dentro de la de todos los destinos, en el borrador. Los campos que faltan y los textos que no caben se avisan en la vista previa; con una pieza, el texto que no cabe se puede reformular (regenerar esa lámina) sin tocar el diseño. Ninguno de estos avisos llama a Claude. Ver [ADR 0003](docs/adr/0003-edicion-de-plantillas-y-marca.md).
_Avoid_: margen de la marca, área segura

**Prueba con IA**:
Un ejemplo nuevo que Claude escribe para cada lámina de una plantilla visual con las mismas bases y skills de generación del productor, y que queda como contenido de muestra del borrador. Es opcional por perfil, empieza desactivada y corre solo cuando la persona la pide («Ejemplo con Claude»): abrir, guardar, publicar o cambiar una skill nunca la disparan. Ver [ADR 0003](docs/adr/0003-edicion-de-plantillas-y-marca.md).
_Avoid_: validación con IA, test generativo

**Formato sin plantilla**:
Un post o carrusel para el que el perfil carece de un diseño utilizable. El reel grabado, el motion y las stories se componen sin diseño fijo y quedan fuera de esta regla. Una pieza de ese formato se crea como idea, su producción no se encola sola ni a mano, y el historial y el modal avisan el motivo hasta que aparezca una plantilla. El planner no lo propone.
_Avoid_: formato bloqueado, plantilla faltante

**Salida estándar**:
El MP4 que se renderiza una vez para Instagram y LinkedIn. Mide 1080×1920 y usa H.264 High, yuv420p y bitrate variable de hasta 25 Mbps. Conserva los fps del material entre 23 y 60 inclusive. Fuera de ese rango o sin grabación usa 30 fps. Lleva audio AAC a 48 kHz y 128 kbps, el índice al principio (`faststart`) y pesa hasta 300 MB. El servidor verifica el archivo antes de publicarlo. Si falla, deja la pieza en error con el motivo.
_Avoid_: máster, versión 4K

**Medios de la pieza**:
Los archivos de una pieza: su material (el video grabado del reel o la foto de fondo que sube la persona), la transcripción del video y las láminas o el video de cada versión. El material no se borra al limpiar versiones ni se recorta por su duración: si sale del rango del perfil, la pieza avisa y se usa entero; solo bloquean los límites de cada red.
_Avoid_: assets, adjuntos, material (material es solo el video grabado o la foto de fondo)

**Foto de fondo**:
La foto sobre la que se compone un post con plantilla con foto o una story de foto. En el post la busca el agente en Pexels o la sube la persona desde la ventana de la pieza; si la sube, es el material de la pieza, el agente no busca otra y solo se ofrecen plantillas con foto. En la story de foto siempre la sube la persona (no se buscan ni se generan imágenes) y el productor ubica el texto encima cuidando el contraste, las zonas seguras de la story y los rostros. Al cambiar el formato de la pieza el material queda, pero la foto solo cuenta en un post o una story de foto y el video grabado solo en un reel.
_Avoid_: imagen de fondo, fondo, background

**Canal**:
Un perfil en una red, es decir, una cuenta conectada (el Instagram de Squai, el Instagram de un fundador). Un perfil tiene a lo sumo un canal por red y cada red admite varias cuentas, una por perfil. Se conecta, se ve su estado (conectado, vence en N días, reconectar) y se desconecta desde la pestaña Canales del perfil. Está conectado mientras tenga token y no haya vencido; desconectado conserva la cuenta para saber a quién reconectar. El LinkedIn personal se conecta con OAuth (Share on LinkedIn) usando las credenciales de la app cargadas en Ajustes; su token dura 60 días y no se refresca. El LinkedIn de un perfil de empresa queda pendiente de aprobación de LinkedIn: no se conecta ni se activa. Un perfil está activo si tiene al menos un canal conectado, y su foto es el avatar de su primer canal conectado. La analítica sale del Instagram de Squai.
_Avoid_: conexión (para la cuenta completa), cuenta de Instagram, Meta

**Recurso visual**:
Fuente, logo, imagen, SVG, icono o ilustración de un perfil. Cada sustitución conserva el identificador y crea una versión. Las plantillas y los videos apuntan a esa versión incluso si el recurso se retira de la biblioteca.

**Paquete de recursos**:
Conjunto de recursos que se suben juntos con un nombre, una procedencia y unas condiciones de uso comunes.

**Perfil dueño**:
El perfil cuya estrategia, taxonomía y templates rigen la pieza. Toda pieza tiene uno: al crearla a mano se elige entre los perfiles activos, y sus ganchos y situaciones salen de la taxonomía de ese perfil; las del planner son del perfil que planifica.
_Avoid_: dueño de la cuenta, autor

**Amplificación**:
Una pieza de empresa activada también en canales de personas (los fundadores), para que la difundan. Una pieza personal solo se publica en los canales de su persona.
_Avoid_: repost, compartir

**Publicación**:
El envío de una pieza a un canal, con su propio copy, primer comentario y estado (programada, publicando, publicada con su permalink, esperando reconexión, error), independiente del estado de la pieza. El programador publica cada publicación programada a la fecha y hora de la pieza, si su canal está conectado; si no lo está, o la red rechaza su token, queda esperando reconexión y sale al reconectar el canal, sin frenar a los demás canales. La pieza pasa a publicada cuando todas lo están y a error si alguna falla. Una publicación con error se reintenta sola, sin volver a publicar en los canales donde la pieza ya salió, y la que lleva más de 24 horas de atraso pasa a error sin afectar a las demás. Una pieza tiene una por cada canal activo: al crearla a mano se eligen (por defecto, los canales conectados de su perfil dueño); las del planner nacen con una sola, en el Instagram de su perfil dueño. El productor escribe el copy y el primer comentario de cada una en la voz del perfil del canal, con su ficha y las reglas de su red; un primer comentario vacío conserva el que ya tenía. La pieza no guarda copy, primer comentario ni permalink: viven solo en sus publicaciones.
_Avoid_: post, envío (para la pieza completa)

**Registro**:
Un evento del servidor (arranque, error de una ruta, reintento o fallo de la cola, error de Instagram, de render o de transcripción, disparo de una automatización) con hora, nivel (info, aviso o error), mensaje y, si aplica, la pieza, la ejecución o el request a los que toca. Sale por la salida estándar, se consulta en la pestaña Registros de Servidor (donde "Ver registros", en la pieza y en cada ejecución, la abre ya filtrada) y se borra a los 30 días.
_Avoid_: log (en prosa), bitácora, historial (el historial es el de una pieza)

**Gancho**:
La forma en que abre una pieza (situación vivida, creencia corregida, error común con su corrección, antes/después de una instrucción, pregunta con respuesta inmediata o dato verificable). Es un valor de la taxonomía editable; cada pieza guarda uno para poder comparar el rendimiento entre ganchos. En el guion de un motion, el beat con rol `gancho` es donde esa forma se realiza.
_Avoid_: hook (en prosa), arquetipo

**Guion**:
Lo que escribe el productor para un motion, en lugar de láminas: una variante (concepto, mito → verdad o antes → después) y una lista de **beats**, cada uno con su rol narrativo (gancho, tensión, definición, mecanismo, ejemplo, mito, verdad, antes, después, remate o cierre), el texto en pantalla, la intención visual y los personajes que aparecen; el cierre, siempre el último, lleva además la llamada a la acción. El servidor valida el orden de roles según la variante, las palabras del gancho y de cada beat y la duración, y calcula los segundos de cada beat, con los valores del **bloque de valores** del sistema de video del perfil; si incumple, el productor reintenta con el motivo. El reel con video grabado no tiene guion: tiene plan de edición.
_Avoid_: script, escenas, storyboard

**Marco**:
La plantilla de los motion anteriores a la biblioteca de componentes (lo que antes era el reel animado); desde la actualización 136 el motion ya no la usa, y se conserva solo para leer y previsualizar esas versiones. Fija lo invariable: el lienzo de 1080×1920, los tokens de marca y los colores del servicio, las fuentes, el timeline que entrega a la composición, los helpers de movimiento, el tono (oscuro en los beats de tensión o de mito) y la escena de cierre (la marca del perfil si su marco la trae, la llamada a la acción y la palabra de CTA), que entra al empezar el beat de cierre. El marco de Squai lleva su logo, `squai.io` y `@heysquai`; los perfiles nuevos ya no necesitan un marco. No lleva fondo decorativo, barra de progreso ni handle fijo. Una plantilla de video que no recibe composición no es un marco.
_Avoid_: plantilla del reel (en prosa), template, layout

**Composición**:
El plan de gráficos de un motion, escrito a medida para su guion: los gráficos de la biblioteca de componentes, con `from` y `to` en segundos del guion, sus efectos y el cierre. El servidor lo valida (zona segura, tamaño de personajes, protagonista no repetido, logo y CTA en el cierre) y lo renderiza con la mezcla de música y efectos. Se guarda con la versión de la pieza; las versiones anteriores guardan el HTML, SVG y GSAP que iba dentro del marco.
_Avoid_: animación (para la composición entera), escenas, HTML del reel

**Animación personalizada**:
Una propuesta opcional de Claude para un beat de un motion cuando las opciones del catálogo no bastan. La persona puede aceptarla o seguir solo con los componentes sin cambiar la selección de skills. El plan guarda el motivo y el **artefacto** aprobado con su huella SHA-256. El artefacto fija la duración, las capas HTML y CSS con sus recursos del perfil ya dibujados, los movimientos GSAP y los límites de ejecución. Todo el recorrido debe caber en la zona segura y evitar los botones y, si la pieza lleva subtítulos, la franja de la opción elegida. Vista previa y producción reproducen esas mismas capas con el reloj del guion. Ver [ADR 0004](docs/adr/0004-skills-de-video-y-salidas-por-publicacion.md).

**Personaje**:
Una figura de Open Peeps (CC0) que aparece en un video: línea oscura y relleno blanco sobre la forma redondeada con el color del servicio. En el motion, el reel grabado y la story de video son grandes (la altura mínima del sistema de video) y variados: bustos, de pie, sentados o armados por partes, solo personas con los dos ojos visibles, y el protagonista (el primero en pantalla) no se repite en las últimas piezas que dice el sistema de video. Los **personajes de marca** del perfil viven en `personajes.md` (una lista JSON con cabeza, pose, cara y, si hay, barba y accesorio), se arman con la paleta del perfil y no hay ninguno por defecto en prompts ni skills. Las composiciones anteriores siguen leyendo a Sofi, Tomás y Nico. El guion dice en cada beat qué personaje aparece y, si importa, con qué cara o pose; el animador lo declara en la composición por nombre, con sus poses, caras y accesorio, y el servidor lo arma como SVG con la cabeza, una cara por expresión y el cuerpo en grupos que se pueden animar (inclinar la cabeza, cambiar de cara o de pose, entrar con rebote o máscara; las extremidades no se mueven). Un personaje, cara, pose o accesorio que no está en el catálogo se rechaza con el motivo y el agente reintenta.
_Avoid_: avatar, mascota, peep (en prosa), ilustración

**Animador**:
El agente que escribe la composición de un motion: la lista de gráficos de la biblioteca de componentes del perfil, con `from`, `to` y cada palabra en segundos absolutos del guion, a partir de los beats con el segundo en que empieza cada uno (con voz en off, los de la voz). Corre dentro de la producción o la revisión del motion, después del guion; recibe su skill, el sistema de video, las reglas de personajes y los aprendizajes aprobados del formato, y devuelve la composición en su respuesta, sin herramientas de escritura. El servidor la valida y, si incumple, el animador reintenta con el motivo.
_Avoid_: diseñador, motion, productor (el productor escribe el guion)

**Paso de ubicación**:
En un reel grabado, el servidor extrae tres fotogramas por gráfico (inicio, mitad y final), marcados con cuadrícula, zona segura, franja de subtítulos, columna de botones y caras detectadas. El agente los mira y propone un **rectángulo** libre por gráfico. El servidor comprueba el mínimo de la biblioteca y reserva el rebote y el flote al validar márgenes, subtítulos, botones y la caja completa de cada rostro. El CTA va centrado a la altura del perfil y, si hay palabra de CTA, debe mostrarla durante el mínimo dentro del corte. Rigen `zona_segura.*`, `subtitulos.franja` y `ubicacion.*` del sistema de video. Si falla, el agente reintenta con los motivos. Si la ubicación queda pendiente, la pieza pasa a revisión con aviso y solo se dibujan las posiciones fijas que superan las comprobaciones disponibles.
_Avoid_: layout, posicionamiento, colocación

**Acercamiento de cámara**:
Zoom sobre el video grabado de un reel o una story de video, no sobre los gráficos. El plan lo expresa con su tiempo (índices de palabra), su foco (un punto del lienzo o `rostro`, la cara más grande que el motor detecta en ese momento), su escala y su transición: **suave** entra y sale en `camara.rampa_segundos`, **puntual** salta y vuelve de golpe; la escala no pasa de `camara.escala_maxima`. Antes de ubicar textos, el motor mira el video original donde cada acercamiento llega a su escala y omite con aviso el que saca ojos, nariz o boca de la zona segura, los botones o los subtítulos. El **encuadre** resultante es el mismo en los fotogramas del **paso de ubicación**, el **boceto**, la vista previa de la plantilla y el render; los gráficos y los subtítulos quedan encima, en su lugar. Con la cámara desactivada el plan no lleva acercamientos y el video conserva su encuadre. El motion no admite acercamientos: no tiene video y escalar la composición recortaría el contenido protegido.

**Qué no tapar**:
Campo opcional de la pieza (`keep_visible`), en texto libre, donde la persona nombra objetos del video grabado que los textos no deben tapar (por ejemplo "la taza, la pantalla del laptop"). Se escribe al crear la pieza o se edita después por la API y en la ventana de la pieza, junto a la subida del video, mientras su contenido sea editable. El **paso de ubicación** lo recibe en su prompt y el agente lo interpreta mirando los frames, sin detección automática. Vacío, solo se protegen los rostros y el prompt no menciona nada más.
_Avoid_: zona protegida, objetos protegidos, máscara

**Revisión visual**:
El pase en que el agente mira el primer render de la pieza y puede corregirlo una sola vez. En el post con foto de fondo mira el render y solo cambia la alineación y la posición; en el motion el animador mira el frame clave de cada beat y puede devolver la composición corregida; en el reel con video grabado el agente mira 3 frames marcados del render por texto (las mismas marcas del **paso de ubicación**) con un checklist (caras y lo de **qué no tapar**, desbordes, subtítulos, legibilidad) y solo puede cambiar rectángulos, que se validan con las caras del material y del render. Si cambia algo, se renderiza una sola vez más. Si el agente no vio el render, la corrección sigue inválida o el pase falla (o, en un reel, el segundo render se cae), queda el primer render y el aviso "Revisión visual pendiente". En los reels el resultado queda en el historial como evento `revision-visual` y un error generalizable, como aprendizaje pendiente de formato.
_Avoid_: control de calidad, QA, verificación visual

**Situación**:
El momento del lector (el ICP) en que la pieza lo alcanza: por ejemplo, usa IA a ratos y sin criterio o dirige un colegio y decide cómo adoptarla. Es un valor de la taxonomía editable; cada pieza guarda una.
_Avoid_: segmento, perfil, público

**Rendimiento reciente**:
Lo que rindieron las piezas publicadas en los últimos días, cruzadas con las métricas de Instagram por permalink: las mejores y las peores por (guardados + compartidos) / alcance, los agregados por pilar, formato, CTA, gancho y situación, las conversiones registradas y un aviso si la muestra es chica. Cuántos días, cuántas mejores y peores y la muestra mínima salen de la planificación del perfil (al nacer, 28 días, 5 y 10 piezas). Cómo usarlo al planificar lo dice la skill `rendimiento`. El planner lo recibe en su prompt y Analítica muestra el mismo cálculo; sin cuenta conectada o sin datos, el bloque lo dice y la planificación sigue.
_Avoid_: métricas (para el cálculo completo), performance, KPIs

**Ficha del perfil**:
Quién es un perfil: su voz propia, sus temas, sus credenciales reales y lo que nunca dice. Es `ficha.md` en la carpeta del perfil y nace con él, junto a los demás archivos mínimos (voz y tono, ICP, research, sistemas de diseño y de video y personajes de marca); la estrategia es opcional. Al crear un perfil se puede copiar de otro su configuración visual (templates con sus tokens, sistemas de diseño y de video, personajes de marca y skills de sus templates): cada copia es independiente y su historial empieza con la versión del original de la que salió.
_Avoid_: biografía, perfil (para el archivo)

**Ficha de servicio**:
Los datos oficiales de un servicio de la taxonomía (qué es, para quién, qué incluye, formato y duración, precio, datos con vigencia y lo que nunca se afirma). Es una base de la carpeta `servicios` cuyo archivo se llama como el servicio; cada dato con fecha dice "vigente hasta AAAA-MM-DD". El productor y el revisor reciben la del servicio de la pieza y el planner, todas.
_Avoid_: ficha técnica, brochure, datos del producto

**Cifra sin respaldo**:
Una cifra con unidad o peso comercial (porcentaje, monto, "N veces", plazo, cantidad de personas o empresas, años de experiencia) que el agente escribió en la pieza y no está en la ficha del servicio de la pieza (fuera de lo que nunca se afirma y de los datos con la vigencia vencida), en las bases que mantiene una persona ni, dentro de una lámina, en su `source`. La idea de la pieza, el research semanal, los aprendizajes y las fichas de otros servicios no respaldan cifras. El agente reintenta con la lista; si insisten, la pieza llega igual a revisión con un aviso.
_Avoid_: dato inventado, cifra falsa

**Boceto**:
Hoja de escenas que se revisa dentro de produciendo antes de renderizar el video. Cada captura numerada muestra un gráfico de la composición con la zona segura marcada. El agente revisa la hoja antes de que la persona la anote o la apruebe. La automatización «Aprobar boceto», apagada por defecto, permite pasar directamente al render. La música y los efectos se revisan en el video final.

**Anotación**:
Lo que la persona pide cambiar al revisar una pieza, apuntado a un destino: el copy de todos los canales, el copy de un canal (`perfil/red`), una lámina por su número, una escena del boceto por su número, el guion o la pieza en general. El copy de un canal solo cambia con una anotación general, una del copy o una de ese canal. El revisor cambia solo los destinos anotados; si toca una lámina sin anotación, queda un aviso en el historial. Una anotación general vale para toda la pieza. En un motion el número es el de un beat del guion (el motion no tiene boceto): si la anotación pide movimiento o lo visual, el revisor deja el guion igual y solo se rehace la composición; si pide texto o estructura, se rehacen los beats anotados y luego la composición, y si toca un beat sin anotación queda un aviso en el historial.
_Avoid_: nota, comentario, feedback

**Regeneración**:
Una ejecución del revisor acotada a una lámina o al copy de una pieza en revisión, con la anotación de ese destino si la tiene. Se guarda solo esa parte: el resto de la propuesta queda tal cual y las láminas se renderizan de nuevo solo si cambió una. Pasa por las mismas verificaciones que una propuesta y deja un evento en el historial.
_Avoid_: rehacer, reintentar, volver a correr (eso repite una ejecución)

**Versión de un archivo**:
El contenido que tuvo una base, ficha, skill, plantilla, agente o asset del workspace en un momento, con su hora y su origen (Archivos, la creación del archivo inicial, un aprendizaje promovido, el planner, una actualización numerada con origen `actualizacion` o una restauración). Las actualizaciones también registran los borrados. Archivos muestra el historial de los documentos y la diferencia entre dos versiones. Restaurar una deja una versión nueva. Se conservan las últimas `VERSIONES_POR_ARCHIVO`.

**Bloque de valores**:
Los números y las listas de una regla de copy, guion o diseño, al inicio de `sistema-de-video.md` o `sistema-de-diseno.md` del perfil, una línea `clave: valor` cada uno. El servidor calcula, valida y arma la regla del agente con ellos; el texto del documento explica la regla sin repetirlos. Archivos no guarda un bloque mal formado y, si falta un valor, la ejecución falla con su nombre y su documento.
_Avoid_: constantes, configuración (para estos valores), parámetros

**Actualización del workspace**:
Cambio numerado que el servidor aplica una sola vez al arrancar. Puede agregar, reemplazar o borrar archivos compartidos y de los perfiles. Archivos avisa si reemplazó cambios manuales. Revertir la actualización devuelve todos sus archivos al estado previo como restauración y el siguiente arranque respeta la reversión.
_Avoid_: backup, revisión, snapshot

**Anotación «música»**:
En revisión, la persona elige otro tema de la biblioteca para el reel grabado. Si es el único ajuste, la versión nueva conserva la imagen, el plan y el copy y vuelve a mezclar la voz original, los efectos y el tema elegido.

**Música de la pieza**:
El tema de fondo que la persona elige en preproducción para un reel, un motion o una story de video. El productor propone temas de la biblioteca de sonidos según el ánimo y la duración de la pieza. El sistema de video del perfil define cuántos propone (inicialmente tres). La persona los escucha en la tarjeta, marca uno o sube otro a la biblioteca y lo marca. Sin elección no se aprueba la preproducción. La elección queda en el historial y protege el tema contra borrado hasta que la pieza se publica o cambia de tema.

**Biblioteca de sonidos**:
Los temas de música y los efectos de sonido compartidos entre perfiles, en la vista Sonidos. La persona sube cada tema a mano y lo etiqueta con ánimo, BPM, duración y enlace de origen, que respalda la licencia. El ánimo sale de una lista editable de la biblioteca. Los efectos llegan al workspace por una actualización; los primeros son los 6 sintetizados del video de prueba (pop, whoosh, step, ding, sparkle, tap). La lista inicial de temas de Pixabay sin Content ID está en `docs/musica-pixabay.md`; Pixabay no permite bajarlos de forma automática.
_Avoid_: banco de audio, librería de música, assets de audio

**Research semanal**:
Lo que el planner investiga en la web para planificar una semana. Se guarda un archivo por semana en la carpeta `research` (fuera de las bases, visible en Archivos) y un índice apunta al último. Es contenido traído de la web, no confiable: solo el planner lo recibe, marcado así; el productor y el revisor no lo leen y no es fuente válida de cifras ni hechos de la marca.
_Avoid_: research (a secas, es también la base `research.md`), investigación, histórico de research

**Reglas aplicadas**:
La lista breve de reglas y bases (voz, ICP, formato, ficha de servicio, ficha del perfil del canal, reglas de la red) que el productor o el revisor informa haber aplicado en una versión de la pieza. Cada una nombra la base por su ruta en el perfil que corresponde (el dueño o el perfil del canal) y la regla; se guarda con la versión y la revisión la muestra en el panel "Reglas aplicadas", con enlace a la base en Archivos, para corregir la base y no la pieza suelta.
_Avoid_: citas, fuentes (la fuente es el dato verificable de una lámina)

**Manifiesto de contexto**:
El archivo del workspace (`contexto/manifiesto.md`, editable desde Archivos) que dice qué bases y qué skills recibe cada agente según el formato de la pieza, con `reel-grabado` para un reel desde video grabado y `todos` para lo que aplica a cualquier formato. El servidor pone el texto de esas bases y skills al principio del prompt, en el orden del manifiesto; el agente no lee `bases/` por su cuenta. En el lugar de `aprendizajes.md` van los aprendizajes aprobados que aplican a la pieza, no el archivo. Las fichas de servicio no van en el manifiesto, y las skills del frontmatter del agente se precargan siempre.
_Avoid_: lista de bases, contexto (a secas), config de agentes

**Informe semanal**:
Lo publicado y medido en los últimos 7 días, que una automatización semanal (lunes 08:00 de fábrica, editable y apagable como las demás, sin agente) arma sola con el cálculo del rendimiento reciente y guarda en la carpeta `informes` del workspace, un archivo por día de generación. Trae el resumen (piezas con métricas y publicadas sin métricas, alcance, guardados, compartidos, conversiones) y las mejores y peores; el aviso de muestra chica usa el umbral escalado a la semana (menos de 3 piezas); Analítica muestra el último y deja abrir los anteriores. Sin cuenta de Instagram conectada se genera igual, con el aviso.
_Avoid_: reporte, resumen semanal

**Aprendizaje**:
Una regla general que el revisor propone al aplicar los ajustes de una pieza, con un alcance sugerido (global, el formato de la pieza o su servicio) y sugerido para el perfil de la pieza. Queda **pendiente**, ligado a esa pieza, y no cambia ninguna base hasta que una persona decide en la vista Aprendizajes: lo **aprueba** eligiendo el alcance (rechazado si tiene cifras), lo edita, lo **descarta** o, si se parece a uno aprobado, lo **fusiona** con ese. Además del alcance, cada aprendizaje tiene perfiles: sin perfiles llega a las piezas de todos (así quedaron los de antes) y con perfiles, solo a las de esos; la vista Aprendizajes y la pestaña del perfil se filtran por perfil. Un aprobado llega solo a las piezas de su alcance y sus perfiles (al planner, solo los globales del perfil para el que planea) hasta que se **promueve** a una base o skill, donde queda escrito, o se **archiva**. Hay un tope de aprobados a la vez (`APRENDIZAJES_ACTIVOS`); al llegar, hay que promover o archivar uno. Los que tenía la base `aprendizajes.md` se importaron como aprobados globales.
_Avoid_: lección, regla aprendida, feedback

**Catálogo de skills**:
Las skills de video que se eligen por función (subtítulos, composición, transiciones, cámara y zoom, gráficos, efectos sonoros, música y animaciones), compartidas por los perfiles y consultables en la vista Catálogo de skills sin llamar a Claude. Cada **entrada** es una carpeta en `catalogo/` del workspace con su `SKILL.md` y su ejemplo local: el bloque del inicio declara `name`, `description`, `version`, `categoria`, `formatos`, `capacidades`, `recursos`, `origen` (procedencia), `licencia`, `ejemplo` y sus parámetros (`parametros.<clave del sistema de video>: valor`, con los tipos del bloque de valores); el texto son las instrucciones creativas. Vive fuera de `.claude/skills` y del manifiesto de contexto: ni Claude Code ni el manifiesto la cargan, así que una opción llega al agente solo cuando se elige. Ver ADR 0004.
_Avoid_: biblioteca de skills, plugin, preset

**Borrador de skill**:
El `SKILL.md` de una entrada del catálogo que se edita o se crea en la sección Skills (Editar o Nueva skill en el Catálogo de skills), guardado aparte del catálogo: ningún agente lo lee. Su chat con Claude es propio: no ve plantillas, marca, perfiles ni otras conversaciones, y la propuesta de Claude (el `SKILL.md` completo) solo llega al borrador cuando la persona la aplica. Con un **video de referencia** aportado por la persona, Claude mira sus frames y propone ritmo, composición y estilo; si el análisis falla, el borrador queda igual. El borrador muestra lo que diría el catálogo (formatos y motivos, como capacidades que el motor no tiene) y el impacto en preferencias y piezas. **Activarlo** exige una entrada válida, ejecutable en algún formato y con versión mayor que la activa; escribe el `SKILL.md` con una versión de origen `skills` y el historial conserva las anteriores, que se pueden restaurar como borrador. Las piezas aprobadas conservan la versión con que se aprobaron. Ver ADR 0004.
_Avoid_: skill en edición, versión pendiente

**Capacidad de render**:
Lo que el motor sabe ejecutar al componer un video (subtítulos karaoke o editoriales, gráficos de la biblioteca, música de fondo, efectos sonoros, composición GSAP), aportado por un **adaptador** que dice en qué formatos la ejecuta, qué parámetros lee y qué recursos necesita la pieza (los subtítulos, una voz con tiempos por palabra: el video grabado o la voz en off). Una entrada del catálogo pide las suyas y hereda esos recursos; una instrucción por sí sola no implementa un efecto.
_Avoid_: feature, plugin, efecto (para la capacidad)

**Opción ejecutable**:
Una entrada del catálogo que el motor puede producir en un formato: está bien declarada, su identificador es único, tiene su ejemplo, sus parámetros valen para sus capacidades y el motor tiene todas ellas en ese formato. Una entrada que no lo es muestra el motivo por formato y no se ofrece en él.
_Avoid_: opción disponible, compatible (a secas)

**Preferencia de skills**:
Cómo se decide una función de video (subtítulos, composición, transiciones, cámara y zoom, gráficos, efectos sonoros, música, animaciones) en las piezas de un formato: **automático** (el productor elige según la idea entre las **opciones ejecutables** de ese formato), **fijo** en una opción del catálogo o **desactivado** (la función se omite). Se pone en el perfil para su reel, su motion y su story de video por separado, y para cada red en ese formato; la persona hace una **excepción** en la pieza durante la preproducción, que no cambia otras piezas. Manda la excepción de la pieza, después la red y el formato, después el perfil y, si nadie decidió, el productor. Una función que un nivel no nombra la hereda del siguiente, así que un desactivado explícito no se pierde al heredar; si las redes de una pieza terminan pidiendo distinto, la pieza decide. Un perfil nuevo no tiene ninguna: todo queda en automático. Ver ADR 0004.
_Avoid_: ajuste de skills, configuración de video, preset

**Paquete Squai**:
Opciones de gráficos, subtítulos, música y efectos del catálogo de video. La actualización 139 las fija en los perfiles existentes donde faltaba una preferencia. El cierre con logo solo se fija en motion si el perfil ya tiene logo. Cada entrada con `seleccion: manual` requiere una elección fija y queda fuera del menú automático de perfiles nuevos. Las preferencias y los archivos anteriores se recuperan al revertir la actualización. Ver [ADR 0004](docs/adr/0004-skills-de-video-y-salidas-por-publicacion.md).

**Estilo de subtítulos**:
Cómo se dibujan los bloques de subtítulos, según la capacidad de la opción elegida: **karaoke** enciende la palabra que se dice; **editorial** muestra la frase entera en papel sobre una banda de tinta, sin resaltar palabras. La transcripción y sus tiempos por palabra no dependen del estilo: cambiarlo vuelve a cortar los bloques con los parámetros de la opción (`subtitulos.*`, también la franja) sin volver a transcribir. Sin subtítulos no hay bloques ni franja reservada, pero las palabras siguen para bajar la música bajo la voz. Ver ADR 0004.
_Avoid_: tipo de subtítulo, plantilla de subtítulos

**Selección de skills**:
Lo que queda de cada función en una pieza de video: la opción del catálogo (o ninguna), quién la decidió y el motivo, que en automático es el que da el productor. Se propone en la misma ejecución de la preproducción y se ve en la pieza con sus controles antes de aprobar; una opción fija que el motor no ejecuta en el formato dice por qué y no deja aprobar. Al aprobar queda en el plan de la pieza con la versión, las capacidades, los parámetros y las instrucciones de cada opción: producir, rehacer el boceto y revisar la usan sin volver a elegir, y un cambio posterior del catálogo no la altera. Solo las instrucciones de lo elegido llegan al agente.
_Avoid_: skills activas, configuración de la pieza
