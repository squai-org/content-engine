# Cada agente conoce solo su perfil, su pieza y lo General

Estado: aceptado (2026-12-26)

## Contexto

Los agentes son los mismos para todos los perfiles y corren en un solo workspace. Hasta ahora lo que separaba un perfil de otro era qué documentos se ponían en el prompt. Con Claude Code real se comprobó que un agente de un perfil podía leer los documentos de otro, su historial de versiones, los hilos guardados de otros chats y una memoria común, y que una lista de carpetas permitidas no lo impide: el directorio de trabajo se lee completo. Además varias consultas respondían por Squai cuando no se decía el perfil, un aprendizaje podía valer para todos y el productor de una pieza escribía el texto de las cuentas ajenas con la ficha de sus dueños ([#245](https://github.com/squai-org/content-engine/issues/245)).

## Decisión

- **El límite lo pone el servidor.** Cada ejecución lleva su perfil. `src/server/isolation.ts` arma, al lanzarla, una regla que niega cada carpeta que no es de ese perfil ni General, también dentro de `.versiones/`. Lo que ninguna regla permite se niega sin preguntar (`--permission-mode dontAsk`). Una ejecución sin perfil solo lee lo General.
- **Lo General se declara.** Es la lista `GENERAL`. Una carpeta nueva en la raíz no la lee nadie hasta que se agrega ahí, y no lleva datos de una marca.
- **Una consulta de perfil exige el perfil.** Sin él la API responde 400. Squai no es el valor por defecto.
- **Un aprendizaje es de un perfil.** Los que valían para varios o para todos se copiaron a cada uno, con `copied_from` hacia el original. Un perfil nuevo no hereda ninguno. Un aprendizaje no se promueve a una skill General.
- **El texto para la cuenta de otro perfil es un encargo aparte.** Corre después de terminada la pieza, con el perfil de esa cuenta: recibe la pieza (láminas o guion y el texto con que sale en la cuenta de su dueño) y los documentos, aprendizajes y permisos de ese perfil. El productor y el revisor de la pieza no ven esas cuentas. Si el encargo falla, la pieza llega a revisión con un aviso y no se aprueba sin ese texto.
- **La memoria de Claude está apagada salvo con carpeta propia.** Se activa solo si existe `bases/perfiles/<perfil>/memoria`. Al arrancar se compara la carpeta que informa Claude Code con la esperada; si no coinciden, la ejecución se corta. Este ADR no crea esas carpetas: eso es de [#250](https://github.com/squai-org/content-engine/issues/250).
- **Un informe por perfil**, con todas sus cuentas conectadas y su planificación, en su carpeta.

## Alternativas

- **Un workspace o un usuario del sistema por perfil.** Aísla más, pero separa lo General y obliga a repartir las actualizaciones del workspace. Queda como salida si las reglas de Claude Code no bastan.
- **Pedirlo en el prompt.** No es un límite.
- **Que el productor siga escribiendo todos los textos con las dos fichas.** Mezcla dos marcas en la misma ejecución.

## Consecuencias

- Una pieza con cuentas de otro perfil cuesta una ejecución más por cada una.
- Las reglas se arman al lanzar: un perfil creado mientras corre una ejecución no está entre lo que esa ejecución tiene negado.
- El límite depende de cómo Claude Code aplica sus permisos. `tests/aislamiento-claude.test.ts` lo comprueba con el CLI real donde está instalado, también en CI. Hay que correrla, con `npm run comprobar-claude`, antes de cambiar la versión de Claude Code.
- Los resultados largos de herramientas que Claude Code guarda en su carpeta de configuración tampoco se leen.
- `tests/dos-perfiles.test.ts` recorre todos los agentes con un señuelo en cada perfil. Un agente nuevo se agrega ahí. Los que solo ayudan a otro corren dentro de Claude Code y se comprueban en `tests/claude-comprobado.test.ts`.
