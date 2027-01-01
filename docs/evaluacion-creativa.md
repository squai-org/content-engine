# Evaluación creativa

Dice si un cambio de modelo, instrucciones, skills o memoria mejora las piezas o las vuelve más rígidas ([#251](https://github.com/squai-org/content-engine/issues/251)). Produce varias veces los mismos encargos reales con dos versiones de la app, por ejemplo `main` y `v2`, y compara las piezas terminadas.

El [set de regresión](../README.md#set-de-regresión) revisa una llamada al productor contra las reglas del código, y sirve antes de cambiar un prompt. Esta evaluación hace pasar cada encargo por la app completa y juzga lo que la persona vería.

## Qué hace

1. **Copia los datos** de cada versión. La copia sale sin tokens ni credenciales de las redes, sin trabajos pendientes y sin automatizaciones.
2. **Reúne los casos**: hasta 50 encargos que ya se produjeron, repartidos entre perfiles y formatos, alternando los que salieron mal con los que salieron bien. Un caso salió mal si la persona pidió ajustes o si su producción falló. No entran los reels, las stories ni los motion con voz: dependen de una grabación. Los que salieron mal quedan como regresión obligatoria y el resto como exploración; se cambia en `required`, en `casos.json`.
3. **Produce** cada caso varias veces con la cola y el ciclo de vida de esa versión. Cada intento parte de una copia limpia, de la que se quita la pieza original.
4. **Mide el parecido** de la primera frase, del texto completo y de la imagen, entre intentos del mismo caso, con los demás casos y con las 10 piezas más recientes. Solo compara piezas del mismo perfil.
5. **Muestra pares a ciegas.** La persona elige entre dos piezas del mismo caso, con los lados al azar. Aparte, dice de cada pieza si sirve: pueden servir las dos o ninguna. La página no recibe qué versión hizo cada una, y el informe no dice quién va ganando hasta terminar los pares, las aceptaciones y las notas.
6. **Califica** 24 piezas con los criterios. El modelo califica las mismas piezas, y sus notas solo cuentan en un criterio cuando coinciden con las de la persona.

Nunca publica: las dos redes se reemplazan por una que rechaza cualquier uso. Si algo intenta publicar, la corrida se detiene y deja de valer. Tampoco cambia el modelo, las skills ni la marca de la app: el resultado lo aplica una persona.

## Criterios

Están en `.claude/agents/evaluador.md`, que se cambia desde el chat. Cada sección `##` es un criterio, y un juez distinto califica cada uno sin ver los demás. Agregar, quitar o cambiar una sección no requiere tocar el código. Si un criterio cambia, sus notas anteriores dejan de valer. Quien produce las piezas no puede leer el documento: se borra de cada copia de trabajo.

## Comandos en la VM

`deploy/v2/evaluacion.sh` corre todo con el usuario y la sesión de Claude de V2, en `/var/lib/contenido-evaluacion`, sin acceso a los datos vivos ni a los secretos. Instalarlo una vez, con V2 ya desplegada con esta función:

```sh
sudo install -m 755 /opt/content-engine-v2/current/deploy/v2/evaluacion.sh /usr/local/libexec/content-engine-v2/
alias evaluacion='sudo /usr/local/libexec/content-engine-v2/evaluacion.sh'
```

Preparar. No gasta:

```sh
evaluacion preparar v2 v2          # primero v2: trae la herramienta
evaluacion preparar main main
evaluacion reunir main             # o v2: la que tenga más encargos reales
sudo less /var/lib/contenido-evaluacion/resultados/casos.json
evaluacion producir main           # solo estima
evaluacion producir v2
```

Producir. **Gasta** hasta lo que diga `--gasto`, en dólares:

```sh
evaluacion producir main --gasto 5 --veces 1   # una vuelta corta para ver el costo real
evaluacion producir v2 --gasto 5 --veces 1
evaluacion producir main --gasto <USD>
evaluacion producir v2 --gasto <USD>           # cuando termine la anterior
```

Revisar, calificar y leer el informe:

```sh
# Desde el computador, con el túnel abierto: http://localhost:8790
ssh -L 8790:127.0.0.1:8790 <usuario>@<vm>
evaluacion revisar main v2
evaluacion calificar main v2 --gasto <USD>     # las 24 piezas que calificó la persona; si coincide, repetir para el resto
evaluacion informe main v2
```

Si se corta o se acaba el gasto, el mismo comando continúa donde quedó. Un rechazo de la app cuenta como resultado y no se repite. Si se debió a la instalación, por ejemplo un navegador que faltaba, borrar su línea de `corridas/<versión>/errores.jsonl`.

Para evaluar otro cambio, prepararlo con otro nombre y reutilizar los casos: `evaluacion preparar v2-prueba <rama o SHA>`. Para borrar todo, eliminar `/var/lib/contenido-evaluacion`.

## Comparar dos modelos

Dos corridas con el mismo código, los mismos datos y los mismos casos, que solo cambian en el modelo o en el esfuerzo del agente que produce:

```sh
evaluacion producir con-opus --datos v2 --modelo opus --esfuerzo high --gasto <USD>
evaluacion producir con-sonnet --datos v2 --modelo sonnet --esfuerzo high --gasto <USD>
evaluacion revisar con-opus con-sonnet         # y calificar e informe, igual que arriba
```

- Solo se ofrecen los modelos y esfuerzos comprobados con la versión instalada de Claude Code, los mismos del chat. `--agente` evalúa a otro agente.
- La elección se aplica en la copia de cada intento y solo a ese agente. Los demás, y el que califica, siguen con el suyo.
- La corrida guarda el commit, la versión de Claude Code, la huella de los datos y de cada pedido, los ajustes y los topes. Si algo cambia a la mitad, no continúa: hay que usar otro nombre.
- Para decir que la diferencia es del modelo, lo demás tiene que ser igual. Si también cambia otra cosa, el informe lo llama comparación de configuraciones y dice qué cambió. Con la misma configuración dos veces, mide la variación entre intentos.
- Si el agente no intervino o respondió otro modelo, la comparación no vale y el informe dice por qué.

## Medir el proceso creativo del #249

Compara la app de antes con la de después de [#249](https://github.com/squai-org/content-engine/issues/249), con los mismos casos. Se puede hacer con el cambio ya desplegado: al trabajar con una versión anterior, la herramienta deshace en su copia las actualizaciones del workspace que esa versión no conocía, así que cada una usa sus instrucciones y sus skills.

```sh
evaluacion preparar v2 v2          # si ya estaba preparada de antes de este cambio, borrar todo y empezar de nuevo
evaluacion preparar antes 42dad93
evaluacion preparar despues v2
evaluacion reunir antes
evaluacion producir antes --gasto 5 --veces 1      # y lo mismo con despues, para ver el costo real
```

Después, tres veces cada una y `revisar`, `calificar` e `informe antes despues` como arriba. Mirar tres cosas: si las personas prefieren las nuevas, si se parecen menos entre sí y a las recientes, y cuánto cuesta cada pieza.

Para saber si la mirada nueva ayuda, preparar una tercera copia (`evaluacion preparar mirada v2`), poner `enabled: true` en `resultados/datos/mirada/workspace/.claude/agents/critico.md` y compararla con `despues`. Encenderla en la app solo si gana.

Lo mismo sirve al cambiar de modelo o al retirar un [límite](limites-de-los-agentes.md).

## En local

`npm run evaluacion -- <comando>` hace lo mismo sobre `data/evaluacion`, o la carpeta que diga `EVALUACION_DIR`. La primera copia es `npm run evaluacion -- copiar v2 <carpeta de datos>`, y `--app <carpeta>` indica el código de la versión. Con `CI` definida se niega a gastar. Los casos y las piezas son contenido real y quedan fuera de git.

## Cómo leer el informe

- **Rigidez**: más parecido con otros casos o con las piezas recientes es más repetición. Entre intentos del mismo caso algo de parecido es normal.
- **Diferencias**: van caso a caso, con intervalo del 95 %. Si el intervalo pasa por cero, el informe dice «no concluyente».
- **Aceptación**: un rechazo de la app cuenta como no aceptado. Lo que no se sabe va aparte, como «sin datos», y no cuenta como fallo ni como acierto.
- **Costo por pieza aceptada**: todo lo que gastó la corrida, también en intentos fallidos, entre las piezas aceptadas. Si falta algún importe es un mínimo y dice de cuántos intentos lo hay. Sin aceptadas no se calcula.
- **Casos que empeoran**: van uno por uno aunque la media suba. La primera versión del comando es la referencia.
- **Sin verificar y sin respaldo**: salen del informe del copy, medido en la copia aunque la revisión esté apagada en la app.
- Una versión puede repetirse menos y cumplir peor. Por eso no hay una nota única.

## De dónde sale el método

De lo que publica Anthropic:

- Empezar con 20 a 50 tareas sacadas de fallos reales, juzgar el resultado y no el camino, partir cada intento de un entorno limpio, usar un juez por dimensión con la opción de no saber, y calibrarlo con personas: [Demystifying evals for AI agents](https://www.anthropic.com/research/demystifying-evals-for-ai-agents).
- Comparar sin saber cuál es cuál: [Improving skill-creator](https://claude.com/blog/improving-skill-creator-test-measure-and-refine-agent-skills).
- Usar para calificar un modelo distinto al que produjo, y medir la consistencia con similitud de coseno: [Develop tests](https://platform.claude.com/docs/en/test-and-evaluate/develop-tests).
- Comparar en pares y dar el error de cada resultado: [A statistical approach to model evals](https://www.anthropic.com/research/statistical-approach-to-model-evals).

Decisiones de este proyecto, sin una fuente que las respalde. Se pueden cambiar:

- El texto de los cuatro criterios.
- Medir el parecido por palabras en común, no por significado, para no depender de otro servicio. Dos frases con la misma idea y otras palabras salen distintas.
- La huella de imagen de 64 bits: compara la distribución de luces y sombras, no el estilo.
- Lo que se le exige al modelo para calificar solo, por criterio: 20 piezas en común, al menos 5 aprobadas y 5 reprobadas por la persona, y 80 % de coincidencia en cada grupo.
- Tres intentos por caso, 24 piezas calificadas y 10 piezas recientes.

## Límites

- `main` y `v2` corren con sus propios datos, incluidos sus documentos de marca y sus aprendizajes. La diferencia es de la instalación completa, no solo del código.
- La preproducción se aprueba tal como sale. No mide cómo responde cada versión a las correcciones.
- Las versiones se producen una después de otra, no a la vez.
- La persona decide sobre todas las piezas: con 30 casos y 3 intentos son 90 pares. Para una revisión más corta, producir menos casos con `--solo` o menos intentos con `--veces`.
