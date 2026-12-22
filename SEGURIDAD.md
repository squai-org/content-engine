# Pendientes de seguridad

| Pendiente | Riesgo | Acción |
| --- | --- | --- |
| Límite de intentos en el login | `POST /api/login` solo espera 300 ms por intento. Permite fuerza bruta contra `ADMIN_PASSWORD`. | Bloquear por IP tras 5 fallos en 15 minutos. |
| `/media/` público | Instagram necesita descargar las piezas. Quien tenga el enlace ve piezas aún no publicadas. Los nombres llevan UUID. | URLs con firma y expiración, o borrar los archivos tras publicar. |
| SSH abierto a `0.0.0.0/0` | Intentos de acceso constantes. La autenticación por contraseña está desactivada, verificado con `sshd -T`. | Opcional: limitar el origen a una IP fija o usar el servicio Bastion de Oracle. |
| Tokens de los canales en claro | El token de cada canal (Instagram y LinkedIn) se guarda en `channels.token` de SQLite y entra en los respaldos, que quedan con permisos 600. Con él se publica en nombre del perfil. | Cifrarlos con una clave derivada de `SESSION_SECRET`. |
| Client Secret de LinkedIn en claro | Las credenciales de las apps de LinkedIn se guardan en `settings` (`credenciales:linkedin` y `credenciales:linkedin-empresa`, `src/server/credentials.ts`) con el `clientSecret` sin cifrar, y entran en los respaldos. La API nunca lo devuelve. | Cifrarlo con la misma clave que los tokens. |

## Regla que debe mantenerse

Los agentes solo tienen herramientas de lectura y búsqueda web (`Read`, `Glob`, `Grep`, `WebSearch`, `WebFetch`, `Skill`). La única excepción es el productor al componer un video, que escribe en la carpeta de esa pieza (ver abajo). El contenido de la web no es confiable y puede traer instrucciones ocultas. Mientras los agentes no puedan escribir en otra parte ni ejecutar comandos, el impacto queda acotado. No agregar `Bash`, `Write` ni `Edit` a `SAFE_TOOLS` en `src/server/domain.ts`.

El frontmatter de cada agente (`tools`) se edita desde Archivos, pero no puede ampliar ese conjunto: guardar un agente con una herramienta fuera de `SAFE_TOOLS` devuelve 400, y `claudeArgs` (`src/server/claude.ts`) pasa en `--tools` y `--allowedTools` solo las del frontmatter que están en `SAFE_TOOLS`.

El productor y el revisor tienen `WebSearch` y `WebFetch` para buscar la foto de fondo en Pexels: lo que leen de la web no es confiable y puede traer instrucciones ocultas. La foto que proponen es solo una URL, y el servidor solo la descarga de `https://images.pexels.com`, sin redirecciones, `image/*`, hasta 15 MB y 25 s (`downloadPhoto` en `src/server/engines.ts`).

Para mirar una foto subida o el render del pase visual, `claudeArgs` agrega con `--add-dir` la carpeta de la pieza en `<DATA_DIR>/media/<id>`. Es solo lectura porque las herramientas siguen siendo las de `SAFE_TOOLS`. Ojo: `--add-dir` no aísla; `Read` sin restricción de ruta ya puede leer fuera del workspace, salvo lo que bloquea `UNTRUSTED_READS`.

Ningún agente lee por su cuenta el research semanal (`research/` ni su historial en `.versiones/research/`): `claudeArgs` lo bloquea con `--disallowedTools` (`UNTRUSTED_READS`). El planner lo recibe en el prompt, marcado como no confiable.

## Composición de los videos

El productor escribe HTML, CSS y JavaScript que el servidor ejecuta en Chromium: es código de un agente, y el agente lee bases, skills y aprendizajes que puede haber tocado otra persona. Las barreras:

1. **Escritura en una sola carpeta** (`writableArgs` en `src/server/claude.ts`): al componer tiene `Write` y `Edit` solo en `<DATA_DIR>/composiciones/<id>/trabajo`, sin consola, `WebSearch` ni `WebFetch`, y con `--permission-mode dontAsk`. Fuera de ahí solo lee el workspace y las carpetas que el servidor le pasa.
2. **Entrega comprobada** (`deliveryProblems` en `src/server/composicion.ts`): no se renderiza una entrada que pida URL de red o archivos fuera de su carpeta. Es una comprobación por texto: sirve para corregir errores honestos, no como aislamiento.
3. **Copia aislada** (`isolatedProject` en `src/server/engines.ts`): el render y las operaciones de revisión corren sobre una copia con una CSP que solo admite `'self'`, `data:` y `blob:`, con `form-action 'none'` y `base-uri 'none'`.
4. **Entorno sin credenciales** (`hyperframesEnvironment`): el proceso de HyperFrames no recibe los secretos del servidor.

Riesgo residual: HyperFrames maneja su propio navegador y la CSP no impide que la página navegue a otra URL (`location = '…'`). Una composición maliciosa podría mandar fuera lo que tiene su carpeta: el guion, los recursos de marca y la grabación o la voz de la persona. Cortarlo exige renderizar con la red del proceso bloqueada.
