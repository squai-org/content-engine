# Una rutina despierta al coordinador, y solo a él

Estado: aceptado (2026-12-30)

Amplía el [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md).

## Contexto

Las automatizaciones llaman directamente a cada especialista, sin conversación y para todos los perfiles. La persona no podía pedir en el chat que el coordinador revisara algo cada cierto tiempo y le trajera una propuesta ([#215](https://github.com/squai-org/content-engine/issues/215)). Además, «frecuencia» puede ser cuánto se publica, cuándo trabaja el coordinador o cuándo sale una pieza.

## Decisión

- **Una rutina es de un perfil** y guarda un objetivo, unos días y una hora. No guarda cuánto se publica, que es de la estrategia, ni la fecha de ninguna pieza, que es de la agenda.
- **Nace y cambia con una propuesta confirmada.** Los días y la hora se corrigen en la tarjeta y se confirma lo que se ve. Pausar y reanudar también se puede desde la Biblioteca.
- **Al llegar su hora solo encola un turno del coordinador**, con el reloj y la cola que ya existían. Siempre habla en el mismo hilo, así que ve lo que ya propuso. El mensaje es de la `rutina`, no de la persona: su texto no cuenta como un pedido.
- **Cada hora prevista abre una sola intervención.** La identifica la clave del mensaje, que incluye esa hora. Repetir el reloj o reiniciar el servidor no la repite. Lo que tocaba durante una pausa, antes de un cambio de horario o en un día en que el servidor no corrió no se recupera.
- **En ese turno el servidor solo ofrece leer, investigar, planear y dejar una producción o un cambio de archivo por confirmar**, y admite uno solo. Crear piezas, programar o publicar necesita un mensaje de la persona. Cuando ella responde, elige una idea o confirma, el trabajo sigue como cualquier otro del hilo.
- **Una automatización apagada no elige agente.** Lo que la persona pide a mano lo hace el de otra automatización prendida para esa acción o, si no hay, el de fábrica.
- Qué propuesta conviene y cómo se cuenta está en `.claude/agents/coordinador.md`, que cambia la actualización 215.

## Disparadores que ya existían

Siguen como estaban, con las pausas, los horarios y los agentes que eligió la persona. Ninguno se ha sustituido por una rutina.

| Automatización | Cuándo | Qué hace | Por decidir |
| --- | --- | --- | --- |
| `parrilla-semanal` | Domingo, 18:00 | El planner crea piezas para los perfiles del planner | Si la sustituye una rutina que trae un plan para elegir. Con las dos activas, el mismo perfil recibe piezas y además un plan |
| `informe-semanal` | Lunes, 08:00 | Escribe el informe, sin agente | Si sigue aparte o lo cuenta el coordinador |
| `producir-propuesta` | La pieza entra en idea | El productor la produce | Si una idea elegida de un plan se produce sola o espera un pedido |
| `aprobar-preproduccion` | La pieza entra en preproducción sin material pendiente | La aprueba y la produce | Si también vale para video o si la persona aprueba siempre |
| `aplicar-ajustes` | La pieza entra en ajustes | El revisor aplica lo pedido | Nada: continúa un pedido de la persona |

## Alternativas

- **Añadir las rutinas a `hooks`.** Esa tabla es general, dispara agentes por acción y se siembra al arrancar. Mezclarlas haría que un reinicio pudiera tocar lo que decidió una persona.
- **Abrir una conversación en cada disparo.** Llena Principal de sugerencias repetidas y el coordinador no ve las anteriores.

## Consecuencias

- Un especialista nuevo no puede tener una rutina propia: trabaja por encargo.
- Una herramienta nueva del coordinador no está disponible en una rutina hasta sumarla a `PROACTIVE`.
- La evaluación apaga las automatizaciones en su copia y conserva el agente de producción que estaba prendido.
