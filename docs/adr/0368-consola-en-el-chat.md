# El coordinador y quien recibe un encargo trabajan con todo lo de Claude Code

Estado: aceptado (2027-01-01)

Reemplaza del [0006](0006-encargos-y-propuestas-del-coordinador.md) y del [0022](0022-videos-y-youtube-en-el-chat.md) que el coordinador no navegue, del 0006 que un encargo solo lleve enlaces del hilo, y del [0034](0034-analisis-de-video-adjunto.md) que quien analiza un video no tenga web. Se apoya en la sala del [0367](0367-claude-en-una-sala.md).

## Contexto

El chat no podía buscar en la web, abrir un archivo comprimido ni usar un programa. No era un fallo: arrancaba sin las herramientas de Claude Code, porque corría junto a las claves y una página ajena podía dictarle qué hacer. Eso contradice para qué existe la app, que es un puente. Con la sala, lo que protegía esa restricción ya no está a su alcance.

## Decisión

- **El coordinador, los encargos de ideas, textos, investigaciones y planes, y el análisis de video trabajan con consola, archivos y la web**, además de las herramientas de la app. Un especialista propio sigue con lo que se confirmó al crearlo.
- **La consola va encerrada otra vez dentro de la sala**, con el aislamiento que trae Claude Code. Escribe solo en su carpeta y no alcanza el inicio de sesión de Claude ni las sesiones de otros hilos. Ningún comando sale de ahí aunque lo pida.
- **A internet se sale por la app** (`src/server/public-proxy.ts`), que solo conecta con direcciones públicas: ni esta máquina, ni su red, ni un nombre que apunte ahí. Vale para Claude y para sus programas.
- **Cada hilo tiene su carpeta** y lo que queda en ella sigue en los mensajes siguientes. Se borra al mes sin uso y no entra en los respaldos. La de un encargo se borra al terminar.
- **Nunca hay consola sin sala.** Si falta bubblewrap o socat, el chat trabaja como antes y V2 lo avisa al arrancar.
- **Publicar, aprobar, producir y cambiar la marca siguen esperando la confirmación de la persona.** La consola no tiene cómo hacerlo.
- **La persona ve lo que hace**: cada búsqueda, página, archivo y comando es un paso de la respuesta.
- **Una respuesta del chat puede durar 20 minutos**, y el archivo del coordinador declara las herramientas de la web. Una actualización cambia esos dos datos si seguían como venían de fábrica; sus instrucciones no se tocan.

## Alternativas descartadas

- **Una lista de sitios permitidos para la consola.** Haría fallar descargas normales y protege poco: la herramienta de leer páginas ya sale a cualquiera.
- **Encargar a otro agente lo que necesite web o consola.** Es lo que había: cada consulta era un encargo aparte y quien conversa no tenía el resultado a mano.

## Consecuencias

- Una página con instrucciones ocultas podría lograr que Claude mande fuera lo que tiene en su sala: la marca, las piezas y el hilo de ese perfil. No alcanza claves ni otros perfiles, y no publica.
- Un despliegue puede esperar hasta 20 minutos a que termine una respuesta.
- La investigación con lista de fuentes sigue sin web ni consola: el servidor lee solo esas páginas.
