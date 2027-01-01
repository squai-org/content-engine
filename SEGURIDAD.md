# Pendientes de seguridad

| Pendiente | Riesgo | Acción |
| --- | --- | --- |
| Límite de intentos en el login | `POST /api/login` solo espera 300 ms por intento. Permite fuerza bruta contra `ADMIN_PASSWORD`. | Bloquear por IP tras 5 fallos en 15 minutos. |
| `/media/` público | Instagram necesita descargar las piezas. Quien tenga el enlace ve piezas aún no publicadas. Los nombres llevan UUID. | URLs con firma y expiración, o borrar los archivos tras publicar. |
| SSH abierto a `0.0.0.0/0` | Intentos de acceso constantes. La autenticación por contraseña está desactivada, verificado con `sshd -T`. | Opcional: limitar el origen a una IP fija o usar el servicio Bastion de Oracle. |
| Tokens de los canales en claro | El token de cada canal (Instagram y LinkedIn) se guarda en `channels.token` de SQLite y entra en los respaldos, que quedan con permisos 600. Con él se publica en nombre del perfil. | Cifrarlos con una clave derivada de `SESSION_SECRET`. |
| Client Secret de LinkedIn en claro | Las credenciales de las apps de LinkedIn se guardan en `settings` (`credenciales:linkedin` y `credenciales:linkedin-empresa`, `src/server/credentials.ts`) con el `clientSecret` sin cifrar, y entran en los respaldos. La API nunca lo devuelve. | Cifrarlo con la misma clave que los tokens. |

## Regla que debe mantenerse

**La consola solo existe dentro de la sala** ([ADR 0368](docs/adr/0368-consola-en-el-chat.md)). La tienen el coordinador y quien recibe un encargo, con su propio aislamiento (`consoleSettings` en `src/server/claude.ts`): escribe en una sola carpeta y no alcanza el inicio de sesión de Claude ni las sesiones de otros hilos. Claude y sus programas salen a internet por la app (`src/server/public-proxy.ts`), que solo conecta con direcciones públicas. `claudeExecutor` falla si se pide sin sala. El riesgo que se acepta es que una página logre sacar lo que hay en la sala, que es de un solo perfil.

Los demás agentes solo tienen herramientas de lectura y búsqueda web (`Read`, `Glob`, `Grep`, `WebSearch`, `WebFetch`, `Skill`). Hay tres excepciones: el productor al componer una pieza, que escribe en la carpeta de esa pieza (ver abajo); un agente que prepara borradores de ideas o textos, que escribe en una carpeta temporal; y `memoria`, que ordena las notas de un perfil en una copia (ver «Memoria de los perfiles»). Quien compone no tiene web, porque de esa carpeta sale la pieza. Quien prepara borradores la conserva: nada de su carpeta se dibuja, se ejecuta ni se publica, y lo que responde lo aprueba una persona. El contenido de la web no es confiable y puede traer instrucciones ocultas. Mientras esos agentes no puedan escribir en otra parte ni ejecutar comandos fuera de la sala, el impacto queda acotado. No agregar `Bash`, `Write` ni `Edit` a `SAFE_TOOLS` en `src/server/domain.ts`.

El frontmatter de cada agente (`tools`) no puede ampliar ese conjunto: no se guarda un agente con una herramienta fuera de `SAFE_TOOLS`, y `claudeArgs` (`src/server/claude.ts`) pasa en `--tools` y `--allowedTools` solo las del frontmatter que están en `SAFE_TOOLS`. Cuando el servidor da una carpeta de composición, de borradores o con la copia de las notas agrega `Read`, `Write` y `Edit`, limitados a esa carpeta; con consola, también `Bash`, `Glob` y `Grep`. Una skill nunca ejecuta comandos ni hooks (`disableSkillShellExecution` y `disableAllHooks`), y nadie puede escribir dentro de `.claude/`.

El coordinador del chat lee adjuntos y research que no son confiables, y puede proponer cambios en cualquier archivo, también en un agente o una skill. Dos límites no dependen de lo que lea: nada se guarda sin que la persona confirme lo que cambia, y por esa vía el nombre, las herramientas y cualquier campo del frontmatter que dé permisos quedan como estaban (`definitionProblem` en `src/server/workspace.ts`).

La búsqueda de fotos se ejecuta en un encargo separado con acceso a la web. El servidor limita las descargas a los hosts HTTPS exactos de `FUENTES_DE_FOTOS` con licencia declarada. Rechaza credenciales en la URL, puertos alternativos y redirecciones. Por defecto solo admite fotos de `images.pexels.com`. Los límites de descarga son `image/*`, 15 MB y 25 s (`downloadPhoto` en `src/server/engines.ts`).

Quien compone las láminas no tiene web: pide la foto con la herramienta `buscar_foto`, y la busca otra ejecución que no escribe.

Un agente puede delegar solo en los que nombra su `tools` con `Agent(nombre)`. `helperOverrides` (`src/server/claude.ts`) le da al ayudante, como mucho, las herramientas de lectura de quien lo llama, y las reglas de lectura por perfil también rigen para él. Se activa solo con la versión de Claude Code comprobada (`src/server/claude-version.ts`).

Para mirar una foto subida o las piezas recientes, `claudeArgs` agrega con `--add-dir` la carpeta de la pieza en `<DATA_DIR>/media/<id>`. Es solo lectura porque las herramientas siguen siendo las de `SAFE_TOOLS`. `--add-dir` por sí solo no aísla: el límite de lectura es el del apartado siguiente.

Ningún agente lee por su cuenta el research semanal (`research/` ni su historial en `.versiones/research/`): `claudeArgs` lo bloquea con `--disallowedTools` (`UNTRUSTED_READS`). El planner lo recibe en el prompt, marcado como no confiable.

## La sala

Todo Claude que lanza la app corre dentro de una sala de bubblewrap ([ADR 0367](docs/adr/0367-claude-en-una-sala.md), `src/server/sala.ts`). Ahí no existen la base, las claves, el código instalado ni los demás perfiles, y las sesiones de cada perfil están aparte. Las claves de la app no se le pasan, con sala o sin ella (`PASSED`).

Riesgos residuales: si el servidor ya sale por un proxy propio, qué red se alcanza lo decide ese proxy; el inicio de sesión de Claude existe dentro, y sin bubblewrap instalado quedan solo los permisos. V2 registra `claude.sala` al arrancar cuando pasa eso último.

**Lo que sale de la sala lo copia la app**, que no está encerrada. Por eso `takeOut` (`src/server/work-folders.ts`) comprueba el archivo ya abierto y rechaza enlaces: uno puesto por Claude no puede llevarla a la base ni a las claves. Los adjuntos entran como enlaces al archivo guardado y de solo lectura.

## Lectura por perfil

Cada ejecución lee la carpeta de su perfil, la de su pieza y lo General ([ADR 0007](docs/adr/0007-aislamiento-por-perfil.md)). `permissions` (`src/server/claude.ts`) permite `Read` solo en el workspace y en las carpetas que recibe la ejecución, con `--permission-mode dontAsk`, y `deniedReads` (`src/server/isolation.ts`) niega por su nombre las carpetas de los demás perfiles, su historial en `.versiones/`, lo que nadie declaró General y las carpetas donde Claude Code guarda hilos, memoria y temporales. La memoria automática está apagada salvo que el perfil tenga su carpeta, y una ejecución que arranca con otra se corta.

Estas reglas son la segunda barrera: con la sala, lo ajeno no existe. Riesgos residuales si falta la sala: un perfil creado mientras corre una ejecución no está entre lo que esa ejecución tiene negado, y el límite depende de que Claude Code respete sus reglas. Al cambiar la versión del CLI en el servidor, correr `npm run comprobar-claude` donde esté instalado.

## Memoria de los perfiles

Lo que entra en la memoria de un perfil llega a todas sus piezas siguientes, así que un texto ajeno ahí duraría más que en cualquier otro sitio ([ADR 0011](docs/adr/0011-memoria-por-perfil.md)). Las barreras:

1. **Ninguna ejecución escribe en la memoria.** Con la memoria encendida, Claude Code deja escribir en su carpeta a cualquier agente con `Write` o `Edit`, también a quien lee la web. `deniedWrites` (`src/server/isolation.ts`) lo niega siempre. El historial de las notas tampoco se lee del disco.
2. **Quien las ordena no ve nada más.** Trabaja sobre una copia, sin web, sin el workspace y sin otro perfil. Recibe hechos que anota el servidor (`src/server/memory-facts.ts`): ni research, ni adjuntos, ni lo que respondió la web.
3. **El servidor revisa cada nota antes de guardarla** (`src/server/memory-notes.ts`): de qué pieza del perfil sale, sin enlaces ni etiquetas y sin lo que la persona quitó.

Riesgo residual: el texto de una pieza viaja como material de los hechos y pudo escribirse después de leer la web. Las instrucciones le dicen al agente que no obedezca lo que diga, y eso depende del modelo. Una nota no cambia permisos, archivos ni la marca, y la persona la ve en Memoria.

## Composición de las piezas

El productor escribe HTML, CSS y, en los videos, JavaScript que el servidor ejecuta en Chromium: es código de un agente, y el agente lee bases, skills y aprendizajes que puede haber tocado otra persona. Las barreras:

1. **Escritura en una sola carpeta** (`permissions` en `src/server/claude.ts`): al componer tiene `Write` y `Edit` solo en `<DATA_DIR>/composiciones/<id>/trabajo`, sin consola, `WebSearch` ni `WebFetch`, y con `--permission-mode dontAsk`. Fuera de ahí solo lee el workspace y las carpetas que el servidor le pasa.
2. **Entrega comprobada** (`deliveryProblems` en `src/server/composicion.ts`): no se renderiza una entrada que pida URL de red o archivos fuera de su carpeta. Es una comprobación por texto: sirve para corregir errores honestos, no como aislamiento.
3. **Copia aislada** en los videos (`isolatedProject` en `src/server/engines.ts`): el render y las operaciones de revisión corren sobre una copia con una CSP que solo admite `'self'`, `data:` y `blob:`, con `form-action 'none'` y `base-uri 'none'`.
4. **Entorno sin credenciales** (`hyperframesEnvironment`): el proceso de HyperFrames no recibe los secretos del servidor.
5. **Láminas sin red ni scripts** (`slidesRenderer` en `src/server/render.ts`): Chromium las dibuja con JavaScript apagado, sin resolver ningún host, y solo recibe archivos que están dentro de la carpeta de la pieza, también si la ruta pasa por un enlace simbólico.

Riesgo residual: HyperFrames maneja su propio navegador y la CSP no impide que la página navegue a otra URL (`location = '…'`). Una composición maliciosa podría mandar fuera lo que tiene su carpeta: el guion, los recursos de marca y la grabación o la voz de la persona. Cortarlo exige renderizar con la red del proceso bloqueada.
