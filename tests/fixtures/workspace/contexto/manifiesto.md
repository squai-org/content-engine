# Manifiesto de contexto

Dice qué bases y qué skills recibe cada agente según el formato de la pieza. El servidor pone su texto al principio del mensaje, en este orden, así el agente no gasta turnos en leerlas.

- Cada sección `## agente` lleva el nombre del agente.
- Cada línea `- clave: a, b` dice qué recibe ese agente con esa clave. `todos` aplica a cualquier formato; las demás claves son formatos (`post`, `carrusel`, `reel`, `motion`, `story`) o `reel-grabado`, un reel hecho desde un video grabado. Con `reel` el productor escribe el guion que la persona va a grabar.
- Lo que termina en `.md` es una base de `bases/`; lo demás es una skill.
- `aprendizajes.md` no se lee del archivo: en su lugar van los aprendizajes aprobados que aplican a la pieza (globales, de su formato o de su servicio). Se aprueban en la vista Aprendizajes.
- Las fichas de servicio no van aquí: el servidor da a cada agente la que le toca.
- Las skills del frontmatter de cada agente se precargan siempre: aquí van solo las del formato.

## planner

- todos: voz-y-tono.md, estrategia.md, icp.md, research.md, sistema-de-diseno.md, sistema-de-video.md, aprendizajes.md

## productor

- todos: voz-y-tono.md, estrategia.md, icp.md, research.md, sistema-de-diseno.md, aprendizajes.md
- post: diseno-pieza
- carrusel: diseno-pieza, carrusel-squai
- story: diseno-pieza
- reel: sistema-de-video.md, diseno-pieza, video-reel
- motion: sistema-de-video.md, diseno-pieza, video-reel
- reel-grabado: sistema-de-video.md, graficos-sobre-video

## revisor

- todos: voz-y-tono.md, estrategia.md, icp.md, research.md, sistema-de-diseno.md, aprendizajes.md
- post: diseno-pieza
- carrusel: diseno-pieza, carrusel-squai
- story: diseno-pieza
- reel: sistema-de-video.md, diseno-pieza, video-reel
- motion: sistema-de-video.md, diseno-pieza, video-reel
- reel-grabado: sistema-de-video.md, graficos-sobre-video

## animador

- reel: sistema-de-video.md, aprendizajes.md, animador-reel
- motion: sistema-de-video.md, aprendizajes.md, animador-reel
