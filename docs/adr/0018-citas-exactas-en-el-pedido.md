# Una cita viaja en el texto del pedido con su identidad y su versión

Estado: aceptado (2026-12-28)

Amplía el [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md).

## Contexto

Una pieza publicada ya se podía citar por su enlace o su identificador, y quien producía recibía su resultado final con cinco fotogramas fijos, todos antes del segundo 8. No se podía citar un recurso desde el chat, ni una pieza sin publicar, ni decir qué se quería de cada referencia: «conserva la estructura de A y toma de B solo el fondo» llegaba sin saber cuál era A si las dos se llamaban igual ([#205](https://github.com/squai-org/content-engine/issues/205)).

## Decisión

- **Una cita es un texto exacto:** `pieza:<id>-v<versión>`, igual que `recurso:<id>-v<versión>`, que ya existía. El coordinador la copia en la indicación o en el encargo junto a lo que se quiere de ella. El papel es lenguaje, no un campo: caben papeles que nadie previó y la persona los lee y los corrige.
- **Cada cosa citada tiene un nombre propio en el mensaje.** Dos piezas con el mismo título quedan como `@Guía` y `@Guía (2)`, y el coordinador recibe a cuál corresponde cada una.
- **El servidor comprueba perfil, permiso y versión en cada paso:** al buscar, al enviar, al preparar la propuesta, al confirmarla y al producir. Entre uno y otro la referencia pudo desaparecer.
- **Nada se reemplaza en silencio.** Antes de confirmar, una referencia que falta detiene la propuesta y dice por qué. Al producir, el trabajo sigue sin ella, quien produce sabe que falta y la pieza lo avisa.
- **Un enlace nombra una publicación, no solo una pieza.** Cada destino pudo recibir otro archivo, así que el enlace es la cita y lleva al que salió ahí. Una versión exacta da solo sus archivos.
- **Un encargo recibe lo citado igual que una producción.** Quien piensa una idea o escribe un texto también abre el resultado final y elige qué mirar.
- **Un enlace o un identificador suelto sigue valiendo solo para piezas publicadas.** Un enlace que no es de una publicación del perfil no se descarga ni dice de quién es: queda como enlace adjunto.
- **Quien produce elige qué mirar de un video** con la herramienta `fotogramas`, en toda la duración y las veces que haga falta. Cada llamada admite 12 momentos, porque cada imagen gasta tokens.
- **Citar no copia nada en la Biblioteca.** Los archivos finales se ponen al lado del trabajo y se borran al terminar.

## Alternativas descartadas

- **Un campo «papel» con opciones** (estructura, fondo, tono): limita lo que se puede pedir y pone criterio creativo en el código.
- **Guardar las citas aparte del texto:** al corregir la indicación podrían quedar citas que el texto ya no menciona.
- **Más fotogramas fijos:** gastan en todos los videos y siguen sin mostrar el momento que importa.

## Consecuencias

- Los textos guardados llevan identificadores. Las tarjetas los muestran como nombres, con la fecha si dos se llaman igual.
- Una versión que ya no se conserva no se puede citar. Se dice, y no se toma la vigente en su lugar.
