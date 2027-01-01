# El chat muestra lo que hace el coordinador a partir de lo que de verdad pasa

Estado: aceptado (2026-12-28)

Amplía el [ADR 0006](0006-encargos-y-propuestas-del-coordinador.md). El [ADR 0023](0023-trabajo-de-la-ia-y-respuesta.md) cambia lo que dice del razonamiento: ya no se pide ni se muestra. El [ADR 0026](0026-el-trabajo-junto-al-chat.md) lleva a un panel lo que corre aparte, que se detiene desde ahí.

**Ampliado por el [ADR 0368](0368-consola-en-el-chat.md):** también es un paso lo que hace con las herramientas de Claude Code.

## Contexto

Mientras el coordinador respondía, el hilo decía siempre «Revisando las piezas del perfil», hiciera lo que hiciera, y la respuesta aparecía de golpe ([#194](https://github.com/squai-org/content-engine/issues/194)). Una respuesta puede tardar minutos y no había cómo saber si avanzaba ni en qué quedó al detenerla.

Anthropic, OpenAI y Google documentan lo mismo para este caso: mostrar un **resumen** del razonamiento y no el razonamiento en bruto, decir en una línea qué se está haciendo, con frases cortas y solo en los cambios que importan, y entregar la respuesta a medida que llega.

- Anthropic: [resúmenes del razonamiento](https://platform.claude.com/docs/en/build-with-claude/thinking), [avances como línea de estado](https://platform.claude.com/docs/en/build-with-claude/thinking/progress-updates), [streaming](https://platform.claude.com/docs/en/build-with-claude/streaming) y [salida parcial de Claude Code](https://code.claude.com/docs/en/agent-sdk/streaming-output).
- OpenAI: [resumen del razonamiento](https://developers.openai.com/api/docs/guides/reasoning) y [avances durante la respuesta](https://openai.github.io/chatkit-python/guides/update-client-during-response).
- Google: [resúmenes del pensamiento](https://ai.google.dev/gemini-api/docs/thinking) y [streaming](https://ai.google.dev/gemini-api/docs/streaming).

## Decisión

- **Cada paso es una herramienta que corrió.** El servidor las atiende, así que sabe cuándo empieza cada una, cuándo termina y con qué. No hay porcentajes ni pasos por tiempo. Cada herramienta dice en `activity.ts` cómo se cuenta a la persona, y una prueba falla si se agrega una sin su frase.
- **El razonamiento es el resumen que da el proveedor.** Se pide con `showThinkingSummaries` y solo en el chat. Se ven las últimas líneas mientras piensa y se abre entero con un botón. El texto puede venir en otro idioma: no se traduce.
- **La respuesta se lee del JSON a medias.** El coordinador responde con un objeto validado. El texto se saca de lo que lleva escrito, y lo que se guarda sigue siendo la respuesta validada del final.
- **Los avances van por una conexión de eventos y no son la fuente.** Cada evento trae todo el estado, así que perder uno no descuadra nada. Si la conexión falta o un proxy la retiene, la consulta de cada segundo trae lo mismo.
- **Vive en memoria y se guarda al terminar.** Los pasos y el razonamiento quedan con el mensaje de la persona. Si el servidor se reinicia a mitad de una respuesta, el turno se repite y la actividad empieza de cero.
- **Se arma con componentes del kit.** Progreso de la IA, Conversación, Progreso y Esqueleto. El kit no trae uno para el razonamiento: es un botón de texto que abre y cierra un texto secundario. Detener sigue solo en el compositor, que siempre está a la vista.

## Alternativas

- **Frases que rotan mientras se espera.** Entretienen, pero no dicen qué pasa y mienten si algo se atasca.
- **Mostrar el nombre y los datos de cada herramienta.** Es lo que ve quien programa; aquí lo lee quien revisa contenido.
- **WebSocket.** Los avances van en una sola dirección y lo que la persona envía ya tiene su ruta.
- **Guardar cada avance en la base de datos.** Son varios por segundo y solo sirven mientras se escribe.

## Consecuencias

- Una herramienta nueva del coordinador necesita su frase.
- Quien usa un lector de pantalla oye solo qué hace ahora; los pasos y el razonamiento los recorre si quiere. Con movimiento reducido la respuesta aparece completa.
- Las respuestas anteriores a este cambio no tienen actividad y se ven como antes.
- El proxy no debe acumular ni comprimir la respuesta de `/activity`. Va marcada con `no-transform`; si aun así la retiene, el hilo avanza una vez por segundo.
