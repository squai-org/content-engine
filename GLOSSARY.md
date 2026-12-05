# Content Engine

Planea, produce, revisa y publica contenido de Instagram con agentes de Claude Code y una persona que aprueba.

## Lenguaje

**Pieza**:
Una publicación de Instagram (post, carrusel, reel o story) desde que es idea hasta que se publica.
_Avoid_: item, post (para la unidad completa), contenido

**Estado**:
La etapa en la que está una pieza: idea, produciendo, revision, ajustes, aprobada, publicando, publicada o error.
_Avoid_: status (en prosa), fase

**Ciclo de vida de la pieza**:
Las reglas que dicen a qué estado puede pasar una pieza, quién puede moverla y qué provoca cada cambio (registro en el historial, automatizaciones, vuelta atrás al cancelar).
_Avoid_: flujo, workflow, máquina de estados

**Ejecución**:
Una corrida de un agente (planner, productor o revisor) sobre una pieza o sobre la semana.
_Avoid_: job, run, tarea

**Costo de la ejecución**:
Lo que costó correr una ejecución: dólares, tokens (entrada, salida, lectura y escritura de caché), turnos y duración que informa Claude Code al terminar. Si la ejecución tuvo varios intentos, los suma; una ejecución fallida también conserva su costo. La pieza acumula el de sus ejecuciones y la semana, el de las ejecuciones creadas desde el lunes.
_Avoid_: gasto, consumo, precio

**Automatización**:
La regla que encola una ejecución sola: cuando una pieza entra a un estado o cada semana a un día y hora. También dice qué agente corre esa acción; apagarla solo evita que se dispare sola, y el agente se sigue usando cuando la persona la pide a mano.
_Avoid_: hook (en prosa), trigger, disparador, regla automática

**Cola de ejecuciones**:
El orden en que esperan, corren, se reintentan o se cancelan las ejecuciones, de a una por vez.
_Avoid_: worker, jobs, cola de trabajos

**Palabra de CTA**:
La palabra única que la persona escribe por mensaje directo para pedir más información sobre una pieza. La propone el productor según las reglas de voz y se guarda en la pieza sin tildes y en mayúsculas; no puede repetirse en las últimas piezas programadas o publicadas, y si se repite el productor reintenta con ese motivo. La pieza publicada también lleva las conversaciones o inscripciones atribuidas, que se cargan a mano.
_Avoid_: keyword, código, CTA (el CTA a secas es la llamada a la acción de la taxonomía)

**Plantilla**:
El diseño con el que una pieza se convierte en láminas o en video. Declara su tamaño, los formatos para los que sirve y si se anima como video.
_Avoid_: template (en prosa), diseño, tema

**Medios de la pieza**:
Los archivos de una pieza: el video grabado que sube la persona, su transcripción y las láminas o el video de cada versión.
_Avoid_: assets, adjuntos, material (material es solo el video grabado)

**Cuenta de Instagram**:
La cuenta donde se publican las piezas y de donde sale la analítica. Está lista para publicar mientras su conexión no haya vencido.
_Avoid_: conexión (para la cuenta completa), perfil, Meta

**Registro**:
Un evento del servidor (arranque, error de una ruta) con hora, nivel (info, aviso o error), mensaje y, si aplica, la pieza, la ejecución o el request a los que toca. Sale por la salida estándar, se consulta en la pestaña Registros de Servidor y se borra a los 30 días.
_Avoid_: log (en prosa), bitácora, historial (el historial es el de una pieza)
