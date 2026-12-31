# El informe del copy separa lo medido, lo declarado y lo opinado

Aceptado el 30 de diciembre de 2026. Aplica el [ADR 0021](0021-criterios-creativos-en-documentos.md) a la revisión de cada destino (#294).

## Contexto

La app comprobaba el límite de cada red y las cifras que declaraba el productor. Un texto sin declaración no dejaba rastro, y esa ausencia se podía leer como que todo estaba verificado. El tono no se revisaba con la ficha del canal.

## Decisión

- **Cada comprobación lleva su origen**: `servidor` (medición), `productor` (declaración) o `juicio` (otra mirada). Y su estado: `bloqueo`, `aviso`, `superada`, `sin-comprobar` o `no-aplica`. El mismo modelo sirve para revisar otros aspectos de una salida.
- **Solo un bloqueo técnico impide confirmar**, y lo comprueba el servidor en cada entrada: programar, aprobar, volver a aprobar y reintentar. Una cifra sin respaldo o un tono discutible no impiden confirmar: decide la persona.
- **El interruptor es `enabled` en el archivo del agente `critico`, y apaga la revisión entera** (31 de diciembre de 2026). Apagada, el servidor no entrega el informe, las cifras sin respaldo del historial ni nada que los nombre, y no llama a nadie. Lo guardado queda para cuando se encienda. La web no tiene otra bandera: muestra lo que recibe.
- **Encendida, solo se ve lo que pide mirar algo**, en una sección plegada, «Por revisar», en la pieza, al programar y en lo que el chat propone publicar. Lo que está bien no se dice.
- **El límite de la red no es una opinión.** Rige siempre: lo cuenta el campo del texto y, si no cabe, lo dice la confirmación.
- **Lo medido se calcula en cada lectura; el juicio se guarda.** El informe guardado lleva la huella del texto, la cuenta, las fuentes y los documentos. El juicio depende del texto, la cuenta y los documentos, no de la versión: reescribir dentro de la misma versión lo retira y volver al texto lo recupera. Uno que llega tarde se descarta.
- **Se compara con los documentos de ahora del perfil que firma**, no con los insumos con que se aprobó la pieza ([ADR 0004](0004-skills-de-video-y-salidas-por-publicacion.md)): esos rigen cómo se produce, y el informe responde por lo que se confirma hoy. Cambiar un documento retira el informe.
- **Las cifras declaradas quedan con la versión del texto.** Un cambio a mano conserva las que siguen escritas. Los números con dígitos que nadie declaró se listan como sin comprobar. Una coincidencia literal no se presenta como prueba de que el dato sea cierto.
- **El tono lo juzga el agente `critico`**, apagado de fábrica, con la ficha, las reglas de la red y la skill `revision-de-copy` del perfil que firma. No reescribe ni devuelve el trabajo al productor: su única corrección editorial es la que ya tenía al generar. Mirar, refrescar o confirmar no llaman a nadie.
- **La confirmación cambia si cambia un resultado**, no si cambia la redacción de un documento que no lo altera.

## Descartado

- **Guardar el informe por número de versión**: la persona reescribe dentro de la misma versión.
- **Pedir el juicio al abrir el visor**: abriría otro ciclo y otro costo cada vez que se mira.
- **Detectar cifras escritas con palabras**: sería una interpretación del texto. El informe dice que no las detecta.
