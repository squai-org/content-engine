# El coordinador delega por encargos y actúa por propuestas confirmadas

Estado: aceptado (2026-12-23)

**Precisado por el [ADR 0009](0009-laminas-compuestas-en-carpeta.md):** el productor sí usa un subagente de Claude Code para explorar. Un encargo del coordinador sigue siendo una ejecución del servidor.

**Ampliado por el [ADR 0014](0014-preproduccion-aprobada-en-el-hilo.md):** el guion y la propuesta de un video se aprueban en el hilo.

**Reemplazado en parte por el [ADR 0368](0368-consola-en-el-chat.md):** el coordinador sí navega, y un encargo puede llevar un enlace que él encontró.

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
- Investigar y planear ([#216](https://github.com/squai-org/content-engine/issues/216)) son encargos que no crean piezas. El plan guarda sus ideas y la persona elige; crear las elegidas no pide otra confirmación, porque elegir ya lo es. La pieza dispara las mismas automatizaciones que cualquier idea nueva, y la tarjeta lo avisa. La estrategia no tiene una acción propia: es un documento y usa la del [ADR 0008](0008-cambios-de-archivos-por-chat.md).
- Una story de foto ([#222](https://github.com/squai-org/content-engine/issues/222)) se confirma una vez, con la foto a la vista: esa confirmación crea la pieza y la pone a producir sin aprobar antes el texto. Lo que la persona aprueba es la imagen. Si el texto ya estaba escrito, la tarjeta lo muestra y confirmar lo aprueba.
- La web queda del lado que no actúa. Los especialistas que solo devuelven una respuesta buscan y leen con Claude Code. El coordinador, que tiene herramientas, no navega: el servidor le baja la página de un enlace que envió la persona. Un encargo solo lleva enlaces de la persona o de las fuentes del hilo, para que una página que leyó el coordinador no mande al especialista a otra. El riesgo que queda es que una página convenza a un especialista de poner un dato de su perfil en una dirección que visita; solo tiene a mano los de ese perfil.
- Qué pide una aclaración, qué material sirve y cómo se explica se decide en `.claude/agents/`, no en el código.
