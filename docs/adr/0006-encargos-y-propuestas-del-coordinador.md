# El coordinador delega por encargos y actúa por propuestas confirmadas

Estado: aceptado (2026-12-23)

**Precisado por el [ADR 0009](0009-laminas-compuestas-en-carpeta.md):** el productor sí usa un subagente de Claude Code para explorar. Un encargo del coordinador sigue siendo una ejecución del servidor.

## Contexto

Desde el chat se van a pedir ideas, producción, perfiles, rutinas y publicaciones ([spec #194](https://github.com/squai-org/content-engine/issues/194)). Cada capacidad necesita lo mismo: contexto solo del perfil, una ejecución que sobreviva a un reinicio, ninguna repetición por un reintento y una confirmación ligada a lo que la persona vio. Si cada una lo resuelve por su lado, falla distinto en cada una.

## Decisión

- **Dos formas de hacer algo.** Un **encargo** delega trabajo en un especialista y corre en la cola. Una **propuesta de acción** prepara algo con consecuencias, y el servidor la ejecuta solo cuando la persona la confirma. Una consulta no necesita ninguna de las dos.
- **El agente pide con herramientas tipadas.** El servidor las sirve por HTTP en la propia máquina, con una credencial que dura lo que dura la ejecución. El perfil, el hilo y el mensaje los pone el servidor; ninguna herramienta los recibe como argumento.
- **El agente nunca envía interfaz.** El hilo solo muestra tarjetas que la web conoce. Lo que escribe el agente llega como texto.
- **Contexto bajo demanda.** El encargo lleva el pedido, el perfil, los títulos recientes, los valores que admite y cuántos materiales hay. Lo demás se busca y se abre. Solo cuenta como usado lo que se abrió, con la versión leída.
- **Una confirmación, una ejecución.** La propuesta guarda la versión que vio la persona. Si cambió, no se ejecuta. Confirmar dos veces devuelve el primer resultado. Si el servidor se detiene a la mitad, no se repite sola.
- **Delegación con el ejecutor del servidor, no con subagentes de Claude Code.** Un subagente nativo comparte la ejecución, el presupuesto y las herramientas de quien lo llama, y termina con ella: no se podría cancelar, reanudar ni costear por separado, ni darle menos permisos que al coordinador. Se comprobó con Claude Code 2.1.357 que un agente sin herramientas del CLI usa las que sirve el servidor.

## Consecuencias

- Un especialista nuevo es una entrada en `ASSIGNMENT_KINDS`, una acción nueva es una en `ACTION_KINDS` y ambas se ofrecen con una herramienta en `COORDINATOR_TOOLS`.
- Un mensaje repetido recupera sus encargos por orden y tipo, no por su texto: el agente no repite las mismas palabras.
- Conectar una cuenta ([#207](https://github.com/squai-org/content-engine/issues/207)) tiene su propia tarjeta y no es una propuesta: entre pedirla y confirmarla la persona sale a autorizar en la red, y solo a la vuelta se sabe qué cuenta es. Conserva lo demás: el servidor pone el perfil y el hilo, el agente no recibe tokens, y la cuenta cambia una vez, si el canal sigue siendo el que la persona vio (`connections.ts`).
- Qué pide una aclaración, qué material sirve y cómo se explica se decide en `.claude/agents/`, no en el código.
