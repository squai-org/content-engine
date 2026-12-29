# El trabajo de la IA va aparte de su respuesta

Estado: aceptado (2026-12-29)

Cambia el [ADR 0015](0015-actividad-en-vivo-del-chat.md) y sigue al [ADR 0016](0016-archivo-terminado-como-pieza.md) en lo que toca a una publicación.

## Contexto

En el hilo, lo que hacía la IA y lo que contestaba pesaban casi igual ([#194](https://github.com/squai-org/content-engine/issues/194)). El resumen del razonamiento era largo, a veces en otro idioma, y no le servía a quien revisa contenido. Además, cada mensaje empezaba con «Leyendo tu mensaje y las 39 piezas del perfil», aunque la IA no volviera a leerlas.

## Decisión

- **Una raya separa el trabajo de la respuesta.** Mientras trabaja, en ese lugar va la barra del kit. Al terminar queda «Trabajó 9 s», cerrado y encima de la respuesta.
- **Se ve qué hace ahora, los pasos y las notas; el razonamiento, no.** Una nota es lo que la IA dice antes de un paso: qué encontró o qué va a mirar. Va en el orden en que pasó. Si después no hay otro paso, no es una nota sino la respuesta o su despedida, y no se cuenta.
- **Las notas son los [avances](https://platform.claude.com/docs/en/build-with-claude/thinking/progress-updates) que da el proveedor.** Claude Code los pide por defecto y llegan en lugar del razonamiento: se tiene uno o el otro. Por eso el razonamiento del coordinador tampoco queda en su ejecución. Sus instrucciones le piden notas cortas, en español y sin detalles internos (actualización 275).
- **Lo que hizo se recoge con la primera palabra de la respuesta**, para que la respuesta quede sola.
- **Cómo se escribió el texto de una publicación es una nota más.** Ya no cabe en su tarjeta y es parte del trabajo.
- **El inicio dice solo «Leyendo tu mensaje».**

## Lo que el kit no define

Progreso de la IA, Acordeón, Chat y Tipografía cubren casi todo. Estas cuatro cosas no están en el kit y se aprobaron aparte:

| Qué | Cómo | De dónde sale |
|---|---|---|
| La línea cerrada que se abre | 14/20 en `texto-2`, 32 px de alto | T3 Code y la [ayuda de Claude](https://support.claude.com/en/articles/10574485); el Acordeón del kit mide 56 px y es para páginas |
| La raya | 1 px en `separador` | T3 Code; `separador` es la única línea que admite el kit |
| El tiempo | 14/20 en `texto-2`, a la derecha de lo que hace | la ayuda de Claude; el tamaño es criterio propio |
| Las notas | 14/20 en `texto-1`, sin marca, entre los pasos | la documentación de Anthropic |

## Alternativas

- **Mostrar el resumen del razonamiento, como Claude y ChatGPT.** Son chats para cualquier tema; aquí confunde más de lo que ayuda, y quita las notas.
- **Mostrar los comandos, como T3 Code.** Quien lo usa programa.
- **Quitar la burbuja de la respuesta, como T3 Code.** El kit la pide.

## Consecuencias

- La IA puede no escribir notas, sobre todo en pedidos cortos: entonces se ven solo los pasos.
- Las respuestas guardadas antes conservan sus pasos y dejan de mostrar su razonamiento.
- Las instrucciones del coordinador cambian, así que cada hilo rehace su sesión una vez.
