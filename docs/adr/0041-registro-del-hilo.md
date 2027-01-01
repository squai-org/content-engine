# Un hilo largo recupera lo decidido, no solo lo reciente

Estado: aceptado (2026-12-30)

Amplía el [ADR 0020](0020-contexto-del-hilo-y-seguimiento.md).

**Reemplazado en parte por el [ADR 0369](0369-cualquier-archivo-en-el-hilo.md):** con consola, un PDF anterior se abre en su ruta.

## Contexto

Al rehacer una sesión, el hilo volvía desde lo más reciente hasta 40.000 caracteres y del resto solo se decía cuántos mensajes faltaban: una decisión antigua se perdía. Los adjuntos anteriores iban por otro camino, sin contar en ese tope, así que volvían todos cada vez.

## Decisión

- **El registro del hilo se calcula, no se guarda.** Sale de los mensajes, los encargos y las propuestas cada vez que se rehace la sesión o se mira el hilo. No hay copia que invalidar: un hilo de antes también lo tiene, y repetir la reconstrucción da lo mismo.
- **Decidido es solo lo que la persona confirmó en la app.** Una decisión deja de estar si otra posterior sobre lo mismo la corrige en cualquier hilo del perfil, si su pieza ya no está, si su acción dice que ya no rige (una guía o un recurso retirados, un aprendizaje corregido, una publicación que se movió en el calendario) o si repite algo quitado de la memoria. El objetivo es el último pedido que abrió trabajo, y dice si se confirmó.
- **Lo que solo se dijo de pasada no se interpreta en el código.** El registro marca `confirmado: false` y el coordinador puede leer el mensaje con `leer_mensajes`. Cuándo preguntar va en su documento, al que la actualización 291 suma ese apartado si no lo tiene.
- **Lo retirado no vuelve por ningún camino.** Si se quita una pieza, un recurso o la guía, los mensajes que los citaron o los trajeron, con su respuesta, sus encargos y sus adjuntos, no van en el contexto ni se leen con las herramientas. Lo que solo se reemplazó por otra decisión sí se puede leer, marcado como no vigente.
- **Un solo tope para lo que vuelve:** encargos, registro, mensajes y adjuntos anteriores. El pedido actual va aparte y entero. Un intercambio vuelve completo o no vuelve. Un adjunto que no cabe queda con su nombre y con cómo leerlo: `abrir_adjunto` abre textos e imágenes.
- **Una sesión no se retoma si se retiró una pieza, un recurso o un adjunto del hilo que pudo leer**, aunque no conste que lo abrió. Una de antes de anotar qué pudo leer se rehace una vez.
- **El seguimiento anota cuántos caracteres volvieron**, junto al motivo. No guarda el contenido.

## Alternativas descartadas

- **Un resumen escrito por el modelo:** cuesta otra llamada, puede convertir una suposición en decisión y hay que invalidarlo con cada cambio.
- **Una tabla con el registro:** es una segunda versión de datos que ya están, con sus propios momentos para quedar vieja.

## Consecuencias

- Una elección que nunca pasó por una propuesta no aparece como decidida.
- Un mensaje que habla de lo retirado sin citarlo ni adjuntarlo sí puede volver: no hay con qué reconocerlo.
- Un PDF anterior que no cabe no se puede volver a abrir desde el chat: hay que adjuntarlo otra vez.
- Cambiar el logo desde la Biblioteca no quita del registro la decisión anterior sobre el logo. La marca vigente es siempre la de sus documentos.
